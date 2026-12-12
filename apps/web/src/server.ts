import handler from '@tanstack/react-start/server-entry'
import {
  buildSessionCookie,
  getMatchShardCount,
  getPublicFeatureFlags,
  hashIp,
  hashSessionId,
  parseCookieHeader,
  pickShardIndex,
  resolveRuntimeSecret,
  signToken,
  verifyToken,
} from '@chatin/core'
import { MatchQueueDO } from './durable-objects/match-queue'
import { ChatRoomDO } from './durable-objects/chat-room'
import type { CloudflareEnv } from './env'

export { MatchQueueDO, ChatRoomDO }

const SID_COOKIE_NAME = 'chatin_sid'
const SID_TTL_SEC = 24 * 3600

interface SidPayload {
  sid: string
}

function isLocalDevUrl(url: URL): boolean {
  return (
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '[::1]'
  )
}

function isAllowedWebSocketOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin')
  // Non-browser clients (e.g. automated tests / CLI) may omit Origin
  if (!origin) return true
  return origin === url.origin
}

async function resolveAnonymousSession(
  request: Request,
  env: CloudflareEnv,
  url: URL,
): Promise<{ sid: string; setCookieHeader: string | null }> {
  const secret = resolveRuntimeSecret(
    env.TOKEN_SIGNING_SECRET,
    'TOKEN_SIGNING_SECRET',
    isLocalDevUrl(url),
  )
  const rawCookie = parseCookieHeader(request.headers.get('cookie'), SID_COOKIE_NAME)

  if (rawCookie) {
    const verified = await verifyToken<SidPayload>(secret, rawCookie)
    if (verified?.sid) {
      return { sid: verified.sid, setCookieHeader: null }
    }
  }

  const sid = crypto.randomUUID()
  const signed = await signToken<SidPayload>(secret, { sid }, SID_TTL_SEC)
  const isSecure = url.protocol === 'https:'
  return {
    sid,
    setCookieHeader: buildSessionCookie(SID_COOKIE_NAME, signed, SID_TTL_SEC, isSecure),
  }
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    '127.0.0.1'
  )
}

function getClientCountry(request: Request): string {
  const cfCountry = (request as Request & { cf?: { country?: string } }).cf?.country
  return cfCountry || request.headers.get('cf-ipcountry') || 'XX'
}

export default {
  async fetch(
    request: Request,
    env: CloudflareEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url)

    // 1. Lightweight session bootstrap & public feature flags endpoint
    if (url.pathname === '/api/session') {
      const { setCookieHeader } = await resolveAnonymousSession(request, env, url)
      const headers = new Headers({
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      if (setCookieHeader) {
        headers.append('set-cookie', setCookieHeader)
      }
      return new Response(
        JSON.stringify({
          ok: true,
          country: getClientCountry(request),
          shards: getMatchShardCount(env),
          features: getPublicFeatureFlags(env),
        }),
        { headers },
      )
    }

    // 2. WebSocket Control Plane -> Sharded MatchQueueDO (bypasses TanStack SSR)
    if (url.pathname === '/ws/match') {
      if (!isAllowedWebSocketOrigin(request, url)) {
        return new Response('Forbidden WebSocket origin', { status: 403 })
      }

      const { sid } = await resolveAnonymousSession(request, env, url)
      const salt = resolveRuntimeSecret(
        env.IP_HASH_SALT,
        'IP_HASH_SALT',
        isLocalDevUrl(url),
      )
      const [sidHash, ipHash] = await Promise.all([
        hashSessionId(salt, sid),
        hashIp(salt, getClientIp(request)),
      ])

      const shardCount = getMatchShardCount(env)
      const shardIdx = pickShardIndex(shardCount)
      const stub = env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName(`match-shard-${shardIdx}`))

      const features = getPublicFeatureFlags(env)
      // Open-source self-host mode (ENABLE_BILLING=false) permits filters freely;
      // when billing is enabled, paid filters require verified chatin_pass cookie (P2).
      const allowPaidFilters = !features.enableBilling

      const headers = new Headers(request.headers)
      headers.set('x-chatin-sid-hash', sidHash)
      headers.set('x-chatin-ip-hash', ipHash)
      headers.set('x-chatin-country', getClientCountry(request))
      headers.set('x-chatin-shard', String(shardIdx))
      headers.set('x-chatin-allow-paid-filters', allowPaidFilters ? 'true' : 'false')
      headers.set('x-chatin-local-dev', isLocalDevUrl(url) ? 'true' : 'false')

      return stub.fetch(new Request(request.url, { headers, method: request.method }))
    }

    // 3. WebSocket Data Plane -> Per-Room ChatRoomDO (1 Room = 1 DO)
    if (url.pathname.startsWith('/ws/room/')) {
      if (!isAllowedWebSocketOrigin(request, url)) {
        return new Response('Forbidden WebSocket origin', { status: 403 })
      }

      const roomId = url.pathname.slice('/ws/room/'.length).trim()
      if (!roomId || roomId.length < 8) {
        return new Response('Invalid room ID', { status: 400 })
      }
      const stub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId))
      const forwardUrl = new URL(request.url)
      forwardUrl.searchParams.set('roomId', roomId)
      const headers = new Headers(request.headers)
      headers.set('x-chatin-local-dev', isLocalDevUrl(url) ? 'true' : 'false')

      return stub.fetch(
        new Request(forwardUrl.toString(), {
          headers,
          method: request.method,
        }),
      )
    }

    // 4. Delegate all SSR pages & TanStack Server Functions to TanStack Start
    return (
      handler as unknown as {
        fetch: (
          req: Request,
          env: CloudflareEnv,
          ctx: ExecutionContext,
        ) => Promise<Response>
      }
    ).fetch(request, env, ctx)
  },
}

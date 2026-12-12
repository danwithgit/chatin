import handler from '@tanstack/react-start/server-entry'
import {
  buildSessionCookie,
  generateSecretRoomCode,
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
import {
  createModerationProvider,
  extractMaskedInitial,
} from '@chatin/plugin-moderation'
import { CreateWallPostSchema, SecretCodeSchema } from '@chatin/protocol'
import { MatchQueueDO } from './durable-objects/match-queue'
import { ChatRoomDO } from './durable-objects/chat-room'
import { SecretRoomDO } from './durable-objects/secret-room'
import {
  checkWallPostCooldown,
  insertWallPost,
  listActiveWallPosts,
} from './lib/wall-store'
import type { CloudflareEnv, SecretHostTokenPayload } from './env'

export { MatchQueueDO, ChatRoomDO, SecretRoomDO }

const SID_COOKIE_NAME = 'chatin_sid'
const SID_TTL_SEC = 24 * 3600
const SECRET_HOST_TOKEN_TTL_SEC = 12 * 3600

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

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders)
  headers.set('content-type', 'application/json; charset=utf-8')
  headers.set('cache-control', 'no-store')
  return new Response(JSON.stringify(body), { status, headers })
}

export default {
  async fetch(
    request: Request,
    env: CloudflareEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url)
    const features = getPublicFeatureFlags(env)
    const isLocal = isLocalDevUrl(url)

    // 1. Lightweight session bootstrap & public feature flags endpoint
    if (url.pathname === '/api/session') {
      const { setCookieHeader } = await resolveAnonymousSession(request, env, url)
      const headers = new Headers()
      if (setCookieHeader) {
        headers.append('set-cookie', setCookieHeader)
      }
      return jsonResponse(
        {
          ok: true,
          country: getClientCountry(request),
          shards: getMatchShardCount(env),
          features,
        },
        200,
        headers,
      )
    }

    // 2. P1 Secret Room creation API (POST /api/secret-rooms)
    if (url.pathname === '/api/secret-rooms' && request.method === 'POST') {
      if (!features.secretRoom) {
        return jsonResponse({ error: 'Secret Rooms are disabled.' }, 404)
      }

      const { sid, setCookieHeader } = await resolveAnonymousSession(request, env, url)
      const salt = resolveRuntimeSecret(env.IP_HASH_SALT, 'IP_HASH_SALT', isLocal)
      const secret = resolveRuntimeSecret(
        env.TOKEN_SIGNING_SECRET,
        'TOKEN_SIGNING_SECRET',
        isLocal,
      )
      const sidHash = await hashSessionId(salt, sid)
      const code = generateSecretRoomCode(8)
      const hostToken = await signToken<SecretHostTokenPayload>(
        secret,
        { code, sidHash },
        SECRET_HOST_TOKEN_TTL_SEC,
      )

      const stub = env.SECRET_ROOM.get(env.SECRET_ROOM.idFromName(code))
      const initRes = await stub.fetch('https://secret-room/internal/init', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-chatin-internal': '1',
        },
        body: JSON.stringify({ code, hostSidHash: sidHash }),
      })

      if (!initRes.ok) {
        return jsonResponse({ error: 'Could not create secret room.' }, 500)
      }

      const headers = new Headers()
      if (setCookieHeader) {
        headers.append('set-cookie', setCookieHeader)
      }
      return jsonResponse(
        {
          code,
          hostToken,
          sharePath: `/r/${code}`,
        },
        201,
        headers,
      )
    }

    // 3. P1 Stranger Wall API (GET / POST /api/wall)
    if (url.pathname === '/api/wall') {
      if (!features.strangerWall) {
        return jsonResponse({ error: 'Stranger Wall is disabled.' }, 404)
      }

      if (request.method === 'GET') {
        const posts = await listActiveWallPosts(env.DB, 50)
        return jsonResponse({ posts })
      }

      if (request.method === 'POST') {
        const salt = resolveRuntimeSecret(env.IP_HASH_SALT, 'IP_HASH_SALT', isLocal)
        const ipHash = await hashIp(salt, getClientIp(request))
        const waitSec = checkWallPostCooldown(ipHash)
        if (waitSec > 0) {
          return jsonResponse(
            {
              error: `Please wait ${waitSec}s before posting again.`,
              retryAfterSec: waitSec,
            },
            429,
          )
        }

        let rawBody: unknown
        try {
          rawBody = await request.json()
        } catch {
          return jsonResponse({ error: 'Invalid JSON body.' }, 400)
        }

        const parsed = CreateWallPostSchema.safeParse(rawBody)
        if (!parsed.success) {
          return jsonResponse(
            { error: parsed.error.issues[0]?.message ?? 'Invalid input.' },
            400,
          )
        }

        const moderator = createModerationProvider({
          provider: env.MODERATION_PROVIDER,
          openaiApiKey: env.OPENAI_API_KEY,
        })
        const modResult = await moderator.check({
          nickname: parsed.data.nickname,
          content: parsed.data.content,
        })
        if (!modResult.allowed) {
          return jsonResponse(
            { error: modResult.reason ?? 'Message rejected by moderation.' },
            422,
          )
        }

        const post = await insertWallPost(env.DB, {
          initial: extractMaskedInitial(parsed.data.nickname),
          content: parsed.data.content,
          ipHash,
        })
        return jsonResponse({ post }, 201)
      }

      return jsonResponse({ error: 'Method not allowed.' }, 405)
    }

    // 4. WebSocket Control Plane -> Sharded MatchQueueDO (bypasses TanStack SSR)
    if (url.pathname === '/ws/match') {
      if (!isAllowedWebSocketOrigin(request, url)) {
        return new Response('Forbidden WebSocket origin', { status: 403 })
      }

      const { sid } = await resolveAnonymousSession(request, env, url)
      const salt = resolveRuntimeSecret(env.IP_HASH_SALT, 'IP_HASH_SALT', isLocal)
      const [sidHash, ipHash] = await Promise.all([
        hashSessionId(salt, sid),
        hashIp(salt, getClientIp(request)),
      ])

      const shardCount = getMatchShardCount(env)
      const shardIdx = pickShardIndex(shardCount)
      const stub = env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName(`match-shard-${shardIdx}`))

      const allowPaidFilters = !features.enableBilling

      const headers = new Headers(request.headers)
      headers.set('x-chatin-sid-hash', sidHash)
      headers.set('x-chatin-ip-hash', ipHash)
      headers.set('x-chatin-country', getClientCountry(request))
      headers.set('x-chatin-shard', String(shardIdx))
      headers.set('x-chatin-allow-paid-filters', allowPaidFilters ? 'true' : 'false')
      headers.set('x-chatin-local-dev', isLocal ? 'true' : 'false')

      return stub.fetch(new Request(request.url, { headers, method: request.method }))
    }

    // 5. WebSocket Data Plane -> Per-Room ChatRoomDO (1 Room = 1 DO)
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
      headers.set('x-chatin-local-dev', isLocal ? 'true' : 'false')

      return stub.fetch(
        new Request(forwardUrl.toString(), {
          headers,
          method: request.method,
        }),
      )
    }

    // 6. WebSocket P1 Secret Room -> Isolated SecretRoomDO (/ws/secret/:code)
    if (url.pathname.startsWith('/ws/secret/')) {
      if (!features.secretRoom) {
        return new Response('Secret Rooms are disabled', { status: 404 })
      }
      if (!isAllowedWebSocketOrigin(request, url)) {
        return new Response('Forbidden WebSocket origin', { status: 403 })
      }

      const code = url.pathname.slice('/ws/secret/'.length).trim().toLowerCase()
      if (!SecretCodeSchema.safeParse(code).success) {
        return new Response('Invalid secret room code', { status: 400 })
      }

      const { sid } = await resolveAnonymousSession(request, env, url)
      const salt = resolveRuntimeSecret(env.IP_HASH_SALT, 'IP_HASH_SALT', isLocal)
      const sidHash = await hashSessionId(salt, sid)

      const stub = env.SECRET_ROOM.get(env.SECRET_ROOM.idFromName(code))
      const forwardUrl = new URL(request.url)
      forwardUrl.searchParams.set('code', code)
      const headers = new Headers(request.headers)
      headers.set('x-chatin-sid-hash', sidHash)
      headers.set('x-chatin-country', getClientCountry(request))
      headers.set('x-chatin-local-dev', isLocal ? 'true' : 'false')

      return stub.fetch(
        new Request(forwardUrl.toString(), {
          headers,
          method: request.method,
        }),
      )
    }

    // 7. Delegate all SSR pages & TanStack Server Functions to TanStack Start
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

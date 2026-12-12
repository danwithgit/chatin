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
  sha256Hex,
  signToken,
  verifyToken,
} from '@chatin/core'
import {
  createStripeCheckoutSession,
  retrieveStripeCheckoutSession,
  verifyStripeWebhookSignature,
} from '@chatin/plugin-billing-stripe'
import {
  createModerationProvider,
  extractMaskedInitial,
} from '@chatin/plugin-moderation'
import {
  AuthorSecretSchema,
  CreateMissedPostSchema,
  CreateMissedReplySchema,
  CreateWallPostSchema,
  PassFeatureSchema,
  RecoverPassSchema,
  SecretCodeSchema,
  type ActivePassSummary,
} from '@chatin/protocol'
import { MatchQueueDO } from './durable-objects/match-queue'
import { ChatRoomDO } from './durable-objects/chat-room'
import { SecretRoomDO } from './durable-objects/secret-room'
import {
  addMissedReply,
  createMissedPost,
  createPassRecord,
  getSystemMetricsSummary,
  listMissedPosts,
  listMissedRepliesForAuthor,
  markMissedPostFound,
  redeemPassRecoveryCode,
  verifyPassEntries,
  type PassCookieEntry,
} from './lib/d1-store'
import {
  checkWallPostCooldown,
  insertWallPost,
  listActiveWallPosts,
} from './lib/wall-store'
import type { CloudflareEnv, SecretHostTokenPayload } from './env'

export { MatchQueueDO, ChatRoomDO, SecretRoomDO }

const SID_COOKIE_NAME = 'chatin_sid'
const PASS_COOKIE_NAME = 'chatin_pass'
const SID_TTL_SEC = 24 * 3600
const PASS_TTL_SEC = 24 * 3600
const SECRET_HOST_TOKEN_TTL_SEC = 12 * 3600

interface SidPayload {
  sid: string
}

interface PassCookiePayload {
  entries: PassCookieEntry[]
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

async function readPassCookieEntries(
  request: Request,
  env: CloudflareEnv,
  url: URL,
): Promise<PassCookieEntry[]> {
  const secret = resolveRuntimeSecret(
    env.TOKEN_SIGNING_SECRET,
    'TOKEN_SIGNING_SECRET',
    isLocalDevUrl(url),
  )
  const raw = parseCookieHeader(request.headers.get('cookie'), PASS_COOKIE_NAME)
  if (!raw) return []
  const verified = await verifyToken<PassCookiePayload>(secret, raw)
  if (!verified || !Array.isArray(verified.entries)) return []
  return verified.entries
}

async function buildUpdatedPassCookie(
  existing: PassCookieEntry[],
  added: PassCookieEntry,
  env: CloudflareEnv,
  url: URL,
): Promise<string> {
  const secret = resolveRuntimeSecret(
    env.TOKEN_SIGNING_SECRET,
    'TOKEN_SIGNING_SECRET',
    isLocalDevUrl(url),
  )
  const merged = [
    ...existing.filter((e) => e.feature !== added.feature && e.id !== added.id),
    added,
  ]
  const signed = await signToken<PassCookiePayload>(
    secret,
    { entries: merged },
    PASS_TTL_SEC,
  )
  return buildSessionCookie(
    PASS_COOKIE_NAME,
    signed,
    PASS_TTL_SEC,
    url.protocol === 'https:',
  )
}

function generateAuthorSecret(): string {
  const bytes = new Uint8Array(20)
  crypto.getRandomValues(bytes)
  return `mc_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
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

    // 0. P3 Lightweight Health & Observability endpoint (zero PII)
    if (url.pathname === '/api/health' && request.method === 'GET') {
      const dailyLimit =
        Number.parseInt(env.DAILY_TRANSLATE_LIMIT ?? '10000', 10) || 10000
      const metrics = await getSystemMetricsSummary(env.DB, dailyLimit)
      return jsonResponse({
        ok: true,
        service: 'chatin',
        shards: getMatchShardCount(env),
        features,
        providers: {
          moderation: env.MODERATION_PROVIDER || 'local',
          translate: env.TRANSLATE_PROVIDER || 'none',
        },
        metrics,
        ts: Date.now(),
      })
    }

    // 1. Session bootstrap, feature flags & verified active 24h passes
    if (url.pathname === '/api/session') {
      const [{ setCookieHeader }, cookieEntries] = await Promise.all([
        resolveAnonymousSession(request, env, url),
        readPassCookieEntries(request, env, url),
      ])
      const activePasses = await verifyPassEntries(env.DB, cookieEntries)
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
          translateConfigured:
            Boolean(env.TRANSLATE_PROVIDER) && env.TRANSLATE_PROVIDER !== 'none',
          activePasses,
        },
        200,
        headers,
      )
    }

    // 2. P2 Anonymous 24h Pass Checkout (Free in open-source mode / Stripe $2 when ENABLE_BILLING=true)
    if (url.pathname === '/api/passes/checkout' && request.method === 'POST') {
      let rawBody: unknown
      try {
        rawBody = await request.json()
      } catch {
        return jsonResponse({ error: 'Invalid JSON body.' }, 400)
      }
      const featureParsed = PassFeatureSchema.safeParse(
        (rawBody as { feature?: unknown })?.feature,
      )
      if (!featureParsed.success) {
        return jsonResponse({ error: 'Invalid pass feature.' }, 400)
      }
      const feature = featureParsed.data

      if (features.enableBilling) {
        if (!env.STRIPE_SECRET_KEY) {
          return jsonResponse(
            { error: 'Billing is enabled but STRIPE_SECRET_KEY is not configured.' },
            503,
          )
        }
        const session = await createStripeCheckoutSession({
          secretKey: env.STRIPE_SECRET_KEY,
          product: feature,
          successUrl: `${url.origin}/?pass_session={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${url.origin}/`,
          metadata: { kind: 'pass', feature },
        })
        return jsonResponse({ mode: 'stripe', checkoutUrl: session.url })
      }

      // Open-source self-host mode: mint a real D1 24h pass + HttpOnly cookie + recovery code free
      const existingEntries = await readPassCookieEntries(request, env, url)
      const created = await createPassRecord(env.DB, { feature })
      const passCookie = await buildUpdatedPassCookie(
        existingEntries,
        { id: created.pass.id, feature: created.pass.feature, nonce: created.nonce },
        env,
        url,
      )
      const headers = new Headers()
      headers.append('set-cookie', passCookie)
      return jsonResponse(
        {
          mode: 'free',
          pass: created.pass,
          recoveryCode: created.recoveryCode,
        },
        201,
        headers,
      )
    }

    // 3. P2 Confirm Stripe Checkout redirect -> set chatin_pass cookie & show recovery code
    if (url.pathname === '/api/passes/confirm' && request.method === 'GET') {
      const sessionId = url.searchParams.get('session_id')?.trim()
      if (!sessionId || !env.STRIPE_SECRET_KEY) {
        return jsonResponse({ error: 'Missing session_id or Stripe config.' }, 400)
      }
      const session = await retrieveStripeCheckoutSession({
        secretKey: env.STRIPE_SECRET_KEY,
        sessionId,
      })
      if (session.paymentStatus !== 'paid') {
        return jsonResponse({ error: 'Payment not completed yet.' }, 402)
      }
      const featureParsed = PassFeatureSchema.safeParse(session.metadata.feature)
      if (!featureParsed.success) {
        return jsonResponse({ error: 'Invalid pass metadata.' }, 400)
      }

      const existingEntries = await readPassCookieEntries(request, env, url)
      const created = await createPassRecord(env.DB, {
        feature: featureParsed.data,
        stripeSessionId: session.id,
      })
      const passCookie = await buildUpdatedPassCookie(
        existingEntries,
        { id: created.pass.id, feature: created.pass.feature, nonce: created.nonce },
        env,
        url,
      )
      const headers = new Headers()
      headers.append('set-cookie', passCookie)
      return jsonResponse(
        { pass: created.pass, recoveryCode: created.recoveryCode || null },
        200,
        headers,
      )
    }

    // 4. P2 Recover 24h Pass on another browser / post-WebView redirect (rotates nonce!)
    if (url.pathname === '/api/passes/recover' && request.method === 'POST') {
      let rawBody: unknown
      try {
        rawBody = await request.json()
      } catch {
        return jsonResponse({ error: 'Invalid JSON body.' }, 400)
      }
      const parsed = RecoverPassSchema.safeParse(rawBody)
      if (!parsed.success) {
        return jsonResponse(
          { error: parsed.error.issues[0]?.message ?? 'Invalid recovery code.' },
          400,
        )
      }

      const redeemed = await redeemPassRecoveryCode(env.DB, parsed.data.recoveryCode)
      if (!redeemed) {
        return jsonResponse({ error: 'Recovery code not found or expired.' }, 404)
      }

      const existingEntries = await readPassCookieEntries(request, env, url)
      const passCookie = await buildUpdatedPassCookie(
        existingEntries,
        { id: redeemed.pass.id, feature: redeemed.pass.feature, nonce: redeemed.nonce },
        env,
        url,
      )
      const headers = new Headers()
      headers.append('set-cookie', passCookie)
      return jsonResponse({ ok: true, pass: redeemed.pass }, 200, headers)
    }

    // 5. P2 Stripe Webhook endpoint (pure Web Crypto HMAC verification)
    if (url.pathname === '/api/billing/webhook' && request.method === 'POST') {
      if (!env.STRIPE_WEBHOOK_SECRET) {
        return jsonResponse({ error: 'Webhook secret not configured.' }, 503)
      }
      const payload = await request.text()
      const valid = await verifyStripeWebhookSignature({
        payload,
        signatureHeader: request.headers.get('stripe-signature'),
        webhookSecret: env.STRIPE_WEBHOOK_SECRET,
      })
      if (!valid) {
        return jsonResponse({ error: 'Invalid Stripe signature.' }, 400)
      }

      const evt = JSON.parse(payload) as {
        type?: string
        data?: {
          object?: {
            id?: string
            payment_status?: string
            metadata?: Record<string, string>
          }
        }
      }
      if (
        evt.type === 'checkout.session.completed' &&
        evt.data?.object?.payment_status === 'paid' &&
        evt.data.object.id
      ) {
        const meta = evt.data.object.metadata ?? {}
        if (meta.kind === 'pass') {
          const parsedFeature = PassFeatureSchema.safeParse(meta.feature)
          if (parsedFeature.success) {
            await createPassRecord(env.DB, {
              feature: parsedFeature.data,
              stripeSessionId: evt.data.object.id,
            })
          }
        }
      }
      return jsonResponse({ received: true })
    }

    // 6. P2 Missed Connections Board (/api/missed & /api/missed/:id/{replies,inbox,found})
    if (url.pathname === '/api/missed') {
      if (!features.missedConnections) {
        return jsonResponse({ error: 'Missed Connections is disabled.' }, 404)
      }
      if (request.method === 'GET') {
        const posts = await listMissedPosts(env.DB, 40)
        return jsonResponse({ posts })
      }
      if (request.method === 'POST') {
        let rawBody: unknown
        try {
          rawBody = await request.json()
        } catch {
          return jsonResponse({ error: 'Invalid JSON body.' }, 400)
        }
        const parsed = CreateMissedPostSchema.safeParse(rawBody)
        if (!parsed.success) {
          return jsonResponse(
            { error: parsed.error.issues[0]?.message ?? 'Invalid notice.' },
            400,
          )
        }

        const moderator = createModerationProvider({
          provider: env.MODERATION_PROVIDER,
          openaiApiKey: env.OPENAI_API_KEY,
        })
        const mod = await moderator.check({
          nickname: parsed.data.title,
          content: parsed.data.content,
        })
        if (!mod.allowed) {
          return jsonResponse(
            { error: mod.reason ?? 'Notice rejected by moderation.' },
            422,
          )
        }

        const countryFrom =
          parsed.data.countryFrom?.toUpperCase() ||
          (getClientCountry(request) !== 'XX' ? getClientCountry(request) : null)
        const countryTo = parsed.data.countryTo?.toUpperCase() || null

        if (features.enableBilling) {
          if (!env.STRIPE_SECRET_KEY) {
            return jsonResponse(
              { error: 'Billing is enabled but STRIPE_SECRET_KEY is not configured.' },
              503,
            )
          }
          const authorSecret = generateAuthorSecret()
          const authorSecretHash = await sha256Hex(authorSecret)
          const session = await createStripeCheckoutSession({
            secretKey: env.STRIPE_SECRET_KEY,
            product: 'missed_connection',
            successUrl: `${url.origin}/missed-connections?mc_session={CHECKOUT_SESSION_ID}`,
            cancelUrl: `${url.origin}/missed-connections`,
            metadata: {
              kind: 'missed_connection',
              title: parsed.data.title.slice(0, 80),
              content: parsed.data.content.slice(0, 480),
              countryFrom: countryFrom ?? '',
              countryTo: countryTo ?? '',
              authorSecretHash,
            },
          })
          return jsonResponse(
            { mode: 'stripe', checkoutUrl: session.url, authorSecret },
            200,
          )
        }

        const authorSecret = generateAuthorSecret()
        const authorSecretHash = await sha256Hex(authorSecret)
        const post = await createMissedPost(env.DB, {
          title: parsed.data.title,
          content: parsed.data.content,
          countryFrom,
          countryTo,
          authorSecretHash,
        })
        return jsonResponse({ mode: 'free', post, authorSecret }, 201)
      }
      return jsonResponse({ error: 'Method not allowed.' }, 405)
    }

    if (url.pathname === '/api/missed/confirm' && request.method === 'GET') {
      const sessionId = url.searchParams.get('session_id')?.trim()
      if (!sessionId || !env.STRIPE_SECRET_KEY) {
        return jsonResponse({ error: 'Missing session_id or Stripe config.' }, 400)
      }
      const session = await retrieveStripeCheckoutSession({
        secretKey: env.STRIPE_SECRET_KEY,
        sessionId,
      })
      if (session.paymentStatus !== 'paid' || session.metadata.kind !== 'missed_connection') {
        return jsonResponse({ error: 'Payment not completed.' }, 402)
      }
      const post = await createMissedPost(env.DB, {
        title: session.metadata.title || 'Missed Connection',
        content: session.metadata.content || '',
        countryFrom: session.metadata.countryFrom || null,
        countryTo: session.metadata.countryTo || null,
        authorSecretHash: session.metadata.authorSecretHash || '',
      })
      return jsonResponse({ post }, 201)
    }

    const missedSubMatch = url.pathname.match(
      /^\/api\/missed\/([a-zA-Z0-9-]+)\/(replies|inbox|found)$/,
    )
    if (missedSubMatch && request.method === 'POST') {
      if (!features.missedConnections) {
        return jsonResponse({ error: 'Missed Connections is disabled.' }, 404)
      }
      const postId = missedSubMatch[1]!
      const action = missedSubMatch[2]!

      let rawBody: unknown
      try {
        rawBody = await request.json()
      } catch {
        return jsonResponse({ error: 'Invalid JSON body.' }, 400)
      }

      if (action === 'replies') {
        const parsed = CreateMissedReplySchema.safeParse(rawBody)
        if (!parsed.success) {
          return jsonResponse(
            { error: parsed.error.issues[0]?.message ?? 'Invalid reply.' },
            400,
          )
        }
        const moderator = createModerationProvider({
          provider: env.MODERATION_PROVIDER,
          openaiApiKey: env.OPENAI_API_KEY,
        })
        const mod = await moderator.check({ content: parsed.data.content })
        if (!mod.allowed) {
          return jsonResponse(
            { error: mod.reason ?? 'Reply rejected by moderation.' },
            422,
          )
        }
        const res = await addMissedReply(env.DB, {
          postId,
          content: parsed.data.content,
        })
        if (!res.ok) return jsonResponse({ error: res.error }, res.status ?? 400)
        return jsonResponse({ reply: res.reply }, 201)
      }

      const secretParsed = AuthorSecretSchema.safeParse(rawBody)
      if (!secretParsed.success) {
        return jsonResponse({ error: 'Missing or invalid author private key.' }, 400)
      }

      if (action === 'inbox') {
        const res = await listMissedRepliesForAuthor(env.DB, {
          postId,
          authorSecret: secretParsed.data.authorSecret,
        })
        if (!res.ok) return jsonResponse({ error: res.error }, res.status ?? 403)
        return jsonResponse({ replies: res.replies ?? [] })
      }

      if (action === 'found') {
        const res = await markMissedPostFound(env.DB, {
          postId,
          authorSecret: secretParsed.data.authorSecret,
        })
        if (!res.ok) return jsonResponse({ error: res.error }, res.status ?? 403)
        return jsonResponse({ ok: true, status: 'found' })
      }
    }

    // 7. P1 Secret Room creation API (POST /api/secret-rooms)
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
      return jsonResponse({ code, hostToken, sharePath: `/r/${code}` }, 201, headers)
    }

    // 8. P1 Stranger Wall API (GET / POST /api/wall)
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

    // 9. WebSocket Control Plane -> Sharded MatchQueueDO (bypasses TanStack SSR)
    if (url.pathname === '/ws/match') {
      if (!isAllowedWebSocketOrigin(request, url)) {
        return new Response('Forbidden WebSocket origin', { status: 403 })
      }

      const [{ sid }, passEntries] = await Promise.all([
        resolveAnonymousSession(request, env, url),
        readPassCookieEntries(request, env, url),
      ])
      const verifiedPasses: ActivePassSummary[] = await verifyPassEntries(
        env.DB,
        passEntries,
      )

      const salt = resolveRuntimeSecret(env.IP_HASH_SALT, 'IP_HASH_SALT', isLocal)
      const [sidHash, ipHash] = await Promise.all([
        hashSessionId(salt, sid),
        hashIp(salt, getClientIp(request)),
      ])

      const shardCount = getMatchShardCount(env)
      const shardIdx = pickShardIndex(shardCount)
      const stub = env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName(`match-shard-${shardIdx}`))

      const translatePass = verifiedPasses.find((p) => p.feature === 'translate')
      const hasExcludePass = verifiedPasses.some((p) => p.feature === 'exclude_countries')
      const hasHideIpPass = verifiedPasses.some((p) => p.feature === 'hide_ip')

      // Free in open-source mode (ENABLE_BILLING=false); strictly gated by verified D1 pass when true
      const canExclude = !features.enableBilling || hasExcludePass
      const canHideIp = !features.enableBilling || hasHideIpPass
      const canTranslate =
        features.autoTranslate && (!features.enableBilling || Boolean(translatePass))

      const headers = new Headers(request.headers)
      headers.set('x-chatin-sid-hash', sidHash)
      headers.set('x-chatin-ip-hash', ipHash)
      headers.set('x-chatin-country', getClientCountry(request))
      headers.set('x-chatin-shard', String(shardIdx))
      headers.set('x-chatin-can-exclude', canExclude ? 'true' : 'false')
      headers.set('x-chatin-can-hide-ip', canHideIp ? 'true' : 'false')
      headers.set('x-chatin-can-translate', canTranslate ? 'true' : 'false')
      if (translatePass) {
        headers.set('x-chatin-translate-pass-id', translatePass.id)
      }
      headers.set('x-chatin-local-dev', isLocal ? 'true' : 'false')

      return stub.fetch(new Request(request.url, { headers, method: request.method }))
    }

    // 10. WebSocket Data Plane -> Per-Room ChatRoomDO (1 Room = 1 DO)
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

    // 11. WebSocket P1 Secret Room -> Isolated SecretRoomDO (/ws/secret/:code)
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

    // 12. Delegate all SSR pages & TanStack Server Functions to TanStack Start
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

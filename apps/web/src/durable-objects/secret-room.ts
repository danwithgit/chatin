import { DurableObject } from 'cloudflare:workers'
import {
  SecretQueueEngine,
  checkSlidingWindowLimit,
  resolveRuntimeSecret,
  validateChatMessage,
  verifyToken,
  type SecretGuestTicket,
} from '@chatin/core'
import {
  SecretClientEventSchema,
  type SecretServerEvent,
} from '@chatin/protocol'
import type { CloudflareEnv, SecretHostTokenPayload } from '../env'

interface HostAttachment {
  role: 'host'
  sidHash: string
  country: string | null
  msgTimestamps: number[]
  replaced?: boolean
}

interface GuestAttachment {
  role: 'guest'
  guestId: string
  sidHash: string
  country: string | null
  joinedAt: number
  state: 'active' | 'queued'
  msgTimestamps: number[]
}

type SecretSocketAttachment = HostAttachment | GuestAttachment

interface SecretRoomMeta {
  code: string
  hostSidHash: string
  closed: boolean
  createdAt: number
  hostDisconnectedAt: number | null
}

const META_KEY = 'secret_room_meta_v1'
const HOST_GRACE_MS = 60_000
const TOMBSTONE_CLEANUP_MS = 120_000

export class SecretRoomDO extends DurableObject<CloudflareEnv> {
  private readonly engine = new SecretQueueEngine()

  constructor(ctx: DurableObjectState, env: CloudflareEnv) {
    super(ctx, env)
    // Rehydrate active and queued guests cleanly after DO hibernation
    let active: SecretGuestTicket | null = null
    const waiting: SecretGuestTicket[] = []
    for (const ws of this.ctx.getWebSockets('guest')) {
      const att = ws.deserializeAttachment() as GuestAttachment | null
      if (!att || att.role !== 'guest') continue
      const ticket: SecretGuestTicket = {
        guestId: att.guestId,
        sidHash: att.sidHash,
        country: att.country,
        joinedAt: att.joinedAt,
      }
      if (att.state === 'active' && !active) {
        active = ticket
      } else {
        waiting.push(ticket)
      }
    }
    this.engine.restore(active, waiting)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    // Internal room initialization called by POST /api/secret-rooms
    if (
      url.pathname === '/internal/init' &&
      request.method === 'POST' &&
      request.headers.get('x-chatin-internal') === '1'
    ) {
      const body = (await request.json()) as { code: string; hostSidHash: string }
      const existing = await this.ctx.storage.get<SecretRoomMeta>(META_KEY)
      if (existing && !existing.closed) {
        return new Response('Room already exists', { status: 409 })
      }
      const meta: SecretRoomMeta = {
        code: body.code,
        hostSidHash: body.hostSidHash,
        closed: false,
        createdAt: Date.now(),
        hostDisconnectedAt: null,
      }
      await this.ctx.storage.put(META_KEY, meta)
      return new Response('ok')
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }

    const code = url.searchParams.get('code')
    const hostToken = url.searchParams.get('hostToken')
    const sidHash = request.headers.get('x-chatin-sid-hash') ?? crypto.randomUUID()
    const countryHeader = request.headers.get('x-chatin-country')
    const country = countryHeader && countryHeader !== 'XX' ? countryHeader : null
    const isLocalDev = request.headers.get('x-chatin-local-dev') === 'true'

    const meta = await this.ctx.storage.get<SecretRoomMeta>(META_KEY)
    if (!meta || (code && meta.code !== code)) {
      return new Response('Secret room not found', { status: 404 })
    }
    if (meta.closed) {
      return new Response('Secret room has been closed', { status: 410 })
    }

    // Host WebSocket upgrade
    if (hostToken) {
      const secret = resolveRuntimeSecret(
        this.env.TOKEN_SIGNING_SECRET,
        'TOKEN_SIGNING_SECRET',
        isLocalDev,
      )
      const verified = await verifyToken<SecretHostTokenPayload>(secret, hostToken)
      if (!verified || verified.code !== meta.code) {
        return new Response('Invalid or expired host token', { status: 403 })
      }

      for (const existing of this.ctx.getWebSockets('host')) {
        const att = existing.deserializeAttachment() as HostAttachment | null
        if (att) {
          att.replaced = true
          existing.serializeAttachment(att)
        }
        try {
          existing.close(1000, 'replaced')
        } catch {
          // ignore
        }
      }

      const pair = new WebSocketPair()
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket]

      const hostAtt: HostAttachment = {
        role: 'host',
        sidHash: verified.sidHash,
        country,
        msgTimestamps: [],
      }
      this.ctx.acceptWebSocket(server, ['host'])
      server.serializeAttachment(hostAtt)

      meta.hostDisconnectedAt = null
      await this.ctx.storage.put(META_KEY, meta)

      // Auto-promote first waiting guest if nobody is active yet
      let promoted = this.engine.activeGuest
      if (!promoted && this.engine.queueLength > 0) {
        const { next } = this.engine.promoteNext(true)
        promoted = next
      }

      this.send(server, {
        type: 'host_ready',
        code: meta.code,
        activeGuest: Boolean(promoted),
        queueLength: this.engine.queueLength,
      })

      if (promoted) {
        const guestWs = this.getGuestSocket(promoted.guestId)
        if (guestWs) {
          this.markGuestState(guestWs, 'active')
          this.send(server, {
            type: 'chat_started',
            role: 'host',
            peerCountry: promoted.country,
            queueLength: this.engine.queueLength,
          })
          this.send(guestWs, {
            type: 'chat_started',
            role: 'guest',
            peerCountry: hostAtt.country,
            queueLength: this.engine.queueLength,
          })
          this.broadcastQueuePositions()
        }
      }

      return new Response(null, { status: 101, webSocket: client })
    }

    // Guest WebSocket upgrade
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket]

    const guestId = crypto.randomUUID()
    const joinedAt = Date.now()
    const hostWs = this.getHostSocket()
    const hostOnline = Boolean(hostWs)

    const ticket: SecretGuestTicket = {
      guestId,
      sidHash,
      country,
      joinedAt,
    }

    const result = this.engine.enqueueGuest(ticket, hostOnline)
    const guestAtt: GuestAttachment = {
      role: 'guest',
      guestId,
      sidHash,
      country,
      joinedAt,
      state: result.status === 'active' ? 'active' : 'queued',
      msgTimestamps: [],
    }

    this.ctx.acceptWebSocket(server, ['guest', guestId])
    server.serializeAttachment(guestAtt)

    if (result.status === 'active' && hostWs) {
      const hostAtt = hostWs.deserializeAttachment() as HostAttachment | null
      this.send(server, {
        type: 'chat_started',
        role: 'guest',
        peerCountry: hostAtt?.country ?? null,
        queueLength: this.engine.queueLength,
      })
      this.send(hostWs, {
        type: 'chat_started',
        role: 'host',
        peerCountry: country,
        queueLength: this.engine.queueLength,
      })
    } else if (result.status === 'queued') {
      this.send(server, {
        type: 'guest_queued',
        position: result.position,
        queueLength: this.engine.queueLength,
        hostOnline,
      })
      if (hostWs) {
        this.send(hostWs, {
          type: 'queue_updated',
          queueLength: this.engine.queueLength,
        })
      }
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  async alarm(): Promise<void> {
    const meta = await this.ctx.storage.get<SecretRoomMeta>(META_KEY)
    if (!meta) return

    if (meta.closed) {
      await this.ctx.storage.deleteAll()
      return
    }

    // Host did not reconnect within grace window -> close room cleanly
    if (meta.hostDisconnectedAt !== null && !this.getHostSocket()) {
      await this.closeEntireRoom(meta, 'Host disconnected.')
    }
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as SecretSocketAttachment | null
    if (!att || (att.role === 'host' && att.replaced)) return

    let parsedJson: unknown
    try {
      const text =
        typeof rawMessage === 'string'
          ? rawMessage
          : new TextDecoder().decode(rawMessage)
      parsedJson = JSON.parse(text)
    } catch {
      this.send(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON.' })
      return
    }

    const parsed = SecretClientEventSchema.safeParse(parsedJson)
    if (!parsed.success) {
      this.send(ws, { type: 'error', code: 'INVALID_EVENT', message: 'Invalid secret room event.' })
      return
    }

    const event = parsed.data
    if (event.type === 'ping') {
      this.send(ws, { type: 'pong' })
      return
    }

    const meta = await this.ctx.storage.get<SecretRoomMeta>(META_KEY)
    if (!meta || meta.closed) return

    if (event.type === 'close_room') {
      if (att.role !== 'host') {
        this.send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Only the host can close the room.' })
        return
      }
      await this.closeEntireRoom(meta, 'Host closed the room.')
      return
    }

    if (event.type === 'next_guest') {
      if (att.role !== 'host') {
        this.send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Only the host can switch guests.' })
        return
      }
      this.advanceToNextGuest(ws, 'host_next')
      return
    }

    if (event.type === 'leave') {
      if (att.role === 'host') {
        await this.closeEntireRoom(meta, 'Host left the room.')
      } else {
        this.handleGuestDeparture(att.guestId, true)
        try {
          ws.close(1000, 'left')
        } catch {
          // ignore
        }
      }
      return
    }

    const peerWs = this.resolveChatPeer(att)

    if (event.type === 'typing') {
      if (peerWs) {
        this.send(peerWs, { type: 'peer_typing', isTyping: event.isTyping })
      }
      return
    }

    if (event.type === 'send_msg') {
      if (!peerWs) {
        this.send(ws, {
          type: 'error',
          code: 'NO_ACTIVE_PEER',
          message: 'No active chat partner right now.',
        })
        return
      }

      const nowMs = Date.now()
      const rate = checkSlidingWindowLimit(att.msgTimestamps, nowMs)
      att.msgTimestamps = rate.nextTimestamps
      ws.serializeAttachment(att)
      if (!rate.allowed) {
        this.send(ws, {
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Sending messages too quickly. Please slow down.',
        })
        return
      }

      const check = validateChatMessage(event.text)
      if (!check.ok || !check.sanitized) {
        this.send(ws, {
          type: 'error',
          code: check.errorCode ?? 'INVALID_MESSAGE',
          message: check.errorMessage ?? 'Message rejected.',
        })
        return
      }

      const id = crypto.randomUUID()
      // Pure live memory relay — zero DB storage
      this.send(ws, {
        type: 'msg',
        id,
        sender: 'self',
        text: check.sanitized,
        ts: nowMs,
        clientMsgId: event.clientMsgId,
      })
      this.send(peerWs, {
        type: 'msg',
        id,
        sender: 'peer',
        text: check.sanitized,
        ts: nowMs,
      })
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as SecretSocketAttachment | null
    if (!att) return
    if (att.role === 'host') {
      if (att.replaced) return
      const meta = await this.ctx.storage.get<SecretRoomMeta>(META_KEY)
      if (!meta || meta.closed) return

      const active = this.engine.activeGuest
      if (active) {
        const guestWs = this.getGuestSocket(active.guestId)
        if (guestWs) {
          this.send(guestWs, {
            type: 'chat_ended',
            reason: 'host_disconnected',
            queueLength: this.engine.queueLength,
          })
        }
      }
      meta.hostDisconnectedAt = Date.now()
      await this.ctx.storage.put(META_KEY, meta)
      await this.ctx.storage.setAlarm(Date.now() + HOST_GRACE_MS)
      return
    }

    this.handleGuestDeparture(att.guestId, true)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws)
  }

  private resolveChatPeer(att: SecretSocketAttachment): WebSocket | null {
    if (att.role === 'host') {
      const active = this.engine.activeGuest
      return active ? this.getGuestSocket(active.guestId) : null
    }
    if (this.engine.activeGuest?.guestId === att.guestId) {
      return this.getHostSocket()
    }
    return null
  }

  private handleGuestDeparture(guestId: string, autoPromote: boolean): void {
    const { wasActive, removed } = this.engine.removeGuest(guestId)
    if (!removed) return

    const hostWs = this.getHostSocket()
    if (wasActive && hostWs) {
      this.send(hostWs, {
        type: 'chat_ended',
        reason: 'guest_left',
        queueLength: this.engine.queueLength,
      })
      if (autoPromote) {
        this.promoteFromQueue(hostWs)
      }
    } else {
      if (hostWs) {
        this.send(hostWs, {
          type: 'queue_updated',
          queueLength: this.engine.queueLength,
        })
      }
      this.broadcastQueuePositions()
    }
  }

  private advanceToNextGuest(
    hostWs: WebSocket,
    reason: 'host_next' | 'guest_left',
  ): void {
    const prev = this.engine.activeGuest
    const { previous, next } = this.engine.promoteNext(true)

    const ended = previous ?? prev
    if (ended) {
      const prevWs = this.getGuestSocket(ended.guestId)
      if (prevWs) {
        this.send(prevWs, {
          type: 'chat_ended',
          reason,
          queueLength: this.engine.queueLength,
        })
        try {
          prevWs.close(1000, reason)
        } catch {
          // ignore
        }
      }
    }

    if (next) {
      this.activatePromotedGuest(hostWs, next)
    } else {
      this.send(hostWs, {
        type: 'chat_ended',
        reason,
        queueLength: 0,
      })
    }
    this.broadcastQueuePositions()
  }

  private promoteFromQueue(hostWs: WebSocket): void {
    // Loop in case a queued guest disconnected silently
    for (let i = 0; i < 10; i++) {
      const { next } = this.engine.promoteNext(true)
      if (!next) break
      const guestWs = this.getGuestSocket(next.guestId)
      if (guestWs) {
        this.activatePromotedGuest(hostWs, next)
        this.broadcastQueuePositions()
        return
      }
    }
    this.broadcastQueuePositions()
  }

  private activatePromotedGuest(hostWs: WebSocket, guest: SecretGuestTicket): void {
    const guestWs = this.getGuestSocket(guest.guestId)
    if (!guestWs) return
    const hostAtt = hostWs.deserializeAttachment() as HostAttachment | null
    this.markGuestState(guestWs, 'active')
    this.send(hostWs, {
      type: 'chat_started',
      role: 'host',
      peerCountry: guest.country,
      queueLength: this.engine.queueLength,
    })
    this.send(guestWs, {
      type: 'chat_started',
      role: 'guest',
      peerCountry: hostAtt?.country ?? null,
      queueLength: this.engine.queueLength,
    })
  }

  private broadcastQueuePositions(): void {
    const waiting = this.engine.getWaitingList()
    const total = waiting.length
    for (let i = 0; i < waiting.length; i++) {
      const ws = this.getGuestSocket(waiting[i]!.guestId)
      if (ws) {
        this.send(ws, {
          type: 'queue_updated',
          queueLength: total,
          position: i + 1,
        })
      }
    }
  }

  private async closeEntireRoom(meta: SecretRoomMeta, reason: string): Promise<void> {
    meta.closed = true
    await this.ctx.storage.put(META_KEY, meta)

    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, { type: 'room_closed', reason })
      try {
        ws.close(1000, 'room_closed')
      } catch {
        // ignore
      }
    }
    await this.ctx.storage.setAlarm(Date.now() + TOMBSTONE_CLEANUP_MS)
  }

  private getHostSocket(): WebSocket | null {
    for (const ws of this.ctx.getWebSockets('host')) {
      const att = ws.deserializeAttachment() as HostAttachment | null
      if (!att?.replaced && ws.readyState === WebSocket.OPEN) {
        return ws
      }
    }
    return null
  }

  private getGuestSocket(guestId: string): WebSocket | null {
    const ws = this.ctx.getWebSockets(guestId)[0]
    if (!ws || ws.readyState !== WebSocket.OPEN) return null
    return ws
  }

  private markGuestState(ws: WebSocket, state: 'active' | 'queued'): void {
    const att = ws.deserializeAttachment() as GuestAttachment | null
    if (!att || att.role !== 'guest') return
    att.state = state
    ws.serializeAttachment(att)
  }

  private send(ws: WebSocket, payload: SecretServerEvent): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // ignore send race
    }
  }
}

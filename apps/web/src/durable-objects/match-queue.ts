import { DurableObject } from 'cloudflare:workers'
import {
  MatchQueueEngine,
  computeBanDurationSec,
  createEmptyAbuseHistory,
  getRemainingCooldownSec,
  recordOpenerHash,
  recordRoomExit,
  resolveRuntimeSecret,
  signToken,
  type AbuseHistory,
  type QueueTicket,
} from '@chatin/core'
import {
  MatchClientEventSchema,
  type MatchServerEvent,
} from '@chatin/protocol'
import { getActiveIpBan, upsertIpBan } from '../lib/d1-store'
import type {
  AbuseFeedbackPayload,
  CloudflareEnv,
  RoomTokenPayload,
} from '../env'

interface MatchSocketAttachment {
  ticketId: string
  sidHash: string
  ipHash: string
  country: string | null
  shard: number
  canExcludeCountries: boolean
  canHideIp: boolean
  canTranslate: boolean
  translatePassId: string | null
  isLocalDev: boolean
  queued: boolean
  ticket?: QueueTicket
}

interface BanRecord {
  offenses: number
  bannedUntilMs: number
  reporters: Array<{ reporterIpHash: string; ts: number }>
}

const REPORT_WINDOW_MS = 30 * 60 * 1000
const REPORTS_TO_BAN = 3
const MAX_RECENT_PEERS = 3

export class MatchQueueDO extends DurableObject<CloudflareEnv> {
  private readonly engine = new MatchQueueEngine()
  private readonly abuseBySid = new Map<string, AbuseHistory>()
  private readonly recentPeersBySid = new Map<string, string[]>()
  private readonly bansByIp = new Map<string, BanRecord>()

  constructor(ctx: DurableObjectState, env: CloudflareEnv) {
    super(ctx, env)
    // Rehydrate waiting queue tickets cleanly after DO Hibernation
    const waitingTickets: QueueTicket[] = []
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as MatchSocketAttachment | null
      if (att?.queued && att.ticket) {
        waitingTickets.push(att.ticket)
      }
    }
    waitingTickets.sort((a, b) => a.joinedAt - b.joinedAt)
    for (const ticket of waitingTickets) {
      this.engine.enqueue(ticket, ticket.joinedAt)
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    // Internal anti-abuse & recent-peer feedback from ChatRoomDO
    if (
      url.pathname === '/internal/abuse' &&
      request.method === 'POST' &&
      request.headers.get('x-chatin-internal') === '1'
    ) {
      const body = (await request.json()) as AbuseFeedbackPayload
      await this.applyAbuseFeedback(body)
      return new Response('ok')
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }

    const sidHash = request.headers.get('x-chatin-sid-hash') ?? crypto.randomUUID()
    const ipHash = request.headers.get('x-chatin-ip-hash') ?? 'local'
    const countryHeader = request.headers.get('x-chatin-country')
    const country = countryHeader && countryHeader !== 'XX' ? countryHeader : null
    const shard = Number.parseInt(request.headers.get('x-chatin-shard') ?? '0', 10) || 0
    const canExcludeCountries = request.headers.get('x-chatin-can-exclude') === 'true'
    const canHideIp = request.headers.get('x-chatin-can-hide-ip') === 'true'
    const canTranslate = request.headers.get('x-chatin-can-translate') === 'true'
    const translatePassId = request.headers.get('x-chatin-translate-pass-id') || null
    const isLocalDev = request.headers.get('x-chatin-local-dev') === 'true'

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket]

    const ticketId = crypto.randomUUID()
    const attachment: MatchSocketAttachment = {
      ticketId,
      sidHash,
      ipHash,
      country,
      shard,
      canExcludeCountries,
      canHideIp,
      canTranslate,
      translatePassId,
      isLocalDev,
      queued: false,
    }

    this.ctx.acceptWebSocket(server, [ticketId])
    server.serializeAttachment(attachment)

    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as MatchSocketAttachment | null
    if (!att) return

    let parsedJson: unknown
    try {
      const text =
        typeof rawMessage === 'string'
          ? rawMessage
          : new TextDecoder().decode(rawMessage)
      parsedJson = JSON.parse(text)
    } catch {
      this.send(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON message.' })
      return
    }

    const result = MatchClientEventSchema.safeParse(parsedJson)
    if (!result.success) {
      this.send(ws, { type: 'error', code: 'INVALID_EVENT', message: 'Invalid match event.' })
      return
    }

    const event = result.data

    if (event.type === 'ping') {
      this.send(ws, { type: 'pong' })
      return
    }

    if (event.type === 'leave_queue') {
      this.engine.removeByTicketId(att.ticketId)
      att.queued = false
      att.ticket = undefined
      ws.serializeAttachment(att)
      return
    }

    if (event.type === 'join_queue') {
      const nowMs = Date.now()

      // 1. Check global D1 ban + shard-local ban by IP hash
      const localBan = this.bansByIp.get(att.ipHash)
      if (localBan && localBan.bannedUntilMs > nowMs) {
        this.send(ws, {
          type: 'banned',
          retryAfterSec: Math.ceil((localBan.bannedUntilMs - nowMs) / 1000),
          reason: 'Temporarily restricted due to multiple community reports.',
        })
        return
      }
      const globalBan = await getActiveIpBan(this.env.DB, att.ipHash, nowMs)
      if (globalBan) {
        this.send(ws, {
          type: 'banned',
          retryAfterSec: Math.max(1, Math.ceil((globalBan.expiresAt - nowMs) / 1000)),
          reason: globalBan.reason,
        })
        return
      }

      // 2. Check progressive rematch cooldown by session hash
      const history = this.abuseBySid.get(att.sidHash) ?? createEmptyAbuseHistory()
      const remainingSec = getRemainingCooldownSec(history, nowMs)
      if (remainingSec > 0) {
        this.send(ws, {
          type: 'cooldown',
          retryAfterSec: remainingSec,
          reason: 'Please wait a moment before matching again.',
        })
        return
      }

      // Prune expired queue entries
      this.engine.pruneExpired(5 * 60 * 1000, nowMs)

      // Enforce per-feature pass entitlements server-side
      const hideIp = att.canHideIp ? Boolean(event.hideIp) : false
      const excludedCountries = att.canExcludeCountries
        ? (event.excludedCountries ?? [])
        : []
      const autoTranslate = att.canTranslate ? Boolean(event.autoTranslate) : false

      const ticket: QueueTicket = {
        ticketId: att.ticketId,
        sidHash: att.sidHash,
        ipHash: att.ipHash,
        country: att.country,
        hideIp,
        excludedCountries,
        lang: event.lang ?? 'en',
        autoTranslate,
        translatePassId: autoTranslate ? att.translatePassId : null,
        recentPeers: this.recentPeersBySid.get(att.sidHash) ?? [],
        joinedAt: nowMs,
      }

      const match = this.tryPairLiveSockets(ticket, nowMs)
      if (!match) {
        att.queued = true
        att.ticket = ticket
        ws.serializeAttachment(att)
        this.send(ws, {
          type: 'queued',
          shard: att.shard,
          waitingCount: this.engine.size,
        })
        return
      }

      const { a, b, wsA, wsB } = match

      const attA = wsA.deserializeAttachment() as MatchSocketAttachment | null
      if (attA) {
        attA.queued = false
        attA.ticket = undefined
        wsA.serializeAttachment(attA)
      }
      att.queued = false
      att.ticket = undefined
      ws.serializeAttachment(att)

      const roomId = crypto.randomUUID()
      const secret = resolveRuntimeSecret(
        this.env.TOKEN_SIGNING_SECRET,
        'TOKEN_SIGNING_SECRET',
        att.isLocalDev,
      )

      const [tokenA, tokenB] = await Promise.all([
        signToken<RoomTokenPayload>(
          secret,
          {
            roomId,
            role: 'a',
            sidHash: a.sidHash,
            ipHash: a.ipHash,
            country: a.hideIp ? null : a.country,
            hideIp: a.hideIp,
            lang: a.lang,
            autoTranslate: Boolean(a.autoTranslate),
            translatePassId: a.translatePassId ?? null,
            shard: att.shard,
          },
          60,
          nowMs,
        ),
        signToken<RoomTokenPayload>(
          secret,
          {
            roomId,
            role: 'b',
            sidHash: b.sidHash,
            ipHash: b.ipHash,
            country: b.hideIp ? null : b.country,
            hideIp: b.hideIp,
            lang: b.lang,
            autoTranslate: Boolean(b.autoTranslate),
            translatePassId: b.translatePassId ?? null,
            shard: att.shard,
          },
          60,
          nowMs,
        ),
      ])

      this.send(wsA, { type: 'matched', roomId, roomToken: tokenA, role: 'a' })
      this.send(wsB, { type: 'matched', roomId, roomToken: tokenB, role: 'b' })

      try {
        wsA.close(1000, 'matched')
      } catch {
        // ignore close race
      }
      try {
        wsB.close(1000, 'matched')
      } catch {
        // ignore close race
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.cleanupSocket(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.cleanupSocket(ws)
  }

  private tryPairLiveSockets(
    incoming: QueueTicket,
    nowMs: number,
  ): { a: QueueTicket; b: QueueTicket; wsA: WebSocket; wsB: WebSocket } | null {
    for (let attempt = 0; attempt < 5; attempt++) {
      const match = this.engine.enqueue(incoming, nowMs)
      if (!match) return null

      const wsA = this.getLiveSocket(match.a.ticketId)
      const wsB = this.getLiveSocket(match.b.ticketId)

      if (wsA && wsB) {
        return { a: match.a, b: match.b, wsA, wsB }
      }
      if (!wsB) {
        if (wsA) this.engine.enqueue(match.a, nowMs)
        return null
      }
    }
    return null
  }

  private getLiveSocket(ticketId: string): WebSocket | null {
    const ws = this.ctx.getWebSockets(ticketId)[0]
    if (!ws || ws.readyState !== WebSocket.OPEN) return null
    return ws
  }

  private async applyAbuseFeedback(fb: AbuseFeedbackPayload): Promise<void> {
    const nowMs = Date.now()

    if (fb.peerSidHash) {
      const prev = this.recentPeersBySid.get(fb.sidHash) ?? []
      const updated = [fb.peerSidHash, ...prev.filter((id) => id !== fb.peerSidHash)].slice(
        0,
        MAX_RECENT_PEERS,
      )
      this.recentPeersBySid.set(fb.sidHash, updated)
    }

    let history = this.abuseBySid.get(fb.sidHash) ?? createEmptyAbuseHistory()
    history = recordRoomExit(history, {
      durationMs: fb.durationMs,
      selfSentCount: fb.selfSentCount,
      peerSentCount: fb.peerSentCount,
      nowMs,
    }).history

    if (fb.openerHash) {
      history = recordOpenerHash(history, fb.openerHash, nowMs).history
    }
    this.abuseBySid.set(fb.sidHash, history)

    if (fb.reported && fb.reporterIpHash) {
      const rec = this.bansByIp.get(fb.ipHash) ?? {
        offenses: 0,
        bannedUntilMs: 0,
        reporters: [],
      }
      const fresh = rec.reporters.filter((r) => nowMs - r.ts <= REPORT_WINDOW_MS)
      if (!fresh.some((r) => r.reporterIpHash === fb.reporterIpHash)) {
        fresh.push({ reporterIpHash: fb.reporterIpHash, ts: nowMs })
      }
      rec.reporters = fresh

      if (fresh.length >= REPORTS_TO_BAN) {
        const banSec = computeBanDurationSec(rec.offenses)
        rec.offenses += 1
        rec.bannedUntilMs = nowMs + banSec * 1000
        rec.reporters = []
        await upsertIpBan(this.env.DB, {
          ipHash: fb.ipHash,
          sidHash: fb.sidHash,
          reason: 'Temporarily restricted due to multiple independent reports.',
          durationSec: banSec,
          nowMs,
        })
      }
      this.bansByIp.set(fb.ipHash, rec)
    }
  }

  private cleanupSocket(ws: WebSocket): void {
    const att = ws.deserializeAttachment() as MatchSocketAttachment | null
    if (!att) return
    this.engine.removeByTicketId(att.ticketId)
  }

  private send(ws: WebSocket, payload: MatchServerEvent): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // ignore send errors on closing sockets
    }
  }
}

import { DurableObject } from 'cloudflare:workers'
import {
  ROOM_REVEAL_DELAY_MS,
  checkSlidingWindowLimit,
  isExemptGreeting,
  resolveRuntimeSecret,
  sha256Hex,
  shouldRevealRegion,
  validateChatMessage,
  verifyToken,
  type RoomRevealState,
} from '@chatin/core'
import {
  MAX_TRANSLATED_PER_ROOM,
  createTranslationProvider,
  normalizeLangCode,
} from '@chatin/plugin-translate'
import { RoomClientEventSchema, type RoomServerEvent } from '@chatin/protocol'
import {
  consumeGlobalDailyQuota,
  consumeTranslatePassQuota,
} from '../lib/d1-store'
import type {
  AbuseFeedbackPayload,
  CloudflareEnv,
  RoomTokenPayload,
} from '../env'

interface ParticipantAttachment {
  role: 'a' | 'b'
  sidHash: string
  ipHash: string
  country: string | null
  hideIp: boolean
  lang: string
  autoTranslate: boolean
  translatePassId: string | null
  shard: number
  joinedAt: number
  msgTimestamps: number[]
  replaced?: boolean
}

interface StoredRoomMeta extends RoomRevealState {
  closed: boolean
  createdAt: number
  aOpenerHash: string | null
  bOpenerHash: string | null
  translatedCount: number
  feedbackSent: boolean
}

const META_KEY = 'room_meta_v2'
const JOIN_TIMEOUT_MS = 15_000
const TOMBSTONE_CLEANUP_MS = 70_000

export class ChatRoomDO extends DurableObject<CloudflareEnv> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }

    const url = new URL(request.url)
    const token = url.searchParams.get('token')
    const roomId = url.searchParams.get('roomId')
    const isLocalDev = request.headers.get('x-chatin-local-dev') === 'true'

    if (!token || !roomId) {
      return new Response('Missing room token', { status: 401 })
    }

    const secret = resolveRuntimeSecret(
      this.env.TOKEN_SIGNING_SECRET,
      'TOKEN_SIGNING_SECRET',
      isLocalDev,
    )
    const verified = await verifyToken<RoomTokenPayload>(secret, token)
    if (!verified || verified.roomId !== roomId) {
      return new Response('Invalid or expired room token', { status: 403 })
    }

    const meta = await this.loadMeta()
    if (meta.closed) {
      return new Response('Room already closed', { status: 410 })
    }

    // Mark stale socket as replaced before closing so webSocketClose ignores it
    for (const existing of this.ctx.getWebSockets(verified.role)) {
      const existingAtt = existing.deserializeAttachment() as ParticipantAttachment | null
      if (existingAtt) {
        existingAtt.replaced = true
        existing.serializeAttachment(existingAtt)
      }
      try {
        existing.close(1000, 'replaced')
      } catch {
        // ignore
      }
    }

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket]

    const nowMs = Date.now()
    const attachment: ParticipantAttachment = {
      role: verified.role,
      sidHash: verified.sidHash,
      ipHash: verified.ipHash,
      country: verified.country,
      hideIp: verified.hideIp,
      lang: verified.lang || 'en',
      autoTranslate: Boolean(verified.autoTranslate),
      translatePassId: verified.translatePassId ?? null,
      shard: verified.shard,
      joinedAt: nowMs,
      msgTimestamps: [],
    }

    this.ctx.acceptWebSocket(server, [verified.role])
    server.serializeAttachment(attachment)

    const peer = this.getPeerSocket(verified.role)
    const peerConnected = Boolean(peer)

    if (!peerConnected) {
      await this.saveMeta(meta)
      await this.ctx.storage.setAlarm(nowMs + JOIN_TIMEOUT_MS)
    }

    this.send(server, {
      type: 'room_ready',
      role: verified.role,
      peerConnected,
      revealDelaySec: Math.floor(ROOM_REVEAL_DELAY_MS / 1000),
    })

    if (peer) {
      if (meta.bothConnectedAt === null) {
        meta.bothConnectedAt = nowMs
        await this.saveMeta(meta)
        await this.ctx.storage.setAlarm(nowMs + ROOM_REVEAL_DELAY_MS)
      }

      const peerAtt = peer.deserializeAttachment() as ParticipantAttachment | null
      this.send(server, {
        type: 'peer_joined',
        regionVisible: meta.regionRevealed,
        country: meta.regionRevealed
          ? (peerAtt?.hideIp ? null : peerAtt?.country ?? null)
          : null,
      })
      this.send(peer, {
        type: 'peer_joined',
        regionVisible: meta.regionRevealed,
        country: meta.regionRevealed
          ? (attachment.hideIp ? null : attachment.country)
          : null,
      })
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  async alarm(): Promise<void> {
    const meta = await this.loadMeta()
    const nowMs = Date.now()

    if (meta.closed) {
      await this.ctx.storage.deleteAll()
      return
    }

    if (meta.bothConnectedAt === null) {
      for (const ws of this.ctx.getWebSockets()) {
        this.send(ws, { type: 'peer_left', reason: 'disconnected' })
      }
      await this.closeRoom('join_timeout', meta)
      return
    }

    if (shouldRevealRegion(meta, nowMs)) {
      await this.revealRegionsToBoth(meta)
    }
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as ParticipantAttachment | null
    if (!att || att.replaced) return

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

    const parsed = RoomClientEventSchema.safeParse(parsedJson)
    if (!parsed.success) {
      this.send(ws, { type: 'error', code: 'INVALID_EVENT', message: 'Invalid room event.' })
      return
    }

    const event = parsed.data
    const peer = this.getPeerSocket(att.role)
    const meta = await this.loadMeta()

    if (meta.closed) {
      return
    }

    if (event.type === 'ping') {
      this.send(ws, { type: 'pong' })
      return
    }

    if (event.type === 'typing') {
      if (peer) {
        this.send(peer, { type: 'peer_typing', isTyping: event.isTyping })
      }
      return
    }

    if (event.type === 'leave') {
      if (peer) {
        this.send(peer, { type: 'peer_left', reason: 'left' })
      }
      await this.reportRoomOutcome(meta, att.role, false)
      await this.closeRoom('left', meta)
      return
    }

    if (event.type === 'report') {
      this.send(ws, { type: 'reported_ack' })
      if (peer) {
        this.send(peer, { type: 'peer_left', reason: 'reported' })
      }
      await this.reportRoomOutcome(meta, att.role, true)
      await this.closeRoom('reported', meta)
      return
    }

    if (event.type === 'send_msg') {
      if (meta.bothConnectedAt === null || !peer) {
        this.send(ws, {
          type: 'error',
          code: 'PEER_NOT_READY',
          message: 'Waiting for your partner to connect…',
        })
        return
      }

      const nowMs = Date.now()
      const rateCheck = checkSlidingWindowLimit(att.msgTimestamps, nowMs)
      att.msgTimestamps = rateCheck.nextTimestamps
      ws.serializeAttachment(att)

      if (!rateCheck.allowed) {
        this.send(ws, {
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'You are sending messages too quickly. Please slow down.',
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

      // Pre-delivery two-way Auto-Translate when enabled by either side
      const peerAtt = peer.deserializeAttachment() as ParticipantAttachment | null
      let translatedForPeer: string | undefined

      const shouldTranslate =
        (att.autoTranslate || Boolean(peerAtt?.autoTranslate)) &&
        peerAtt &&
        normalizeLangCode(att.lang) !== normalizeLangCode(peerAtt.lang) &&
        meta.translatedCount < MAX_TRANSLATED_PER_ROOM

      if (shouldTranslate && peerAtt) {
        const dailyLimit =
          Number.parseInt(this.env.DAILY_TRANSLATE_LIMIT ?? '10000', 10) || 10000
        const passId = att.translatePassId ?? peerAtt.translatePassId
        const globalOk = await consumeGlobalDailyQuota(
          this.env.DB,
          'translations',
          dailyLimit,
          nowMs,
        )
        const quotaOk =
          globalOk &&
          (passId ? await consumeTranslatePassQuota(this.env.DB, passId, nowMs) : true)

        if (quotaOk) {
          const translator = createTranslationProvider({
            provider: this.env.TRANSLATE_PROVIDER,
            openaiApiKey: this.env.OPENAI_API_KEY,
            openaiModel: this.env.OPENAI_TRANSLATE_MODEL,
            workersAi: this.env.AI,
          })
          const tr = await translator.translate({
            text: check.sanitized,
            sourceLang: att.lang,
            targetLang: peerAtt.lang,
          })
          if (tr.didTranslate) {
            translatedForPeer = tr.translatedText
          }
        }
      }

      const id = crypto.randomUUID()
      const openerHash =
        !isExemptGreeting(check.sanitized)
          ? await sha256Hex(check.sanitized.toLowerCase())
          : null

      // Echo confirmed message to sender and deliver directly translated to peer
      this.send(ws, {
        type: 'msg',
        id,
        sender: 'self',
        text: check.sanitized,
        ts: nowMs,
        clientMsgId: event.clientMsgId,
      })

      this.send(peer, {
        type: 'msg',
        id,
        sender: 'peer',
        text: check.sanitized,
        translatedText: translatedForPeer,
        ts: nowMs,
      })

      // Reload meta AFTER external awaits (D1 / translation / crypto) so no external await
      // interleaves between storage.get and storage.put (prevents concurrent count clobbering)
      const freshMeta = await this.loadMeta()
      if (freshMeta.closed) return
      if (translatedForPeer) {
        freshMeta.translatedCount += 1
      }
      if (att.role === 'a') {
        if (freshMeta.aSentCount === 0 && openerHash) {
          freshMeta.aOpenerHash = openerHash
        }
        freshMeta.aSentCount += 1
      } else {
        if (freshMeta.bSentCount === 0 && openerHash) {
          freshMeta.bOpenerHash = openerHash
        }
        freshMeta.bSentCount += 1
      }

      if (shouldRevealRegion(freshMeta, nowMs)) {
        await this.revealRegionsToBoth(freshMeta)
      } else {
        await this.saveMeta(freshMeta)
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as ParticipantAttachment | null
    if (!att || att.replaced) return

    const meta = await this.loadMeta()
    if (meta.closed) return

    const peer = this.getPeerSocket(att.role)
    if (peer) {
      this.send(peer, { type: 'peer_left', reason: 'disconnected' })
    }
    await this.reportRoomOutcome(meta, att.role, false)
    await this.closeRoom('disconnected', meta)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws)
  }

  private getPeerSocket(selfRole: 'a' | 'b'): WebSocket | null {
    const peerRole = selfRole === 'a' ? 'b' : 'a'
    const sockets = this.ctx.getWebSockets(peerRole)
    for (const s of sockets) {
      const a = s.deserializeAttachment() as ParticipantAttachment | null
      if (!a?.replaced) return s
    }
    return null
  }

  private async revealRegionsToBoth(meta: StoredRoomMeta): Promise<void> {
    meta.regionRevealed = true
    await this.saveMeta(meta)

    const wsA = this.getActiveSocket('a')
    const wsB = this.getActiveSocket('b')
    const attA = wsA?.deserializeAttachment() as ParticipantAttachment | null
    const attB = wsB?.deserializeAttachment() as ParticipantAttachment | null

    if (wsA) {
      this.send(wsA, {
        type: 'region_revealed',
        country: attB?.hideIp ? null : attB?.country ?? null,
      })
    }
    if (wsB) {
      this.send(wsB, {
        type: 'region_revealed',
        country: attA?.hideIp ? null : attA?.country ?? null,
      })
    }
  }

  private getActiveSocket(role: 'a' | 'b'): WebSocket | null {
    for (const s of this.ctx.getWebSockets(role)) {
      const a = s.deserializeAttachment() as ParticipantAttachment | null
      if (!a?.replaced) return s
    }
    return null
  }

  private async reportRoomOutcome(
    meta: StoredRoomMeta,
    exitingRole: 'a' | 'b',
    reportedPeer: boolean,
  ): Promise<void> {
    if (meta.feedbackSent || meta.bothConnectedAt === null) return
    meta.feedbackSent = true

    const wsA = this.getActiveSocket('a')
    const wsB = this.getActiveSocket('b')
    const attA = wsA?.deserializeAttachment() as ParticipantAttachment | null
    const attB = wsB?.deserializeAttachment() as ParticipantAttachment | null
    const durationMs = Math.max(0, Date.now() - meta.bothConnectedAt)

    const tasks: Promise<unknown>[] = []

    if (attA) {
      const isExiting = exitingRole === 'a'
      const isReported = reportedPeer && exitingRole === 'b'
      const payload: AbuseFeedbackPayload = {
        sidHash: attA.sidHash,
        ipHash: attA.ipHash,
        peerSidHash: attB?.sidHash ?? null,
        durationMs: isExiting ? durationMs : Math.max(durationMs, 10_000),
        selfSentCount: meta.aSentCount,
        peerSentCount: meta.bSentCount,
        openerHash: meta.aOpenerHash,
        reported: isReported,
        reporterIpHash: isReported ? (attB?.ipHash ?? null) : null,
      }
      tasks.push(this.postAbuseFeedback(attA.shard, payload))
    }

    if (attB) {
      const isExiting = exitingRole === 'b'
      const isReported = reportedPeer && exitingRole === 'a'
      const payload: AbuseFeedbackPayload = {
        sidHash: attB.sidHash,
        ipHash: attB.ipHash,
        peerSidHash: attA?.sidHash ?? null,
        durationMs: isExiting ? durationMs : Math.max(durationMs, 10_000),
        selfSentCount: meta.bSentCount,
        peerSentCount: meta.aSentCount,
        openerHash: meta.bOpenerHash,
        reported: isReported,
        reporterIpHash: isReported ? (attA?.ipHash ?? null) : null,
      }
      tasks.push(this.postAbuseFeedback(attB.shard, payload))
    }

    await Promise.allSettled(tasks)
  }

  private async postAbuseFeedback(
    shard: number,
    payload: AbuseFeedbackPayload,
  ): Promise<void> {
    const stub = this.env.MATCH_QUEUE.get(
      this.env.MATCH_QUEUE.idFromName(`match-shard-${shard}`),
    )
    await stub.fetch('https://match-queue/internal/abuse', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-chatin-internal': '1',
      },
      body: JSON.stringify(payload),
    })
  }

  private async closeRoom(reason: string, meta: StoredRoomMeta): Promise<void> {
    meta.closed = true
    await this.saveMeta(meta)

    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, reason)
      } catch {
        // ignore
      }
    }

    await this.ctx.storage.setAlarm(Date.now() + TOMBSTONE_CLEANUP_MS)
  }

  private async loadMeta(): Promise<StoredRoomMeta> {
    const stored = await this.ctx.storage.get<StoredRoomMeta>(META_KEY)
    return (
      stored ?? {
        bothConnectedAt: null,
        aSentCount: 0,
        bSentCount: 0,
        regionRevealed: false,
        closed: false,
        createdAt: Date.now(),
        aOpenerHash: null,
        bOpenerHash: null,
        translatedCount: 0,
        feedbackSent: false,
      }
    )
  }

  private async saveMeta(meta: StoredRoomMeta): Promise<void> {
    await this.ctx.storage.put(META_KEY, meta)
  }

  private send(ws: WebSocket, payload: RoomServerEvent): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // ignore closed socket
    }
  }
}

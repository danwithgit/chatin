import type { RuntimeEnvLike } from '@chatin/core'

export interface CloudflareEnv extends RuntimeEnvLike {
  MATCH_QUEUE: DurableObjectNamespace
  CHAT_ROOM: DurableObjectNamespace
  DB?: D1Database
}

export interface RoomTokenPayload {
  roomId: string
  role: 'a' | 'b'
  sidHash: string
  ipHash: string
  country: string | null
  hideIp: boolean
  shard: number
}

export interface AbuseFeedbackPayload {
  sidHash: string
  ipHash: string
  peerSidHash: string | null
  durationMs: number
  selfSentCount: number
  peerSentCount: number
  openerHash: string | null
  reported: boolean
  reporterIpHash: string | null
}

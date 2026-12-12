import type { RuntimeEnvLike } from '@chatin/core'
import type { WorkersAiBindingLike } from '@chatin/plugin-translate'

export interface CloudflareEnv extends RuntimeEnvLike {
  MATCH_QUEUE: DurableObjectNamespace
  CHAT_ROOM: DurableObjectNamespace
  SECRET_ROOM: DurableObjectNamespace
  DB?: D1Database
  AI?: WorkersAiBindingLike
  MODERATION_PROVIDER?: string
  TRANSLATE_PROVIDER?: string
  DAILY_TRANSLATE_LIMIT?: string
  OPENAI_API_KEY?: string
  OPENAI_TRANSLATE_MODEL?: string
  STRIPE_SECRET_KEY?: string
  STRIPE_WEBHOOK_SECRET?: string
}

export interface RoomTokenPayload {
  roomId: string
  role: 'a' | 'b'
  sidHash: string
  ipHash: string
  country: string | null
  hideIp: boolean
  lang: string
  autoTranslate: boolean
  translatePassId: string | null
  shard: number
}

export interface SecretHostTokenPayload {
  code: string
  sidHash: string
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

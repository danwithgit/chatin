import { z } from 'zod'

/**
 * Shared WebSocket and HTTP protocol schemas between web client,
 * TanStack Start server functions, and Cloudflare Durable Objects.
 */

export const LanguageCodeSchema = z.string().min(2).max(12).default('en')
export const CountryCodeSchema = z.string().length(2).toUpperCase()

export const MatchClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('join_queue'),
    lang: LanguageCodeSchema.optional(),
    excludedCountries: z.array(CountryCodeSchema).max(50).optional(),
    hideIp: z.boolean().optional(),
    autoTranslate: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('leave_queue'),
  }),
  z.object({
    type: z.literal('ping'),
  }),
])

export type MatchClientEvent = z.infer<typeof MatchClientEventSchema>

export const MatchServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('queued'),
    shard: z.number().int().nonnegative(),
    waitingCount: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('matched'),
    roomId: z.string().min(8),
    roomToken: z.string().min(16),
    role: z.enum(['a', 'b']),
  }),
  z.object({
    type: z.literal('cooldown'),
    retryAfterSec: z.number().int().positive(),
    reason: z.string(),
  }),
  z.object({
    type: z.literal('banned'),
    retryAfterSec: z.number().int().positive(),
    reason: z.string(),
  }),
  z.object({
    type: z.literal('pong'),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
])

export type MatchServerEvent = z.infer<typeof MatchServerEventSchema>

export const ReportReasonSchema = z.enum([
  'spam',
  'harassment',
  'explicit',
  'underage',
  'other',
])

export type ReportReason = z.infer<typeof ReportReasonSchema>

export const RoomClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('send_msg'),
    text: z.string().min(1).max(500),
    clientMsgId: z.string().min(1).max(64).optional(),
  }),
  z.object({
    type: z.literal('typing'),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal('leave'),
  }),
  z.object({
    type: z.literal('report'),
    reason: ReportReasonSchema,
  }),
  z.object({
    type: z.literal('ping'),
  }),
])

export type RoomClientEvent = z.infer<typeof RoomClientEventSchema>

export const RoomServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('room_ready'),
    role: z.enum(['a', 'b']),
    peerConnected: z.boolean(),
    revealDelaySec: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('peer_joined'),
    regionVisible: z.boolean(),
    country: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal('region_revealed'),
    country: z.string().nullable(),
  }),
  z.object({
    type: z.literal('msg'),
    id: z.string(),
    sender: z.enum(['self', 'peer']),
    text: z.string(),
    translatedText: z.string().optional(),
    ts: z.number().int(),
    clientMsgId: z.string().optional(),
  }),
  z.object({
    type: z.literal('peer_typing'),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal('peer_left'),
    reason: z.enum(['left', 'disconnected', 'reported']),
  }),
  z.object({
    type: z.literal('reported_ack'),
  }),
  z.object({
    type: z.literal('pong'),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
])

export type RoomServerEvent = z.infer<typeof RoomServerEventSchema>

export interface PublicFeatureFlags {
  enableBilling: boolean
  worldMap: boolean
  keepsake: boolean
  secretRoom: boolean
  strangerWall: boolean
  autoTranslate: boolean
  missedConnections: boolean
}

// ============================================================================
// P1: Secret Rooms (1-on-1 Host + FIFO Guest Queue)
// ============================================================================

export const SecretCodeSchema = z
  .string()
  .regex(/^[a-z0-9]{6,12}$/, 'Invalid secret room code')

export const SecretClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('send_msg'),
    text: z.string().min(1).max(500),
    clientMsgId: z.string().min(1).max(64).optional(),
  }),
  z.object({
    type: z.literal('typing'),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal('next_guest'),
  }),
  z.object({
    type: z.literal('close_room'),
  }),
  z.object({
    type: z.literal('leave'),
  }),
  z.object({
    type: z.literal('ping'),
  }),
])

export type SecretClientEvent = z.infer<typeof SecretClientEventSchema>

export const SecretServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('host_ready'),
    code: z.string(),
    activeGuest: z.boolean(),
    queueLength: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('guest_queued'),
    position: z.number().int().positive(),
    queueLength: z.number().int().positive(),
    hostOnline: z.boolean(),
  }),
  z.object({
    type: z.literal('chat_started'),
    role: z.enum(['host', 'guest']),
    peerCountry: z.string().nullable().optional(),
    queueLength: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('queue_updated'),
    queueLength: z.number().int().nonnegative(),
    position: z.number().int().positive().optional(),
  }),
  z.object({
    type: z.literal('msg'),
    id: z.string(),
    sender: z.enum(['self', 'peer']),
    text: z.string(),
    ts: z.number().int(),
    clientMsgId: z.string().optional(),
  }),
  z.object({
    type: z.literal('peer_typing'),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal('chat_ended'),
    reason: z.enum(['guest_left', 'host_next', 'host_closed', 'host_disconnected']),
    queueLength: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('room_closed'),
    reason: z.string(),
  }),
  z.object({
    type: z.literal('pong'),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
])

export type SecretServerEvent = z.infer<typeof SecretServerEventSchema>

// ============================================================================
// P1: Stranger Wall (3-day ephemeral moderated messages)
// ============================================================================

export const CreateWallPostSchema = z.object({
  nickname: z.string().trim().min(1).max(24),
  content: z.string().trim().min(2).max(240),
})

export type CreateWallPostInput = z.infer<typeof CreateWallPostSchema>

export const StrangerWallPostSchema = z.object({
  id: z.string(),
  initial: z.string(),
  content: z.string(),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
})

export type StrangerWallPost = z.infer<typeof StrangerWallPostSchema>

// ============================================================================
// P2: Anonymous 24h Passes & Missed Connections
// ============================================================================

export const PassFeatureSchema = z.enum([
  'translate',
  'exclude_countries',
  'hide_ip',
])

export type PassFeature = z.infer<typeof PassFeatureSchema>

export const ActivePassSummarySchema = z.object({
  id: z.string(),
  feature: PassFeatureSchema,
  expiresAt: z.number().int(),
  quotaUsed: z.number().int().nonnegative(),
  quotaLimit: z.number().int().positive(),
})

export type ActivePassSummary = z.infer<typeof ActivePassSummarySchema>

export const RecoverPassSchema = z.object({
  recoveryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^PASS-[A-Z0-9]{4}-[A-Z0-9]{4}$/, 'Format must be PASS-XXXX-XXXX'),
})

export const CreateMissedPostSchema = z.object({
  title: z.string().trim().min(3).max(80),
  content: z.string().trim().min(10).max(500),
  countryFrom: z.string().trim().max(4).optional(),
  countryTo: z.string().trim().max(4).optional(),
})

export type CreateMissedPostInput = z.infer<typeof CreateMissedPostSchema>

export const MissedPostPublicSchema = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
  countryFrom: z.string().nullable(),
  countryTo: z.string().nullable(),
  status: z.enum(['open', 'found']),
  boostCount: z.number().int().nonnegative(),
  createdAt: z.number().int(),
})

export type MissedPostPublic = z.infer<typeof MissedPostPublicSchema>

export const CreateMissedReplySchema = z.object({
  content: z.string().trim().min(2).max(400),
})

export const MissedReplySchema = z.object({
  id: z.string(),
  postId: z.string(),
  content: z.string(),
  createdAt: z.number().int(),
})

export type MissedReply = z.infer<typeof MissedReplySchema>

export const AuthorSecretSchema = z.object({
  authorSecret: z.string().trim().min(16).max(128),
})



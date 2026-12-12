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

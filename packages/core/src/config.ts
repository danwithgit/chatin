import type { PublicFeatureFlags } from '@chatin/protocol'

export interface RuntimeEnvLike {
  MATCH_SHARDS?: string
  ENABLE_BILLING?: string
  FEATURE_WORLD_MAP?: string
  FEATURE_KEEPSAKE?: string
  FEATURE_SECRET_ROOM?: string
  FEATURE_STRANGER_WALL?: string
  FEATURE_AUTO_TRANSLATE?: string
  FEATURE_MISSED_CONNECTIONS?: string
  IP_HASH_SALT?: string
  TOKEN_SIGNING_SECRET?: string
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback
  return value.toLowerCase() === 'true' || value === '1'
}

export function getMatchShardCount(env: RuntimeEnvLike): number {
  const parsed = Number.parseInt(env.MATCH_SHARDS ?? '1', 10)
  if (!Number.isFinite(parsed) || parsed < 1) return 1
  return Math.min(parsed, 128)
}

export function getPublicFeatureFlags(env: RuntimeEnvLike): PublicFeatureFlags {
  return {
    enableBilling: parseBool(env.ENABLE_BILLING, false),
    worldMap: parseBool(env.FEATURE_WORLD_MAP, true),
    keepsake: parseBool(env.FEATURE_KEEPSAKE, true),
    secretRoom: parseBool(env.FEATURE_SECRET_ROOM, true),
    strangerWall: parseBool(env.FEATURE_STRANGER_WALL, true),
    autoTranslate: parseBool(env.FEATURE_AUTO_TRANSLATE, false),
    missedConnections: parseBool(env.FEATURE_MISSED_CONNECTIONS, false),
  }
}

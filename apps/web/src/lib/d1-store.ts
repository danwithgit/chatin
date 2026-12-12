import { generateRecoveryCode, sha256Hex } from '@chatin/core'
import type {
  ActivePassSummary,
  MissedPostPublic,
  MissedReply,
  PassFeature,
} from '@chatin/protocol'

const PASS_TTL_MS = 24 * 60 * 60 * 1000
let allTablesEnsured = false

export async function ensureCoreTables(db: D1Database): Promise<void> {
  if (allTablesEnsured) return
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS passes (
      id TEXT PRIMARY KEY,
      feature TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      active_session_nonce TEXT NOT NULL,
      recovery_code_hash TEXT NOT NULL,
      quota_used INTEGER NOT NULL DEFAULT 0,
      quota_limit INTEGER NOT NULL DEFAULT 3000,
      expires_at INTEGER NOT NULL,
      stripe_session_id TEXT,
      user_id TEXT,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS missed_connections (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      country_from TEXT,
      country_to TEXT,
      author_secret_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      boost_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS missed_replies (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES missed_connections(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bans (
      ip_hash TEXT PRIMARY KEY,
      sid_hash TEXT,
      reason TEXT NOT NULL,
      report_count INTEGER NOT NULL DEFAULT 1,
      expires_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS daily_usage (
      day TEXT NOT NULL,
      metric TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, metric)
    )`),
  ])
  allTablesEnsured = true
}

function getUtcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

/**
 * Global site-wide daily circuit breaker for translation/AI API spend.
 */
export async function consumeGlobalDailyQuota(
  db: D1Database | undefined,
  metric: 'translations',
  dailyLimit: number,
  nowMs = Date.now(),
): Promise<boolean> {
  if (dailyLimit <= 0) return false
  if (!db) return true
  await ensureCoreTables(db)
  const day = getUtcDayKey(nowMs)

  await db
    .prepare(
      `INSERT INTO daily_usage (day, metric, count) VALUES (?, ?, 0)
       ON CONFLICT(day, metric) DO NOTHING`,
    )
    .bind(day, metric)
    .run()

  const res = await db
    .prepare(
      `UPDATE daily_usage
       SET count = count + 1
       WHERE day = ? AND metric = ? AND count < ?`,
    )
    .bind(day, metric, dailyLimit)
    .run()

  return (res.meta?.changes ?? 0) > 0
}

export async function getSystemMetricsSummary(
  db: D1Database | undefined,
  dailyTranslateLimit: number,
  nowMs = Date.now(),
): Promise<{
  dbReady: boolean
  activePasses: number
  openMissedPosts: number
  activeBans: number
  todayTranslations: number
  dailyTranslateLimit: number
  translateCircuitOpen: boolean
}> {
  if (!db) {
    return {
      dbReady: false,
      activePasses: 0,
      openMissedPosts: 0,
      activeBans: 0,
      todayTranslations: 0,
      dailyTranslateLimit,
      translateCircuitOpen: false,
    }
  }

  await ensureCoreTables(db)
  const day = getUtcDayKey(nowMs)

  const [passesRow, missedRow, bansRow, usageRow] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS c FROM passes WHERE status = 'active' AND expires_at > ?`)
      .bind(nowMs)
      .first<{ c: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS c FROM missed_connections WHERE status = 'open'`)
      .first<{ c: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS c FROM bans WHERE expires_at > ?`)
      .bind(nowMs)
      .first<{ c: number }>(),
    db
      .prepare(`SELECT count AS c FROM daily_usage WHERE day = ? AND metric = 'translations'`)
      .bind(day)
      .first<{ c: number }>(),
  ])

  const todayTranslations = Number(usageRow?.c ?? 0)
  return {
    dbReady: true,
    activePasses: Number(passesRow?.c ?? 0),
    openMissedPosts: Number(missedRow?.c ?? 0),
    activeBans: Number(bansRow?.c ?? 0),
    todayTranslations,
    dailyTranslateLimit,
    translateCircuitOpen: todayTranslations >= dailyTranslateLimit,
  }
}

// ============================================================================
// Global Cross-Shard Bans
// ============================================================================

export async function getActiveIpBan(
  db: D1Database | undefined,
  ipHash: string,
  nowMs = Date.now(),
): Promise<{ expiresAt: number; reason: string; reportCount: number } | null> {
  if (!db) return null
  await ensureCoreTables(db)
  const row = await db
    .prepare(
      `SELECT expires_at, reason, report_count FROM bans WHERE ip_hash = ? AND expires_at > ?`,
    )
    .bind(ipHash, nowMs)
    .first<{ expires_at: number; reason: string; report_count: number }>()
  if (!row) return null
  return {
    expiresAt: Number(row.expires_at),
    reason: row.reason,
    reportCount: Number(row.report_count),
  }
}

export async function upsertIpBan(
  db: D1Database | undefined,
  params: {
    ipHash: string
    sidHash: string | null
    reason: string
    durationSec: number
    nowMs?: number
  },
): Promise<void> {
  if (!db) return
  const nowMs = params.nowMs ?? Date.now()
  const expiresAt = nowMs + params.durationSec * 1000
  await ensureCoreTables(db)
  await db
    .prepare(
      `INSERT INTO bans (ip_hash, sid_hash, reason, report_count, expires_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(ip_hash) DO UPDATE SET
         sid_hash = excluded.sid_hash,
         reason = excluded.reason,
         report_count = bans.report_count + 1,
         expires_at = MAX(bans.expires_at, excluded.expires_at),
         updated_at = excluded.updated_at`,
    )
    .bind(params.ipHash, params.sidHash, params.reason, expiresAt, nowMs)
    .run()
}

// ============================================================================
// Anonymous 24h Passes + Recovery Code + Single-Device Nonce Rotation
// ============================================================================

export interface PassCookieEntry {
  id: string
  feature: PassFeature
  nonce: string
}

export async function createPassRecord(
  db: D1Database | undefined,
  params: {
    feature: PassFeature
    stripeSessionId?: string | null
    quotaLimit?: number
    nowMs?: number
  },
): Promise<{
  pass: ActivePassSummary
  nonce: string
  recoveryCode: string
}> {
  const nowMs = params.nowMs ?? Date.now()
  const quotaLimit = params.quotaLimit ?? (params.feature === 'translate' ? 3000 : 100_000)

  if (db) {
    await ensureCoreTables(db)
    // Idempotency guard for Stripe webhooks / return URL reloads
    if (params.stripeSessionId) {
      const existing = await db
        .prepare(
          `SELECT id, feature, active_session_nonce, quota_used, quota_limit, expires_at
           FROM passes WHERE stripe_session_id = ?`,
        )
        .bind(params.stripeSessionId)
        .first<{
          id: string
          feature: PassFeature
          active_session_nonce: string
          quota_used: number
          quota_limit: number
          expires_at: number
        }>()
      if (existing) {
        return {
          pass: {
            id: existing.id,
            feature: existing.feature,
            expiresAt: Number(existing.expires_at),
            quotaUsed: Number(existing.quota_used),
            quotaLimit: Number(existing.quota_limit),
          },
          nonce: existing.active_session_nonce,
          recoveryCode: '',
        }
      }
    }
  }

  const id = crypto.randomUUID()
  const nonce = crypto.randomUUID()
  const recoveryCode = generateRecoveryCode()
  const recoveryCodeHash = await sha256Hex(recoveryCode)
  const expiresAt = nowMs + PASS_TTL_MS

  if (db) {
    await db
      .prepare(
        `INSERT INTO passes (
          id, feature, status, active_session_nonce, recovery_code_hash,
          quota_used, quota_limit, expires_at, stripe_session_id, created_at
        ) VALUES (?, ?, 'active', ?, ?, 0, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        params.feature,
        nonce,
        recoveryCodeHash,
        quotaLimit,
        expiresAt,
        params.stripeSessionId ?? null,
        nowMs,
      )
      .run()
  }

  return {
    pass: {
      id,
      feature: params.feature,
      expiresAt,
      quotaUsed: 0,
      quotaLimit,
    },
    nonce,
    recoveryCode,
  }
}

export async function verifyPassEntries(
  db: D1Database | undefined,
  entries: PassCookieEntry[],
  nowMs = Date.now(),
): Promise<ActivePassSummary[]> {
  if (entries.length === 0) return []
  if (!db) return []

  await ensureCoreTables(db)
  const active: ActivePassSummary[] = []

  for (const entry of entries) {
    const row = await db
      .prepare(
        `SELECT id, feature, active_session_nonce, quota_used, quota_limit, expires_at
         FROM passes
         WHERE id = ? AND status = 'active' AND expires_at > ?`,
      )
      .bind(entry.id, nowMs)
      .first<{
        id: string
        feature: PassFeature
        active_session_nonce: string
        quota_used: number
        quota_limit: number
        expires_at: number
      }>()

    if (!row) continue
    // Enforce single-device binding: if recovered on another browser, old nonce is invalidated
    if (row.active_session_nonce !== entry.nonce) continue

    active.push({
      id: row.id,
      feature: row.feature,
      expiresAt: Number(row.expires_at),
      quotaUsed: Number(row.quota_used),
      quotaLimit: Number(row.quota_limit),
    })
  }

  return active
}

export async function redeemPassRecoveryCode(
  db: D1Database | undefined,
  recoveryCode: string,
  nowMs = Date.now(),
): Promise<{ pass: ActivePassSummary; nonce: string } | null> {
  if (!db) return null
  await ensureCoreTables(db)

  const hash = await sha256Hex(recoveryCode.trim().toUpperCase())
  const row = await db
    .prepare(
      `SELECT id, feature, quota_used, quota_limit, expires_at
       FROM passes
       WHERE recovery_code_hash = ? AND status = 'active' AND expires_at > ?`,
    )
    .bind(hash, nowMs)
    .first<{
      id: string
      feature: PassFeature
      quota_used: number
      quota_limit: number
      expires_at: number
    }>()

  if (!row) return null

  // Rotate nonce so previous device/browser session can no longer share this pass
  const nextNonce = crypto.randomUUID()
  await db
    .prepare(`UPDATE passes SET active_session_nonce = ? WHERE id = ?`)
    .bind(nextNonce, row.id)
    .run()

  return {
    pass: {
      id: row.id,
      feature: row.feature,
      expiresAt: Number(row.expires_at),
      quotaUsed: Number(row.quota_used),
      quotaLimit: Number(row.quota_limit),
    },
    nonce: nextNonce,
  }
}

export async function consumeTranslatePassQuota(
  db: D1Database | undefined,
  passId: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!db) return true
  await ensureCoreTables(db)
  const res = await db
    .prepare(
      `UPDATE passes
       SET quota_used = quota_used + 1
       WHERE id = ? AND feature = 'translate' AND status = 'active'
         AND expires_at > ? AND quota_used < quota_limit`,
    )
    .bind(passId, nowMs)
    .run()
  return (res.meta?.changes ?? 0) > 0
}

// ============================================================================
// Missed Connections Board ($5 / Free self-hosted + Private-Key Replies)
// ============================================================================

export async function createMissedPost(
  db: D1Database | undefined,
  params: {
    title: string
    content: string
    countryFrom?: string | null
    countryTo?: string | null
    authorSecretHash: string
    nowMs?: number
  },
): Promise<MissedPostPublic> {
  const nowMs = params.nowMs ?? Date.now()
  const post: MissedPostPublic = {
    id: crypto.randomUUID(),
    title: params.title,
    content: params.content,
    countryFrom: params.countryFrom || null,
    countryTo: params.countryTo || null,
    status: 'open',
    boostCount: 0,
    createdAt: nowMs,
  }

  if (db) {
    await ensureCoreTables(db)
    await db
      .prepare(
        `INSERT INTO missed_connections (
          id, title, content, country_from, country_to,
          author_secret_hash, status, boost_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', 0, ?)`,
      )
      .bind(
        post.id,
        post.title,
        post.content,
        post.countryFrom,
        post.countryTo,
        params.authorSecretHash,
        post.createdAt,
      )
      .run()
  }

  return post
}

export async function listMissedPosts(
  db: D1Database | undefined,
  limit = 40,
): Promise<MissedPostPublic[]> {
  if (!db) return []
  await ensureCoreTables(db)
  const { results } = await db
    .prepare(
      `SELECT id, title, content, country_from, country_to, status, boost_count, created_at
       FROM missed_connections
       WHERE status IN ('open', 'found')
       ORDER BY boost_count DESC, created_at DESC
       LIMIT ?`,
    )
    .bind(limit)
    .all<{
      id: string
      title: string
      content: string
      country_from: string | null
      country_to: string | null
      status: 'open' | 'found'
      boost_count: number
      created_at: number
    }>()

  return (results ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    content: r.content,
    countryFrom: r.country_from,
    countryTo: r.country_to,
    status: r.status,
    boostCount: Number(r.boost_count),
    createdAt: Number(r.created_at),
  }))
}

export async function addMissedReply(
  db: D1Database | undefined,
  params: { postId: string; content: string; nowMs?: number },
): Promise<{ ok: boolean; reply?: MissedReply; error?: string; status?: number }> {
  if (!db) return { ok: false, error: 'Database unavailable', status: 503 }
  await ensureCoreTables(db)

  const post = await db
    .prepare(`SELECT status FROM missed_connections WHERE id = ?`)
    .bind(params.postId)
    .first<{ status: string }>()

  if (!post) return { ok: false, error: 'Notice not found.', status: 404 }
  if (post.status !== 'open') {
    return { ok: false, error: 'This notice is already marked as Found.', status: 410 }
  }

  const reply: MissedReply = {
    id: crypto.randomUUID(),
    postId: params.postId,
    content: params.content,
    createdAt: params.nowMs ?? Date.now(),
  }

  await db
    .prepare(
      `INSERT INTO missed_replies (id, post_id, content, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(reply.id, reply.postId, reply.content, reply.createdAt)
    .run()

  return { ok: true, reply }
}

export async function listMissedRepliesForAuthor(
  db: D1Database | undefined,
  params: { postId: string; authorSecret: string },
): Promise<{ ok: boolean; replies?: MissedReply[]; error?: string; status?: number }> {
  if (!db) return { ok: false, error: 'Database unavailable', status: 503 }
  await ensureCoreTables(db)

  const post = await db
    .prepare(`SELECT author_secret_hash FROM missed_connections WHERE id = ?`)
    .bind(params.postId)
    .first<{ author_secret_hash: string }>()

  if (!post) return { ok: false, error: 'Notice not found.', status: 404 }

  const candidateHash = await sha256Hex(params.authorSecret.trim())
  if (candidateHash !== post.author_secret_hash) {
    return { ok: false, error: 'Invalid author private key.', status: 403 }
  }

  const { results } = await db
    .prepare(
      `SELECT id, post_id, content, created_at
       FROM missed_replies
       WHERE post_id = ?
       ORDER BY created_at DESC`,
    )
    .bind(params.postId)
    .all<{ id: string; post_id: string; content: string; created_at: number }>()

  return {
    ok: true,
    replies: (results ?? []).map((r) => ({
      id: r.id,
      postId: r.post_id,
      content: r.content,
      createdAt: Number(r.created_at),
    })),
  }
}

export async function markMissedPostFound(
  db: D1Database | undefined,
  params: { postId: string; authorSecret: string },
): Promise<{ ok: boolean; error?: string; status?: number }> {
  if (!db) return { ok: false, error: 'Database unavailable', status: 503 }
  await ensureCoreTables(db)

  const post = await db
    .prepare(`SELECT author_secret_hash, status FROM missed_connections WHERE id = ?`)
    .bind(params.postId)
    .first<{ author_secret_hash: string; status: string }>()

  if (!post) return { ok: false, error: 'Notice not found.', status: 404 }

  const candidateHash = await sha256Hex(params.authorSecret.trim())
  if (candidateHash !== post.author_secret_hash) {
    return { ok: false, error: 'Invalid author private key.', status: 403 }
  }

  await db
    .prepare(`UPDATE missed_connections SET status = 'found' WHERE id = ?`)
    .bind(params.postId)
    .run()

  return { ok: true }
}

import type { StrangerWallPost } from '@chatin/protocol'

const WALL_TTL_MS = 3 * 24 * 60 * 60 * 1000
const POST_COOLDOWN_MS = 30_000

let schemaEnsured = false
const memoryFallbackPosts: StrangerWallPost[] = []
const lastPostByIp = new Map<string, number>()

async function ensureWallTable(db: D1Database): Promise<void> {
  if (schemaEnsured) return
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS stranger_wall (
        id TEXT PRIMARY KEY,
        initial TEXT NOT NULL,
        content TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    )
    .run()
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_stranger_wall_expires_at ON stranger_wall (expires_at)`,
    )
    .run()
  schemaEnsured = true
}

export function checkWallPostCooldown(ipHash: string, nowMs = Date.now()): number {
  const last = lastPostByIp.get(ipHash)
  if (!last) return 0
  const remaining = POST_COOLDOWN_MS - (nowMs - last)
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0
}

export async function listActiveWallPosts(
  db: D1Database | undefined,
  limit = 50,
  nowMs = Date.now(),
): Promise<StrangerWallPost[]> {
  if (!db) {
    return memoryFallbackPosts
      .filter((p) => p.expiresAt > nowMs)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
  }

  await ensureWallTable(db)
  const { results } = await db
    .prepare(
      `SELECT id, initial, content, created_at, expires_at
       FROM stranger_wall
       WHERE expires_at > ?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(nowMs, limit)
    .all<{
      id: string
      initial: string
      content: string
      created_at: number
      expires_at: number
    }>()

  return (results ?? []).map((r) => ({
    id: r.id,
    initial: r.initial,
    content: r.content,
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
  }))
}

export async function insertWallPost(
  db: D1Database | undefined,
  params: { initial: string; content: string; ipHash: string; nowMs?: number },
): Promise<StrangerWallPost> {
  const nowMs = params.nowMs ?? Date.now()
  const post: StrangerWallPost = {
    id: crypto.randomUUID(),
    initial: params.initial,
    content: params.content,
    createdAt: nowMs,
    expiresAt: nowMs + WALL_TTL_MS,
  }

  lastPostByIp.set(params.ipHash, nowMs)

  if (!db) {
    memoryFallbackPosts.unshift(post)
    if (memoryFallbackPosts.length > 200) {
      memoryFallbackPosts.length = 200
    }
    return post
  }

  await ensureWallTable(db)
  await db
    .prepare(
      `INSERT INTO stranger_wall (id, initial, content, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(post.id, post.initial, post.content, post.expiresAt, post.createdAt)
    .run()

  // Opportunistic cleanup of expired 3-day entries
  await db
    .prepare(`DELETE FROM stranger_wall WHERE expires_at <= ?`)
    .bind(nowMs)
    .run()

  return post
}

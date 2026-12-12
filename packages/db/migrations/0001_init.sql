-- ChatIn initial D1/SQLite schema (matches packages/db/src/schema.ts)
-- Ordinary 1-on-1 chat messages are NEVER stored in the database.

CREATE TABLE IF NOT EXISTS passes (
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
);

CREATE TABLE IF NOT EXISTS missed_connections (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  country_from TEXT,
  country_to TEXT,
  author_secret_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  boost_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS missed_replies (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES missed_connections(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stranger_wall (
  id TEXT PRIMARY KEY,
  initial TEXT NOT NULL,
  content TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stranger_wall_expires_at ON stranger_wall (expires_at);

CREATE TABLE IF NOT EXISTS bans (
  ip_hash TEXT PRIMARY KEY,
  sid_hash TEXT,
  reason TEXT NOT NULL,
  report_count INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_usage (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);

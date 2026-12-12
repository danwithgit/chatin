import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * Minimal 5-table schema shared across Cloudflare D1 and local SQLite.
 * Note: Ordinary 1-on-1 chat messages are NEVER stored in the database.
 */

export const passes = sqliteTable('passes', {
  id: text('id').primaryKey(),
  feature: text('feature', {
    enum: ['translate', 'exclude_countries', 'hide_ip'],
  }).notNull(),
  status: text('status', { enum: ['active', 'revoked', 'expired'] })
    .notNull()
    .default('active'),
  activeSessionNonce: text('active_session_nonce').notNull(),
  recoveryCodeHash: text('recovery_code_hash').notNull(),
  quotaUsed: integer('quota_used').notNull().default(0),
  quotaLimit: integer('quota_limit').notNull().default(3000),
  expiresAt: integer('expires_at').notNull(),
  stripeSessionId: text('stripe_session_id'),
  userId: text('user_id'),
  createdAt: integer('created_at').notNull(),
})

export const missedConnections = sqliteTable('missed_connections', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  content: text('content').notNull(),
  countryFrom: text('country_from'),
  countryTo: text('country_to'),
  authorSecretHash: text('author_secret_hash').notNull(),
  status: text('status', { enum: ['open', 'found', 'removed'] })
    .notNull()
    .default('open'),
  boostCount: integer('boost_count').notNull().default(0),
  createdAt: integer('created_at').notNull(),
})

export const missedReplies = sqliteTable('missed_replies', {
  id: text('id').primaryKey(),
  postId: text('post_id')
    .notNull()
    .references(() => missedConnections.id, { onDelete: 'cascade' }),
  content: text('content').notNull(),
  createdAt: integer('created_at').notNull(),
})

export const strangerWall = sqliteTable('stranger_wall', {
  id: text('id').primaryKey(),
  initial: text('initial').notNull(),
  content: text('content').notNull(),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
})

export const bans = sqliteTable('bans', {
  ipHash: text('ip_hash').primaryKey(),
  sidHash: text('sid_hash'),
  reason: text('reason').notNull(),
  reportCount: integer('report_count').notNull().default(1),
  expiresAt: integer('expires_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

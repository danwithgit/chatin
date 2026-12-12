# Contributing to ChatIn

Thank you for your interest in contributing to **ChatIn**!

## Repository Layout

- `packages/protocol`: Shared Zod WebSocket & HTTP event schemas.
- `packages/core`: 100% pure TypeScript business logic (matchmaking, room reveal, anti-abuse, Web Crypto tokens, secret-room FIFO queue). Zero Cloudflare imports; unit-tested with Vitest.
- `packages/db`: Drizzle ORM schema and SQL migrations (`0001_init.sql`).
- `packages/plugins/*`: Pluggable modules (`moderation`, `translate`, `billing-stripe`) controlled by environment Feature Flags.
- `apps/web`: TanStack Start + Cloudflare Workers / Durable Objects full-stack application.

## Unbreakable Architectural Invariants

Before submitting a PR, please ensure all five invariants remain intact:

1. **Zero chat transcript persistence**: Ordinary 1-on-1 chat messages (including Secret Rooms) must remain in memory only and never be written to D1 or logs.
2. **Control plane / data plane separation**: `MatchQueueDO` performs matchmaking only and never relays chat messages; `ChatRoomDO` handles exactly 2 WebSockets per instance.
3. **Hibernation safety**: Any Durable Object using WebSocket Hibernation must rehydrate state from `ws.deserializeAttachment()` or `ctx.storage` inside its constructor.
4. **No secrets in Git**: Never hardcode `TOKEN_SIGNING_SECRET`, `IP_HASH_SALT`, `STRIPE_SECRET_KEY`, or `OPENAI_API_KEY` in tracked files (`wrangler.jsonc`). Use `.dev.vars` locally and `wrangler secret put` in production.
5. **Pure core logic**: New matching, rate-limit, or protocol rules belong in `packages/core` with Vitest unit tests.

## Local Development Workflow

```bash
npm install
cp .env.example apps/web/.dev.vars

npm run typecheck
npm test
npm run build
npm run test:e2e
```

## Adding a New Plugin

1. Create a workspace package under `packages/plugins/<name>`.
2. Keep it framework-agnostic using standard Web APIs (`fetch`, `crypto.subtle`) so it works on Cloudflare Workers, Node.js, and Bun.
3. Add a Feature Flag in `packages/core/src/config.ts`, `.env.example`, and `apps/web/wrangler.jsonc`.
4. Add unit tests (`*.test.ts`) and ensure `npm test` passes.

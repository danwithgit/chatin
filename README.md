# ChatIn

Open-source, scalable, anonymous 1-on-1 text chat built with **TanStack Start + Cloudflare Workers / Durable Objects + Drizzle ORM**.

## Architecture Highlights

- **No single-DO bottleneck**: Control plane (`MatchQueueDO`, dynamically sharded via `MATCH_SHARDS`) is completely separated from data plane (`ChatRoomDO`, 1 room = 1 Durable Object with WebSocket Hibernation).
- **Zero-account, privacy-first**: Ordinary chat messages are relayed in memory only and never stored in a database. Uses signed `HttpOnly` cookies for sessions/passes, `localStorage` only for preferences/maps, and salted IP hashes for anti-abuse.
- **Modular & Open-Core ready**: Core matching, delayed region reveal (15s / mutual message), anti-harassment cooldowns, and Web Crypto tokens live in zero-dependency `packages/core`.

## Documentation

- Product Requirements: [`docs/PRD.md`](./docs/PRD.md)
- Technical Architecture & Scaling Plan: [`docs/TECH_DESIGN.md`](./docs/TECH_DESIGN.md)
- Development Iteration Log & Handoff Guide: [`docs/ITERATION_LOG.md`](./docs/ITERATION_LOG.md)

## Quick Start

```bash
npm install
cp .env.example apps/web/.dev.vars
npm test
npm run dev
```

Open two browser windows (or one normal + one incognito window) at `http://localhost:3000` to test live 1-on-1 matching.

## Scaling & Deployment

```bash
# Deploy to Cloudflare Workers + Durable Objects
npm run deploy
```

Adjust `MATCH_SHARDS` in `apps/web/wrangler.jsonc` (start at `1` during cold start; scale to `8`/`16`/`32` during viral traffic spikes). Set production secrets with `wrangler secret put IP_HASH_SALT` and `wrangler secret put TOKEN_SIGNING_SECRET`.

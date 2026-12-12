# ChatIn

Open-source, horizontally scalable, zero-account **1-on-1 anonymous text chat** built with **TanStack Start + Cloudflare Workers / Durable Objects + D1 (Drizzle ORM)**.

Designed to survive sudden viral spikes without single-DO bottlenecks, stay simple and modular to maintain, and deploy in minutes with every extension toggleable via Feature Flags.

---

## Features

| Feature | Route / Scope | Flag | Notes |
| :--- | :--- | :--- | :--- |
| **1v1 Anonymous Random Chat** | `/` | Core | Zero account, text-only, 15s / mutual-message delayed region reveal, zero-width link blocker, burst rate limits, anti-harassment cooldowns & D1 bans. |
| **Icebreaker Prompts** | `/` (in-room) | Core | One-click bilingual random conversation starters. |
| **World Map** | `/map` | `FEATURE_WORLD_MAP` | Local `localStorage` 177-country vector map + glowing markers, Light/Dark PNG card with scannable QR code, JSON backup import/export. |
| **Boarding-Pass Keepsake** | `/` (post-chat) | `FEATURE_KEEPSAKE` | Browser-only Canvas boarding-pass PNG with route, duration, messages, and optional quote. |
| **1-on-1 Secret Rooms** | `/secret`, `/r/$code` | `FEATURE_SECRET_ROOM` | Isolated `SecretRoomDO` per link with FIFO guest queue, live queue position, `Next Guest`, and `Close Room`. |
| **Stranger Wall** | `/wall` | `FEATURE_STRANGER_WALL` | 3-day auto-expiring notes with masked initials and pluggable moderation (`local` / `openai`). |
| **24h Anonymous Passes** | `/` Settings | `ENABLE_BILLING` | Independent `chatin_pass` `HttpOnly` cookie + `PASS-XXXX-XXXX` recovery code (rotates nonce for single-device WebView safety). Free in self-host mode (`ENABLE_BILLING=false`); $2 Stripe Checkout when enabled. |
| **Pre-Delivery Auto-Translate** | `/` Settings | `FEATURE_AUTO_TRANSLATE` | Translates before delivery to peer (`workers-ai` / `openai` / `mock`), protected by per-room cap (500) + global D1 daily circuit breaker (`DAILY_TRANSLATE_LIMIT`). |
| **Exclude Countries & Hide IP** | `/` Settings | `ENABLE_BILLING` | Server-enforced mutual country filter and IP region hiding. |
| **Missed Connections** | `/missed-connections` | `FEATURE_MISSED_CONNECTIONS` | Free private replies readable only with the author's private key (`SHA256` stored in D1), `Confirm Found`, and 1080×1350 Help-Find Poster PNG. |
| **System Status & Metrics** | `/status`, `/api/health` | Core | Zero-PII health summary, shard count, D1 state, and daily translation circuit breaker status. |

---

## Architecture (Why It Doesn't Melt Down Under Viral Traffic)

```mermaid
flowchart LR
  Client["Browser (TanStack Start SSR + React)"] --> Worker["Cloudflare Worker (src/server.ts)"]
  Worker -->|"Control Plane (/ws/match)"| MQ["Sharded MatchQueueDO (#0..#N)"]
  MQ -->|"Signed 60s roomToken"| Client
  Client -->|"Data Plane (/ws/room/:id)"| CR["Per-Room ChatRoomDO (2 WS + Hibernation)"]
  Client -->|"Secret Queue (/ws/secret/:code)"| SR["Isolated SecretRoomDO"]
  Worker -->|"Low-frequency tables only"| D1["Cloudflare D1 (bans/passes/wall/missed)"]
```

- **Control plane != Data plane**: `MatchQueueDO` only matches and signs a 60s HMAC `roomToken`. Each active chat lives in its own `ChatRoomDO` (2 WebSockets max) with WebSocket Hibernation enabled.
- **Zero-code horizontal scaling**: Start at `MATCH_SHARDS="1"` during cold start; bump to `"8"` / `"16"` / `"32"` in `apps/web/wrangler.jsonc` when traffic spikes.
- **Zero chat log storage**: Ordinary chat text never hits D1 or logs.

---

## Quick Start (Local Development)

```bash
git clone git@github.com:danwithgit/chatin.git
cd chatin
npm install
cp .env.example apps/web/.dev.vars

npm run typecheck
npm test
npm run dev
```

Open one normal window and one incognito window at `http://localhost:3000` to test live 1-on-1 matching.

Run the full automated live `workerd` end-to-end verification suite:

```bash
npm run test:e2e
```

---

## Production Deployment (Cloudflare Workers + D1)

```bash
cd apps/web

# 1. Create production D1 database and paste its database_id into apps/web/wrangler.jsonc
npx wrangler d1 create chatin-db
npx wrangler d1 execute chatin-db --remote --file=../../packages/db/migrations/0001_init.sql

# 2. Configure mandatory secrets (never commit secrets to wrangler.jsonc)
npx wrangler secret put IP_HASH_SALT
npx wrangler secret put TOKEN_SIGNING_SECRET

# Optional: enable OpenAI translation/moderation or Stripe billing
# npx wrangler secret put OPENAI_API_KEY
# npx wrangler secret put STRIPE_SECRET_KEY
# npx wrangler secret put STRIPE_WEBHOOK_SECRET

# 3. Deploy
cd ../..
npm run deploy
```

---

## Documentation

- Product Requirements: [`docs/PRD.md`](./docs/PRD.md)
- Technical Architecture & Scaling Plan: [`docs/TECH_DESIGN.md`](./docs/TECH_DESIGN.md)
- Development Setup & QA Testing Guide: [`docs/DEV_AND_TESTING.md`](./docs/DEV_AND_TESTING.md)
- Development Iteration Log & Handoff Guide: [`docs/ITERATION_LOG.md`](./docs/ITERATION_LOG.md)
- Contributing Guide: [`CONTRIBUTING.md`](./CONTRIBUTING.md)
- Security Policy: [`SECURITY.md`](./SECURITY.md)

## License

[AGPL-3.0](./LICENSE)

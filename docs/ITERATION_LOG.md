# ChatIn 开发迭代记录与跨机器续接指南（Iteration Log）

> 本文件用于记录每个阶段的架构决策、已完成项、验证结果与下一步开发清单。无论换哪台机器或让新的 AI 助手接手，先阅读本文件 + `docs/DEV_AND_TESTING.md` + `docs/PRD.md` + `docs/TECH_DESIGN.md` 即可无缝继续迭代与测试。

---

## 1. 新机器快速续接（5 分钟恢复开发环境）

### 环境要求
- Node.js `>= 22`（当前开发验证环境：`Node v26.3.0` / `npm 11.16.0`）
- Cloudflare 账号（仅线上部署时需要，本地开发完全离线运行在 Miniflare / `workerd`）

### 启动步骤
```bash
git clone git@github.com:danwithgit/chatin.git
cd chatin
npm install

# 创建本地开发密钥文件（已被 .gitignore 忽略，切勿提交到仓库）
cp .env.example apps/web/.dev.vars

# 校验类型、单测与生产构建
npm run typecheck
npm test
npm run build

# 启动本地开发服务（TanStack Start SSR + Cloudflare Durable Objects 热更新）
npm run dev
```

### 双端本地联调方法
1. 打开一个普通浏览器窗口 + 一个无痕窗口，访问 `http://localhost:3000`（保证两张独立的匿名签名 Cookie `chatin_sid`）。
2. 两边勾选 18+ 协议并点击「开始匹配聊天」即可实测实时匹配、互发消息、零宽字符外链拦截、15 秒 / 双向首句地区揭晓、Next 切人、举报关闭房间。

### 部署到 Cloudflare Workers
```bash
# 首次部署先创建 D1 数据库并把返回的 database_id 填入 apps/web/wrangler.jsonc
cd apps/web
npx wrangler d1 create chatin-db
npx wrangler d1 execute chatin-db --remote --file=../../packages/db/migrations/0001_init.sql

# 设置线上加密密钥（绝不要写进 wrangler.jsonc）
npx wrangler secret put IP_HASH_SALT
npx wrangler secret put TOKEN_SIGNING_SECRET

# 生产构建并部署
cd ../..
npm run deploy
```

> **突发流量扩容**：冷启动阶段保持 `apps/web/wrangler.jsonc` 中的 `MATCH_SHARDS="1"`；自然流量起量或社媒爆火时调为 `"8"` / `"16"` / `"32"` 并重新部署即可水平扩展匹配控制面，无需改动业务代码。

---

## 2. 迭代记录

### Iteration 0 — 架构定型、P0 MVP 与深度安全/运行时审计（2026-12-12）

**状态**：✅ 已完成并通过类型检查、单元测试、生产构建与真机 `workerd` E2E 联调

#### 核心架构决策
1. **技术栈定型（方案 B）**：`TanStack Start`（React 19 + TanStack Router + Vite 8 + Tailwind CSS v4）+ `Cloudflare Workers / Durable Objects` + `Drizzle ORM (SQLite/D1)` + `Zod`，采用原生 `npm workspaces` Monorepo。
2. **抗突发流量分层**：
   - 控制面：`MatchQueueDO`（按 `MATCH_SHARDS` 水平分片，只做毫秒级撮合与短期 HMAC `roomToken` 签发，不转发聊天消息）。
   - 数据面：`ChatRoomDO`（1 房间 = 1 DO，仅承载 2 条 WebSocket 连接，开启 Hibernation API，聊天记录纯内存透传零落盘）。
3. **零账号认证与存储边界**：
   - `chatin_sid`（`HttpOnly` 签名 Cookie，24h）：同浏览器匿名连续会话。
   - `chatin_pass`（独立 `HttpOnly` 签名 Cookie，24h，P2 接入）+ 短恢复码：付费权益鉴权与 WebView 跳转找回。
   - `localStorage`：仅存非敏感偏好与世界地图数据。
   - 服务端 `HMAC-SHA256` 加盐 IP Hash：风控、频控与临时封禁。

#### 已交付目录与文件
- **文档**：`docs/PRD.md`、`docs/TECH_DESIGN.md`、`docs/ITERATION_LOG.md`
- **共享协议**：`packages/protocol/src/index.ts`（前后端共享 WS/HTTP Zod Schema）
- **数据库 Schema**：`packages/db/src/schema.ts`（5 张极简核心表：`passes`、`missed_connections`、`missed_replies`、`stranger_wall`、`bans`）
- **纯业务核心（零平台依赖）**：`packages/core/src/`
  - `matcher.ts`：分片选择、双向国家排除、防近期重配
  - `room-engine.ts`：15 秒/双向首句延迟揭晓地区、零宽字符清洗与外链拦截、滑窗消息频控
  - `anti-abuse.ts`：渐进式秒切冷却（离开未回复骚扰消息 0 惩罚）、跨房重复开场白 25 秒冷却、自动封禁升级计算（2h → 24h）
  - `crypto.ts`：Web Crypto HMAC Token 签发/验证、Cookie 工具、IP/SID Hash、生产密钥强校验、恢复码生成
- **全栈应用**：`apps/web/`
  - `wrangler.jsonc` & `vite.config.ts`（锁定稳定 GA 版 `@cloudflare/vite-plugin@^1.72.2`）
  - `src/server.ts`：自定义 Worker 入口（`/api/session`、`/ws/match`、`/ws/room/:id` 直通 DO + CSWSH Origin 校验 + `ENABLE_BILLING` 闸门）
  - `src/durable-objects/match-queue.ts`：支持 Hibernation 队列重水合、防断连重配、内部 `/internal/abuse` 反馈接收
  - `src/durable-objects/chat-room.ts`：支持等待超时（15s Alarm）、同角色重连保护、已关闭房间 `410` 墓碑（70s 自动清理）、单房间突发频控（5s/8条）、退房/举报回传反骚扰状态
  - `src/features/chat/` & `src/routes/`：中英双语 P0 聊天室界面 + `/rules`、`/privacy` SSR 页面

#### 本轮自查与修复记录
- 将 `@cloudflare/vite-plugin` 从 prerelease `2.0.3` 回退到稳定版 `1.72.2`，修复 `vite dev` 的 `Missing field moduleType` 崩溃并恢复标准 `wrangler.jsonc` / `wrangler deploy`。
- 修复 `vite.config.ts` 缺失 `~` 路径别名导致的 SSR 500。
- 修复 `MatchQueueDO` 休眠唤醒后等待队列丢失问题。
- 移除配置中的明文密钥默认值，新增 WS `Origin` CSWSH 校验与付费过滤器服务端闸门。
- 补齐 `ChatRoomDO` 提前发消息拦截（`PEER_NOT_READY`）、同角色替换保护、已关房间 `410` 拒绝、滑窗频控与反骚扰闭环接线。
- 修复前端 `typing` 无节流、举报同步断连竞态与硬编码英文提示。

#### 验证结果
- `npm run typecheck`：通过（0 errors）
- `npm test`：10 / 10 单元测试通过
- `npm run build` & `wrangler deploy --dry-run`：通过
- 本地 `vite dev`（`workerd`）端到端实测：`/api/session`、`/ /rules /privacy` SSR 200、CSWSH 403、双端匹配、抢发拦截、互发与地区揭晓、零宽外链拦截、退房与 `410` 防重入全部通过。

---

### Iteration 1 — P1 社媒传播钩子与冷启动模块（2026-12-12）

**状态**：✅ 已完成并通过类型检查、13 项单元测试、生产构建、Wrangler 校验与全量真机 `workerd` E2E 实测

#### 已交付模块与文件
- **F-09 World Map（世界地图 `/map`）**：
  - `apps/web/src/features/world-map/`（`countries.ts`、`storage.ts`、`projection.ts`、`exportMapPng.ts`、`WorldMapView.tsx`）+ `apps/web/src/routes/map.tsx`
  - 使用 Natural Earth 110m 矢量地理数据（177 国 + 新加坡/香港/澳门等小地区发光点），聊天触发 `region_revealed` 或私密房 `chat_started` 时自动点亮并存于本地 `localStorage`。
  - 纯浏览器 Canvas 导出 1600×980 Light/Dark 战绩 PNG 卡片（内置 `qrcode` 真实可扫二维码）；支持 JSON 本地备份导出与合并导入。
- **F-10 Keepsake Ticket（登机牌纪念票）**：
  - `apps/web/src/features/keepsake/`（`renderKeepsakePng.ts`、`KeepsakePanel.tsx`）并集成至 `ChatStage.tsx`
  - 聊完自动提供 Light/Dark 双风格复古登机牌 PNG 本地渲染（航线、时长、消息数、日期、可选金句，零服务端上传）。
- **F-11 Secret Rooms（私密排队房 `/secret` 与 `/r/$code`）**：
  - 核心纯逻辑：`packages/core/src/secret-room.ts`（`SecretQueueEngine` + `generateSecretRoomCode`）
  - 独立 DO：`apps/web/src/durable-objects/secret-room.ts`（`SecretRoomDO`，1 私密房 = 1 独立 DO，支持 Hibernation 排队重水合、房主 60 秒断线重连宽限、FIFO 实时排位广播、`next_guest` 无缝顺位、滑窗频控与外链拦截、`close_room` 墓碑防重入）
  - 前端与路由：`apps/web/src/features/secret-room/`、`apps/web/src/routes/secret.tsx`、`apps/web/src/routes/r.$code.tsx`
- **F-12 Stranger Wall（陌生人留言墙 `/wall`）**：
  - 可插拔审核插件：`packages/plugins/moderation/`（`@chatin/plugin-moderation`，内置 `LocalModerationProvider` 外链/零宽字符/联系方式/违规词拦截 + 可选 `OpenAIModerationProvider`）
  - D1 存储与迁移：`packages/db/migrations/0001_init.sql`、`apps/web/src/lib/wall-store.ts`（3 天自动过期、30 秒/IP 发帖冷却、本地自动建表）、`apps/web/src/routes/wall.tsx`

#### 验证结果
- `npm run typecheck`：0 errors
- `npm test`：13 / 13 单元测试通过（`packages/core` 11 项 + `@chatin/plugin-moderation` 2 项）
- `npm run build` & `wrangler deploy --dry-run`：3 个 DO（`MatchQueueDO` / `ChatRoomDO` / `SecretRoomDO`）与 D1（`chatin-db`）绑定校验通过
- 本地 `vite dev`（`workerd`）P1 端到端实测：
  - 7 个 SSR 路由（`/`, `/map`, `/secret`, `/wall`, `/r/abcd1234`, `/rules`, `/privacy`）全部返回 `200`
  - Stranger Wall 实测：外链拦截至 `422`、合法发帖 `201`（昵称首字母脱敏并入 D1）、列表可读、同 IP 连续发帖触发 `429`
  - Secret Room 实测：创建房间 `201` → 房主连入 → 访客 1 直连开聊 → 访客 2 排队 `position: 1` → 互发消息 → 房主 `next_guest` 自动晋升访客 2 → `close_room` 后新连接返回 `410`

---

## 3. 后续开发路线图（可直接按阶段接手）

### Iteration 1 — P1 社媒传播钩子与冷启动模块（✅ 已完成）
- [x] **F-09 World Map（世界地图 `/map`）**：本地自动点亮 + Light/Dark 二维码 PNG 导出 + JSON 本地备份导入/导出。
- [x] **F-10 Keepsake Ticket（登机牌纪念票）**：聊天结束纯前端 Canvas 本地生成 PNG 登机牌。
- [x] **F-11 Secret Rooms（私密排队房 `/secret` & `/r/$code`）**：独立 `SecretRoomDO` + FIFO 排队 + 实时排位推送 + 房主切人与关闭。
- [x] **F-12 Stranger Wall（陌生人留言墙 `/wall`）**：接入 D1 + `@chatin/plugin-moderation` 审核插件 + 3 天自动过期。
- [x] **F-13 随机破冰问题卡**：聊天输入框旁内置一键中英双语随机破冰话题按钮。

---

### Iteration 2 — P2 痛点微付费闭环、自动直译与寻人启事墙（2026-12-12）

**状态**：✅ 已完成并通过类型检查、16 项单元测试、生产构建、Wrangler 校验与全量真机 `workerd` E2E 实测

#### 已交付模块与文件
- **可插拔翻译插件**：`packages/plugins/translate/`（`@chatin/plugin-translate`）
  - 统一 `TranslationProvider` 接口，内置 `OpenAITranslationProvider`（显式 `store: false` 保护隐私）、`WorkersAITranslationProvider`（`@cf/meta/m2m100-1.2b`）与本地/测试用 `MockTranslationProvider`。
  - 接入 `ChatRoomDO` 实现**发送前直译**（`translatedText` 随消息直达对方，无原文闪烁），单房上限 500 条 + D1 原子配额扣减（每张 24h 通票 3000 条硬熔断）。
  - 实测修复并发发消息跨外部 `await` 时的 `loadMeta/saveMeta` 覆盖竞态。
- **可插拔 Stripe 支付插件**：`packages/plugins/billing-stripe/`（`@chatin/plugin-billing-stripe`）
  - 零重型 SDK 依赖，纯 Web Crypto HMAC-SHA256 实现 Stripe Webhook 验签（`verifyStripeWebhookSignature`）与 Checkout Session 创建/查询。
- **D1 统一持久层**：`apps/web/src/lib/d1-store.ts`
  - **跨分片全局封禁（`bans`）**：`MatchQueueDO` 3 人独立举报自动落 D1 并在 `join_queue` 跨分片生效。
  - **双 Cookie 24h 匿名通票（`passes`）**：独立 `chatin_pass` `HttpOnly` 签名 Cookie + `PASS-XXXX-XXXX` 短恢复码 + 恢复时自动轮换 `active_session_nonce` 使旧浏览器立即失效（彻底防 WebView 丢凭证与多端共享）。
  - 开源自托管模式（`ENABLE_BILLING=false`）支持 1 键免费领取真实 D1 24h 通票体验全链路；开启 `ENABLE_BILLING=true` + 配置 `STRIPE_SECRET_KEY` 后无缝切入 $2 / 24h Stripe Checkout。
- **聊天设置与 F-13 破冰卡**：`apps/web/src/features/chat/`（`ChatSettingsDrawer.tsx`、`preferences.ts`）
  - 支持语言选择、自动双向翻译开关、Hide IP 开关、多选国家排除芯片与自定义 ISO-2、恢复码复制/恢复以及聊天内一键随机破冰话题。
- **F-18 寻人启事墙（`/missed-connections`）**：`apps/web/src/features/missed-connections/` + `apps/web/src/routes/missed-connections.tsx`
  - 发帖生成本地私钥 `authorSecret`（服务端仅存 `SHA256` Hash）；任何人可免费私密回复（自动内容审核）；仅发帖人持私钥可解锁查看信箱并点击「确认已找到」关闭回复；支持 `?post=` 直链高亮与纯浏览器 1080×1350 寻人海报 PNG（带二维码，绝不泄露私钥）。

#### 验证结果
- `npm run typecheck`：0 errors
- `npm test`：16 / 16 单元测试通过（`core` 11 项 + `moderation` 2 项 + `translate` 2 项 + `billing-stripe` 1 项）
- `npm run build` & `wrangler deploy --dry-run`：通过
- 本地 `vite dev`（`workerd`）P2 端到端实测：
  - `/missed-connections` SSR 返回 `200`
  - 24h 通票签发 → 恢复码转移到浏览器 B → 浏览器 A 旧 Cookie 立即失效（`aBefore: 1 -> bAfter: 1 -> aInvalidated: 0`）
  - 双向发送前自动直译（`en <-> zh`）+ D1 原子配额扣减（`d1QuotaUsed: 2`）+ `Hide IP` 对方收到 `country: null`
  - 寻人启事：发帖 `201` → 免费私密回复 `201` → 错私钥 `403` → 正确私钥读取信箱 `200` → 标记已找到 `200` → 已找到后再回复被拒 `410`

---

### Iteration 2 — P2 清单（✅ 已完成）
- [x] **D1 持久化封禁与通票表**
- [x] **F-14 Stripe 24h 匿名通票 + 恢复码与单设备轮换**
- [x] **F-15 Auto-Translate 发送前实时直译**
- [x] **F-16 / F-17 国家排除与隐藏 IP 设置面板**
- [x] **F-18 Missed Connections 寻人启事墙 + 寻人海报 PNG**

### Iteration 3 — P3 轻量观测、成本熔断与开源发布套件（2026-12-12）

**状态**：✅ 已完成（P0 / P1 / P2 / P3 全阶段交付闭环）

#### 已交付内容
- **F-19 轻量观测与翻译日预算熔断**：
  - D1 新增 `daily_usage` 计数表与 `consumeGlobalDailyQuota`（受 `DAILY_TRANSLATE_LIMIT` 控制，默认 10,000 次/日），防止被恶意脚本刷爆翻译 API 账单。
  - 新增零 PII 的 `GET /api/health` 接口与公开状态页 `apps/web/src/routes/status.tsx`（`/status`），展示分片数、D1 状态、活跃封禁数、今日翻译用量与熔断状态、插件/Feature Flag 开关。
  - 补齐 `ENABLE_BILLING=true` 下 `POST /api/missed` 与 `GET /api/missed/confirm` 的 Stripe $5 寻人帖支付闭环。
- **F-20 开源发布套件与回归自动化**：
  - 新增 `LICENSE`（AGPL-3.0）、`CONTRIBUTING.md`、`SECURITY.md`、`.github/workflows/ci.yml`（push/PR 自动跑 `typecheck` + `test` + `build`）与完整版开源 `README.md`。
  - 沉淀可一键执行的真机 `workerd` 端到端回归脚本 `scripts/e2e-smoke.mjs`（`npm run test:e2e`），覆盖 9 个 SSR 路由、CSWSH、双 Cookie 恢复码轮换、自动直译与熔断计数、Hide IP、外链防绕过、私密房 FIFO 队列、留言墙与寻人启事私钥信箱全流程。

#### 完成清单
- [x] **F-19 轻量观测（`/api/health` + `/status`）与全站翻译日预算硬熔断**
- [x] **F-20 开源协议、贡献指南、安全政策、GitHub Actions CI 与一键 E2E 回归套件**
- [ ] **（后续按需扩展）Node.js / Redis 自托管运行壳**：当前 `packages/core` 与 `packages/plugins/*` 已 100% 零 Cloudflare 依赖，未来社区如有非 Cloudflare 自托管需求，新增约 300 行 `apps/server-node` 即可无缝复用全部核心逻辑与前端。

---

## 4. 续接开发不可破坏的架构红线（Invariants）

1. **聊天正文永不落盘**：普通 1v1 文本消息只允许在 `ChatRoomDO` 实时透传，绝不能写入 D1 或日志。
2. **控制面与数据面永不合并**：`MatchQueueDO` 只做撮合，消息转发必须留在 1 房间 1 实例的 `ChatRoomDO`。
3. **DO 休眠安全**：任何依赖 WebSocket Hibernation 的 DO（如 `MatchQueueDO` / 未来的 `SecretRoomDO`），跨请求内存状态必须能在 `constructor` 从 `ws.deserializeAttachment()` 或 `ctx.storage` 完整重水合。
4. **密钥绝不进 Git**：所有 Secret 仅存本地 `.dev.vars` 或线上 `wrangler secret`，绝不写入 `wrangler.jsonc`。
5. **零平台污染的 `packages/core`**：纯业务规则、算法、加密与风控状态机必须留在 `packages/core` 且配齐 Vitest 单测。

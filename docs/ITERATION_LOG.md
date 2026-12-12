# ChatIn 开发迭代记录与跨机器续接指南（Iteration Log）

> 本文件用于记录每个阶段的架构决策、已完成项、验证结果与下一步开发清单。无论换哪台机器或让新的 AI 助手接手，先阅读本文件 + `docs/PRD.md` + `docs/TECH_DESIGN.md` 即可无缝继续迭代。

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
# 首次部署先设置线上加密密钥（绝不要写进 wrangler.jsonc）
cd apps/web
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

## 3. 后续开发路线图（可直接按阶段接手）

### Iteration 1 — P1 社媒传播钩子与冷启动利器（下一优先）
- [ ] **F-09 World Map（世界地图 `/map`）**：聊天触发 `region_revealed` 时写入 `localStorage`；新增 `/map` 路由渲染点亮地图，支持 Light/Dark 导出带二维码 PNG 卡片 + JSON 本地备份导入/导出。
- [ ] **F-10 Keepsake Ticket（登机牌纪念票）**：聊天结束后前端 Canvas 纯本地生成 PNG 纪念票（时长、消息数、国家航线、可选金句），零服务端上传。
- [ ] **F-11 Secret Rooms（私密排队房 `/r/$code`）**：新增 `SecretRoomDO`（1 房主 + 有序访客排队队列 + 实时排位推送），用于社媒发链接破冰冷启动。
- [ ] **F-12 Stranger Wall（陌生人留言墙 `/wall`）**：接入 Cloudflare D1 绑定 + Drizzle migrations，支持 3 天自动过期留言与可插拔内容审核（`packages/plugins/moderation`）。

### Iteration 2 — P2 痛点微付费与风控持久化（有自然流量后开启）
- [ ] **D1 持久化封禁与通票表**：在 `wrangler.jsonc` 绑定真实 D1 数据库，将 `bans` 从内存升级到全局 D1（跨分片共享 2h/24h 封禁），实现 `passes` 表的 CRUD 与迁移脚本。
- [ ] **F-14 Stripe 24h 匿名通票 + 恢复码**：新增 `packages/plugins/billing-stripe`，实现 Stripe Checkout、Webhook 验签、独立 `chatin_pass` `HttpOnly` Cookie、`PASS-XXXX-XXXX` 恢复码及 `active_session_nonce` 单设备防共享轮换。
- [ ] **F-15 Auto-Translate（发送前实时直译）**：新增 `packages/plugins/translate`（支持 Workers AI / OpenAI / DeepL Provider 接口），在 `ChatRoomDO` 收到消息后按对方语言翻译直达，并扣减单通票硬配额（单房 500 条 / 24h 3000 条）。
- [ ] **F-16 / F-17 国家排除与隐藏 IP UI**：接通已预留的 `excludedCountries`、`hideIp` 协议与 `chatin_pass` 服务端鉴权。
- [ ] **F-18 Missed Connections（寻人启事墙 `/missed-connections`）**：$5 付费发帖、一键生成社媒寻人海报、本地私钥 `authorSecret` 查看免费私密回复与标记 `Found`。

### Iteration 3 — P3 观测与正式开源
- [ ] **F-19 轻量观测与熔断**：记录在线人数、匹配耗时、封禁数与翻译日预算自动熔断。
- [ ] **F-20 开源整理**：补充 `LICENSE`（建议 AGPL-3.0 或 Open-Core 分层）、`CONTRIBUTING.md`、GitHub Actions CI（`typecheck` + `test` + `build`）以及可选的 Node/Redis 自托管运行壳（复用 100% `packages/core`）。

---

## 4. 续接开发不可破坏的架构红线（Invariants）

1. **聊天正文永不落盘**：普通 1v1 文本消息只允许在 `ChatRoomDO` 实时透传，绝不能写入 D1 或日志。
2. **控制面与数据面永不合并**：`MatchQueueDO` 只做撮合，消息转发必须留在 1 房间 1 实例的 `ChatRoomDO`。
3. **DO 休眠安全**：任何依赖 WebSocket Hibernation 的 DO（如 `MatchQueueDO` / 未来的 `SecretRoomDO`），跨请求内存状态必须能在 `constructor` 从 `ws.deserializeAttachment()` 或 `ctx.storage` 完整重水合。
4. **密钥绝不进 Git**：所有 Secret 仅存本地 `.dev.vars` 或线上 `wrangler secret`，绝不写入 `wrangler.jsonc`。
5. **零平台污染的 `packages/core`**：纯业务规则、算法、加密与风控状态机必须留在 `packages/core` 且配齐 Vitest 单测。

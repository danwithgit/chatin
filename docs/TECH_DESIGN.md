# 技术架构与可扩展方案文档 — ChatIn

> **设计原则**：简单优先（KISS）、无单点瓶颈（Horizontal Scaling）、模块化插件架构（Modular）、原生 SSR/SEO 友好，且后期可平滑开源。

---

## 1. 技术选型（方案 B：TanStack Start + Cloudflare 边缘全栈）

结合“单人快速上线 + 强 SEO/多语言社媒传播 + 突发流量水平扩容 + 后期开源可维护”，采用 **TanStack Start + Cloudflare Workers / Durable Objects + Drizzle ORM** 架构：

| 层级 | 主力生产栈（Cloudflare 边缘全栈） | 开源解耦策略 | 选择理由 |
| :--- | :--- | :--- | :--- |
| **语言与协议** | TypeScript + Zod | 独立 `packages/protocol` | 前后端、Worker、DO 全链路强类型共享，改一处全端校验。 |
| **全栈框架** | **TanStack Start**（React 19 + TanStack Router + Vite） | 模块化 `src/features/` | 原生 SSR、文件路由、多语言 SEO、社媒 OG 卡片开箱即用，与 `twostrangers.org` 同款主力框架。 |
| **样式与组件** | Tailwind CSS v4 + Lucide Icons | 轻量无侵入 | 极简暗黑/明亮主题切换，移动端与桌面端一致体验。 |
| **实时通信与匹配** | **Cloudflare Durable Objects (DO)** + WebSocket Hibernation | 核心逻辑放 `packages/core` | 自定义 `src/server.ts` 入口同时导出 TanStack SSR 与 DO 类；WebSocket 路由直通 DO，零 SSR 开销。 |
| **结构化存储** | **Cloudflare D1 (SQLite)** + Drizzle ORM | 独立 `packages/db` | 仅存低频持久化数据（通票、寻人帖、留言墙、封禁），ORM 抹平 D1/SQLite 差异。 |
| **支付/翻译/审核** | Stripe + Workers AI / OpenAI | 可插拔 `packages/plugins/*` | 全部由 Feature Flag 控制，开源用户可零成本关闭或替换 Provider。 |

---

## 2. 核心架构：如何避免“火了就宕机”？（扩容设计）

匿名聊天网站部署在 Cloudflare 后爆火宕机，99% 是因为把**全局匹配队列**和**所有聊天的消息转发**塞进了同一个 Durable Object。

### 2.1 解决方案：控制面与数据面彻底分离 + 分片匹配队列

```mermaid
flowchart TD
    User["用户浏览器 (TanStack Start SSR + React)"] -->|"SSR 页面 / ServerFn / SEO OG"| Entry["Cloudflare Worker (src/server.ts)"]
    User -->|"1. 建立匹配 WS (/ws/match)"| Entry
    Entry -->|"拦截 /ws/* 直通 DO（绕过 SSR）"| MatchRouter["Match Shard Router"]

    subgraph MatchPlane["匹配控制面（水平分片，不转发聊天消息）"]
        MatchRouter -->|"按 MATCH_SHARDS 路由"| Q1["MatchQueueDO #0"]
        MatchRouter -->|"按 MATCH_SHARDS 路由"| Q2["MatchQueueDO #1"]
        MatchRouter -->|"按 MATCH_SHARDS 路由"| QN["MatchQueueDO #N"]
    end

    Q1 -->|"配对成功：签发 roomId + 短期 HMAC roomToken"| User
    Q2 -->|"配对成功：签发 roomId + 短期 HMAC roomToken"| User

    subgraph DataPlane["聊天数据面（1 房间 = 1 DO，无限水平扩容）"]
        User -->|"2. 携带 roomToken 连接 (/ws/room/:id)"| R1["ChatRoomDO (Room A: 仅2人)"]
        User -->|"2. 携带 roomToken 连接 (/ws/room/:id)"| R2["ChatRoomDO (Room B: 仅2人)"]
        User -->|"Secret Room (/ws/secret/:code)"| SR["SecretRoomDO (1房主 + 排队队列)"]
    end

    Entry -->|"低频持久化 (通票/寻人墙/留言/封禁)"| D1["D1 SQLite (Drizzle ORM)"]
    R1 -.->|"可选：付费自动翻译插件"| AI["Translation Provider"]
```

### 2.2 为什么这套架构能轻松扛住 10 万+ 并发？

1. **聊天数据面无限扩容（1 Room = 1 Durable Object）**：
   - 每个 `ChatRoomDO` 只维护 **2 条 WebSocket 连接**。无论同时在线 100 人还是 100 万人，每个 DO 的负载永远只是 2 个人，不存在任何单点热点。
   - 启用 **WebSocket Hibernation API**（`ctx.acceptWebSocket(ws)`）：用户打字思考或发呆时 DO 自动休眠，不计 CPU 时间，成本极低。
2. **匹配控制面动态分片（Sharded MatchQueueDO）**：
   - 通过环境变量 `MATCH_SHARDS` 动态控制队列分片数：
     - **冷启动期**：`MATCH_SHARDS=1`，所有人进入同一个队列，保证秒配不冷场。
     - **流量爆发期**：一键调大为 `MATCH_SHARDS=16` 或 `64`（无需改代码）；由于匹配只做内存扫描并立刻签发 `roomToken` 断开，单个分片每秒可完成数千次撮合。
3. **零数据库热路径**：
   - 聊天消息**纯内存透传**，完全不碰 D1 数据库；匹配队列也在 DO 内存里运行，彻底避免高并发下 SQLite 写锁打爆。
   - WebSocket 请求在 `src/server.ts` 入口直接拦截转发到 DO，完全不经过 TanStack Start SSR 渲染管线。
4. **Secret Room 独立隔离**：
   - 每个私密排队房 `/r/{code}` 对应一个独立的 `SecretRoomDO(code)`，即使某个大 V 分享链接瞬间涌入 5,000 人排队，也只会影响这一个房间，完全不拖垮公共匹配池。

---

## 3. 模块化目录结构（代码简单、易维护、开源友好）

采用原生 **npm Workspaces** Monorepo（无需额外部署 pnpm/turbo），严格区分“纯业务核心”和“TanStack + Cloudflare 运行壳”：

```text
chatin/
├── apps/
│   └── web/                        # TanStack Start + Cloudflare Workers 全栈应用
│       ├── src/
│       │   ├── server.ts           # 自定义 Worker 入口：拦截 /ws/* + 导出 DO + TanStack SSR
│       │   ├── durable-objects/    # 薄壳 DO（直接调用 @chatin/core 纯逻辑）
│       │   │   ├── match-queue.ts  # MatchQueueDO（分片匹配队列）
│       │   │   ├── chat-room.ts    # ChatRoomDO（1v1 房间 + Hibernation）
│       │   │   └── secret-room.ts  # SecretRoomDO（私密排队房）
│       │   ├── routes/             # TanStack Start 文件路由（自动 SSR & SEO）
│       │   │   ├── __root.tsx      # 根布局、主题、SEO Meta
│       │   │   ├── index.tsx       # 首页：1v1 匿名聊天室
│       │   │   ├── rules.tsx       # 社区规则页
│       │   │   └── privacy.tsx     # 隐私政策页
│       │   ├── features/           # 按业务垂直拆分的前端功能模块（可独立删改）
│       │   │   ├── chat/           # 聊天状态机、WS Hook、消息面板
│       │   │   ├── world-map/      # [P1] 本地世界地图 + PNG 导出
│       │   │   ├── keepsake/       # [P1] Canvas 登机牌生成器
│       │   │   ├── missed-conn/    # [P2] 寻人启事墙
│       │   │   └── billing/        # [P2] 24h 通票弹窗与恢复码
│       │   └── lib/                # i18n、Cookie/ENV 工具、Feature Flags
│       ├── vite.config.ts          # @cloudflare/vite-plugin + tanstackStart()
│       └── wrangler.jsonc          # Cloudflare Workers / DO / D1 绑定配置（密钥存 .dev.vars / wrangler secret）
│
├── packages/
│   ├── protocol/                   # 前后端共享协议（WS 事件 + HTTP DTO + Zod 校验）
│   ├── core/                       # 100% 纯 TypeScript 核心逻辑（零 Cloudflare 依赖，易单测）
│   │   ├── matcher.ts              # 匹配算法（含国家排除、防重连、队列匹配）
│   │   ├── room-engine.ts          # 房间状态机（15秒延迟显示地区、消息校验、外链过滤）
│   │   ├── anti-abuse.ts           # 秒切冷却计算、重复开场白哈希检测、自动封禁规则
│   │   ├── crypto.ts               # Web Crypto HMAC（roomToken / Cookie / IP Hash）
│   │   └── config.ts               # Feature Flag 解析与默认配置
│   ├── db/                         # Drizzle ORM Schema & Migrations（D1/SQLite 通用）
│   └── plugins/                    # [P1/P2] 可插拔扩展接口（翻译/审核/Stripe）
│
├── docs/
│   ├── PRD.md
│   └── TECH_DESIGN.md
├── .env.example                    # 完整环境变量与 Feature Flag 模板
└── package.json
```

### 为什么这样拆分代码最简单、最易维护？
- **核心逻辑零环境依赖**：`packages/core` 只使用标准 Web API（`crypto.subtle`）和纯 TypeScript，不引用任何 Cloudflare API，用 `vitest` 几毫秒即可跑完匹配算法、防骚扰冷却、屏蔽国家过滤的单元测试。
- **单命令开发部署**：TanStack Start + `@cloudflare/vite-plugin` 让前端 SSR、ServerFn 和 Durable Objects 在同一个 `npm run dev` 进程里热更新，部署只需一条 `wrangler deploy`。
- **功能按目录隔离**：前端 `features/` 与后端 `packages/plugins/` 一一对应，后期开源可一键开关商业插件。

---

## 4. 关键模块技术设计细节

### 4.1 协议设计（`packages/protocol`）
使用极简的 JSON 事件协议（Zod 强类型校验），控制在 10 个核心事件以内：

- **Client -> MatchQueue**：`join_queue { excludedCountries?, hideIp?, lang }`
- **MatchQueue -> Client**：`queued { shard, position? }`, `matched { roomId, roomToken, role }`, `cooldown { retryAfterSec, reason }`
- **Client -> ChatRoom**：`send_msg { text, clientMsgId }`, `typing { isTyping }`, `leave`, `report { reason }`
- **ChatRoom -> Client**：`peer_joined { regionVisible, country? }`, `region_revealed { country }`, `msg { id, sender, text, translatedText?, ts }`, `peer_typing { isTyping }`, `peer_left { reason }`, `error { code, message }`

### 4.2 匹配与防骚扰状态机（`packages/core`）
- **双向条件匹配**：用户 A 排除国家列表不能包含 B 的国家，且 B 的排除列表也不能包含 A 的国家；同时记录最近匹配过的 3 个 `sidHash` 避免连续重复匹配到刚跳过的人。
- **延迟显示归属地**：`ChatRoom` 建立时若未开启 `hideIp`，先不下发对方国家；当 `双方均发送 ≥1 条消息` 或 `房间存活 ≥15 秒` 时，推送 `region_revealed` 事件。
- **渐进式反骚扰冷却**：
  - 离开一条未回复的垃圾消息 → **0 秒冷却**（保护正常用户）。
  - 连续 3 次在 5 秒内主动跳过 / 发完 1 条消息立刻秒退 / 跨房间复制粘贴相同开场白（内存仅存单向 Hash）→ 触发渐进冷却（5s → 10s → 20s → 60s）。
  - 30 分钟内收到 3 个不同 `ipHash` 的举报/拉黑 → 写入封禁表（首次 2 小时，再犯 24 小时）。

### 4.3 零账号身份认证与浏览器存储架构（双 Cookie + 恢复码 + WebView 避坑）

核心原则：**对“自己”同浏览器保持连续，对“陌生人”每房间彻底匿名，对“风控”删缓存也不失效**。

#### 1. 五层状态边界拆分

| 层级 | 载体 | 有效期 / 作用范围 | 说明与安全约束 |
| :--- | :--- | :--- | :--- |
| **普通匿名会话** | `HttpOnly; Secure; SameSite=Lax` 签名 Cookie (`chatin_sid`) | 24 小时（滚动续期） | 仅用于同浏览器连续会话、防重复匹配到刚跳过的人；**绝不暴露给聊天对象**（每房间单独生成一次性 `participantId`）。 |
| **付费 24h 通票** | **独立 `HttpOnly; Secure; SameSite=Lax` Cookie** (`chatin_pass`) + D1 配额表 | 24 小时 | **绝不用 `localStorage` 作为鉴权凭证**，防止 F12 篡改；WebSocket 握手及 API 请求均由服务端校验签名 Cookie 与 D1 剩余配额。 |
| **本地偏好与地图** | 浏览器 `localStorage` | 本地持久（可丢弃） | 仅存非敏感数据：主题、语言、开关偏好、已选屏蔽国家、World Map 点亮记录；明确向用户说明“纯本地存储、不上传服务器”，提供 **JSON 导出/导入备份** 供换机迁移。 |
| **寻人启事作者身份** | 本地私钥 `authorSecret`（服务端仅存 `SHA256` Hash） | 长期（至标记 `Found`） | $5 寻人帖跨天有效，用户凭本地私钥或带 `#key=...` 的专属收藏链接查看私密回复与关闭帖子，无需注册账号。 |
| **风控与封禁身份** | 服务端 `riskId = HMAC_SHA256(IP_HASH_SALT, clientIp)` | 按封禁周期（2h / 24h） | 完全不信任客户端存储，同时锁定 `chatin_sid` 与 `riskId`，防止清缓存/无痕模式绕过冷却与封禁。 |

#### 2. 移动端 WebView / 换浏览器避坑设计（通票恢复码）
针对用户从 X / Threads / Instagram / 微信内置浏览器打开网页、支付后跳转系统 Safari/Chrome 导致 Cookie 不互通的高频客诉：
- **Stripe 支付成功回调**：Webhook 校验签名后在 D1 创建 `passes` 记录，前端返回页设置 `chatin_pass` Cookie 的同时，显眼展示一次性**短恢复码**（如 `PASS-7K9M-2P4X`，数据库仅存其 Hash）+ 一键复制按钮。
- **单设备防共享恢复**：用户在新浏览器输入恢复码（或通过 Stripe 收据邮箱收一次性 Magic Link）即可重新种下 `chatin_pass` Cookie，同时服务端更新 `active_session_nonce`，自动使旧浏览器的通票 Cookie 失效，防止多人共享同一张通票。
- **未来可选账号升级**：数据表预留可空 `user_id` 字段；前期零注册，未来若需多端同步地图或长期订阅，再在设置中提供“可选绑定账号（Google / Email Magic Link）”，把当前匿名权益无缝归并到 `user_id`。

### 4.4 翻译模块防刷与体验优化
- **发送前翻译**：在 `ChatRoomDO` 收到付费用户的 `send_msg` 时，异步调用 `TranslationProvider` 翻译为对方的 `lang`，再广播给对方（避免客户端原文一闪而过）。
- **成本熔断**：每个 24h 通票绑定硬配额（如单房间最多 500 条、24h 最多 3,000 条、单条 ≤300 字符），且优先使用低成本模型（如 Cloudflare Workers AI / Gemini Flash Lite / DeepL 路由），把单张 $2 通票的极限 API 成本压在 **$0.15 以内**。

### 4.5 开源与 Feature Flag 配置（`.env.example`）
```bash
# 运行模式与扩容
MATCH_SHARDS=1                      # 冷启动设为1，流量暴涨时调为 8/16/32
ENABLE_BILLING=false                # 开源自托管默认关闭付费墙，所有功能可自由体验

# 功能插件开关
FEATURE_WORLD_MAP=true
FEATURE_KEEPSAKE=true
FEATURE_SECRET_ROOM=true
FEATURE_STRANGER_WALL=true
FEATURE_AUTO_TRANSLATE=false        # 开启需配置 TRANSLATE_PROVIDER
FEATURE_MISSED_CONNECTIONS=false

# 外部服务（均支持替换）
TRANSLATE_PROVIDER=workers-ai       # workers-ai | openai | deepl | none
MODERATION_PROVIDER=local           # local | openai
STRIPE_SECRET_KEY=
IP_HASH_SALT=change-me-in-prod
TOKEN_SIGNING_SECRET=change-me-in-prod
```

---

## 5. 数据库 Schema 极简设计（`packages/db`）

只建 5 张核心表，保持极致简单：

1. `passes`：`id`, `feature`, `status`, `active_session_nonce`, `recovery_code_hash`, `quota_used`, `quota_limit`, `expires_at`, `stripe_session_id`, `user_id`(nullable), `created_at`
2. `missed_connections`：`id`, `title`, `content`, `country_from`, `country_to`, `author_secret_hash`, `status(open/found)`, `boost_count`, `created_at`
3. `missed_replies`：`id`, `post_id`, `content`, `created_at`
4. `stranger_wall`：`id`, `initial`, `content`, `expires_at`, `created_at`
5. `bans`：`ip_hash`, `sid_hash`, `reason`, `report_count`, `expires_at`, `updated_at`

---

## 6. 研发排期建议（单人 + AI 辅助）

- **Day 1-2**：搭建 Monorepo（`apps/web` TanStack Start + `packages/protocol` + `packages/core` + `packages/db`），跑通 `MatchQueueDO` + `ChatRoomDO` 的 1v1 实时聊天与单元测试。
- **Day 3-4**：补齐 15 秒延迟国家展示、防骚扰冷却与举报封禁、移动端 UI 打磨与中英文 i18n。
- **Day 5**：上线 MVP（`MATCH_SHARDS=1`），部署到 Cloudflare 正式域名，验证真实流量与匹配延迟。
- **Week 2**：按数据反馈上线 `World Map`、`Keepsake Ticket`、`Secret Rooms` 做社媒裂变传播。
- **Week 3+**：有稳定自然流量后接入 `Stripe 24h 通票`（翻译/国家过滤/隐藏IP）与 `Missed Connections`；整理文档并正式开源。

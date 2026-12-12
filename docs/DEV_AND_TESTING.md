# ChatIn 开发步骤与跨机器测试手册（Dev & QA Guide）

> 本文档面向换机开发、功能回归测试、真机联调与上线前验收，覆盖从零拉取代码到全链路手工/自动化测试的完整操作步骤。

---

## 一、新机器环境准备与开发启动步骤

### 1. 环境前置要求
- **Node.js**：`>= 22.0.0`（开发验证版本：`v26.3.0` / `npm 11.16.0`）
- **Git**：支持 SSH 密钥拉取/推送（`git@github.com:danwithgit/chatin.git`）
- **浏览器**：建议同时准备两个独立会话环境（例如 **Chrome 普通窗口 + Chrome 无痕窗口**，或 **Chrome + Safari**）用于双人实时聊天联调。

### 2. 拉取代码与初始化依赖
```bash
# 如使用指定 SSH 密钥拉取
GIT_SSH_COMMAND="ssh -i ~/.ssh/你的私钥 -o IdentitiesOnly=yes" \
  git clone git@github.com:danwithgit/chatin.git

cd chatin

# （可选）在本仓库局部绑定该 SSH 密钥，后续直接 git pull/push
git config core.sshCommand "ssh -i ~/.ssh/你的私钥 -o IdentitiesOnly=yes"

# 安装所有 Monorepo 工作区依赖
npm install
```

> **提示（npm 11+）**：若首次运行 `npm run dev` 提示缺少 `workerd` 或 `esbuild` 二进制，执行一次：
> ```bash
> npm approve-scripts workerd esbuild
> ```

### 3. 配置本地开发环境变量（`.dev.vars`）
```bash
cp .env.example apps/web/.dev.vars
```
确认 `apps/web/.dev.vars` 至少包含以下两项本地密钥（该文件已在 `.gitignore` 中，绝不会提交到 Git）：
```bash
IP_HASH_SALT=local-dev-ip-hash-salt-do-not-use-in-prod
TOKEN_SIGNING_SECRET=local-dev-token-signing-secret-do-not-use-in-prod
```

### 4. 常用开发与验证命令速查

| 命令 | 用途 | 预期结果 |
| :--- | :--- | :--- |
| `npm run dev` | 启动本地 TanStack Start + Cloudflare `workerd`（DO + D1）开发服务 | 监听 `http://localhost:3000` |
| `npm run typecheck` | 全项目 TypeScript 类型检查 | `0 errors` |
| `npm test` | 运行所有核心模块与插件单元测试（Vitest） | `4 files, 16 tests passed` |
| `npm run build` | 构建 Client + SSR Worker 生产包 | 输出至 `apps/web/dist/` |
| `npm run test:e2e` | 启动隔离端口（默认 `3199`）执行全链路自动化冒烟测试 | 9 项断言全部通过并自动退出 |
| `cd apps/web && npx wrangler deploy --dry-run` | 校验 Cloudflare Workers、3 个 DO 与 D1 绑定配置 | 打印绑定列表并无报错退出 |
| `npm run deploy` | 生产构建并部署至 Cloudflare Workers | 需已登录 `wrangler login` 且配置线上密钥 |

> 如本地 `3199` 端口被占用，可指定端口运行自动化 E2E：
> `E2E_PORT=3210 npm run test:e2e`

---

## 二、手工功能回归测试清单（换机全功能验收）

启动本地开发服务：
```bash
npm run dev
```
打开浏览器访问 `http://localhost:3000`，按以下 **10 组测试场景**逐项核验：

### 场景 1：1v1 随机匿名匹配与聊天（P0 核心）
- **前置**：打开 **窗口 A（普通窗口）** 与 **窗口 B（无痕窗口）** 访问 `http://localhost:3000`。
- **步骤**：
  1. 两边分别勾选 18+ 确认框，点击「开始匹配聊天」。
  2. 窗口 A 发送 `"Hello!"`，窗口 B 回复 `"你好！"`。
  3. 窗口 A 输入时观察窗口 B 是否出现「对方正在输入…」。
  4. 窗口 A 点击输入栏左侧 ✨（破冰图标），确认随机填入破冰话题。
  5. 窗口 A 尝试发送外链 `"https://example.com"` 或零宽混淆 `"https:\u200B//example.com"`。
  6. 窗口 A 点击「换一个（Next）」或「结束（Stop）」。
- **预期结果**：
  - 匹配秒进同一房间；双方互发第一条消息后，顶部状态栏自动揭晓对方地区（本地 Miniflare 默认模拟为 `US`）。
  - 外链与零宽混淆链接被服务端拦截并给出错误提示，对方不会收到。
  - 一方离开后，另一方收到「对方已离开对话」提示；刷新页面后聊天记录彻底清空（零落盘）。

### 场景 2：15 秒延迟地区揭晓与防骚扰机制
- **步骤**：
  1. 两窗口匹配进入房间后**先都不发消息**，静候 15 秒。
  2. 观察顶部地区提示变化。
  3. 连续在 1 秒内点击发送 10 条消息（测试突发频控）。
  4. 连续 3 次在 5 秒内未等对方回复就点「Next」秒切（测试渐进式秒切冷却）。
- **预期结果**：
  - 前 15 秒顶部显示「双方互发消息或 15 秒后显示对方所在地区」，满 15 秒后由 `ChatRoomDO` Alarm 自动揭晓。
  - 5 秒内超过 8 条消息会返回 `RATE_LIMITED` 提示。
  - 连续秒切触发渐进冷却倒计时（5s → 10s → 20s）；若对方先发消息而你未回复直接离开，则冷却为 0 秒。

### 场景 3：自动双向翻译 + 隐藏 IP + 屏蔽国家（P2）
- **前置**：默认 `wrangler.jsonc` 配置为 `ENABLE_BILLING="false"`、`TRANSLATE_PROVIDER="mock"`（本地零成本可测）。
- **步骤**：
  1. 窗口 A 展开「匹配与聊天设置」：将语言选为 `English (en)`，勾选「自动双向翻译」与「隐藏我的 IP 国家/地区」。
  2. 窗口 B 展开设置：将语言选为 `中文 (zh)`，不勾隐藏 IP。
  3. 两边开始匹配并互发消息（A 发 `"Good night"`，B 发 `"晚安"`）。
- **预期结果**：
  - 窗口 B 直接收到翻译后的 `"[zh] Good night"`；窗口 A 直接收到 `"[en] 晚安"`（发出前直译，无原文闪烁）。
  - 地区揭晓后，窗口 A 能看到 B 的地区，窗口 B 看到 A 显示「对方已隐藏地区 / 未知」。

### 场景 4：24h 通票、恢复码与单设备防共享轮换（防 WebView 丢凭证）
- **步骤**：
  1. 在窗口 A 的聊天设置中点击「领 24h 通票（自动翻译）」，复制绿色提示框中的恢复码 `PASS-XXXX-XXXX`。
  2. 打开 `http://localhost:3000/api/session`（窗口 A）确认 `activePasses` 长度为 `1`。
  3. 在**窗口 B（无痕窗口）**的聊天设置底部输入该恢复码并点击「恢复通票」。
  4. 分别检查窗口 B 与窗口 A 的 `/api/session`。
- **预期结果**：
  - 窗口 B 成功获得 24h 通票（`activePasses` 长度为 `1`）。
  - 窗口 A 旧浏览器的通票 Cookie 自动失效（`activePasses` 变为 `0`），验证单设备防共享生效。

### 场景 5：世界地图与 PNG / JSON 备份（F-09）
- **步骤**：
  1. 完成至少一次显示对方地区的聊天后，点击顶部「世界地图（`/map`）」。
  2. 确认地图上对应国家高亮，悬停查看相遇次数。
  3. 切换「明亮卡 / 暗黑卡」，点击「导出分享 PNG」下载图片并打开检查底部二维码清晰度。
  4. 点击「JSON」导出备份文件，清除该站点 `localStorage` 后点击「导入备份」重新导入。
- **预期结果**：
  - PNG 卡片渲染清晰且二维码可扫；清缓存导入 JSON 后已点亮国家与次数完整恢复。

### 场景 6：登机牌纪念票（F-10）
- **步骤**：
  1. 聊天互发至少 1 条消息后，任一方点击结束。
  2. 在聊天面板底部点击「生成本次相遇登机牌纪念票（纯本地）」。
  3. 输入一句可选金句，切换 Light / Dark，点击「下载 PNG」。
- **预期结果**：
  - 浏览器本地直接下载 `chatin-boarding-pass-*.png`，包含航线代码、时长、消息数与金句，Network 面板无任何图片上传请求。

### 场景 7：私密排队房（F-11，3 窗口联调）
- **前置**：准备 **房主窗口**、**访客 1（无痕窗口）**、**访客 2（另一浏览器或隐私窗口）**。
- **步骤**：
  1. 房主访问 `/secret`，点击「立即生成我的私密链接」，自动跳入 `/r/{code}` 并复制分享链接。
  2. 访客 1 打开分享链接，与房主互发消息。
  3. 访客 2 打开同一链接，观察排队排位提示（应显示「你当前排在第 1 位」），同时房主顶部显示 `排队中：1 人`。
  4. 房主点击「下一位（Next guest）」。
  5. 房主点击「关闭房间（Close room）」，再刷新访客页面尝试重连。
- **预期结果**：
  - 访客 1 自动结束，访客 2 立即无缝切入与房主开聊。
  - 关闭房间后访客收到房间关闭提示，新连接被拒（`410`）。

### 场景 8：陌生人留言墙与内容审核（F-12）
- **步骤**：
  1. 访问 `/wall`，先提交含外链或联系方式的留言（如 `telegram: @test123`）。
  2. 再提交合法留言（昵称 `Alice`，内容 `Tonight is peaceful.`）。
  3. 立刻再次提交第二条合法留言（测试 30 秒 IP 冷却）。
- **预期结果**：
  - 违规留言被 `@chatin/plugin-moderation` 拦截（HTTP `422`）。
  - 合法留言立即上墙且仅显示首字母 `A`，刷新页面仍保留（已落入本地 D1 SQLite）。
  - 30 秒内连发返回 `429` 冷却提示。

### 场景 9：寻人启事墙、私钥信箱与寻人海报（F-18）
- **步骤**：
  1. 窗口 A 访问 `/missed-connections`，点击「发布寻人启事」并提交；复制顶部绿色横幅里的发帖人私钥 `mc_...`。
  2. 窗口 B（无痕窗口）打开同一页面，点击该帖「免费私密回复」并发送一条回应。
  3. 窗口 B 点击「作者凭私钥查看」，随便输入错误私钥测试解锁。
  4. 窗口 A 点击「查看我的私密信箱」（或窗口 B 粘贴正确私钥解锁），确认能看到私密回复。
  5. 窗口 A 点击「导出寻人海报 PNG」确认生成 1080×1350 海报且不含私钥；最后点击「确认已找到并关闭回复」。
  6. 窗口 B 刷新后确认无法继续回复。
- **预期结果**：
  - 错私钥返回 `403`；正确私钥正常读取；标记已找到后帖子显示「已找到」徽章且不再接受新回复（接口返回 `410`）。

### 场景 10：系统健康观测与翻译日预算熔断（F-19）
- **步骤**：
  1. 访问 `/status` 与 `/api/health`。
  2. 检查 `shards`、`metrics.dbReady`、`metrics.todayTranslations` 与 `features` 列表。
- **预期结果**：
  - 界面清晰展示边缘网关状态、匹配分片数、D1 就绪态、今日翻译用量与熔断状态，不含任何用户 PII。

---

## 三、进阶测试：真实 OpenAI / Stripe 沙盒联调

### 1. 测试真实 OpenAI 翻译与审核
1. 在 `apps/web/.dev.vars` 中添加：
   ```bash
   OPENAI_API_KEY=sk-proj-...
   ```
2. 临时将 `apps/web/wrangler.jsonc` 中的 `TRANSLATE_PROVIDER` 改为 `"openai"`（或 `"workers-ai"`），`MODERATION_PROVIDER` 改为 `"openai"`。
3. 重启 `npm run dev` 后重跑场景 3 与场景 8。

### 2. 测试真实 Stripe Checkout 与 Webhook（商业化模式）
1. 在 `apps/web/.dev.vars` 中添加测试模式密钥：
   ```bash
   STRIPE_SECRET_KEY=sk_test_...
   STRIPE_WEBHOOK_SECRET=whsec_...
   ```
2. 将 `apps/web/wrangler.jsonc` 中的 `ENABLE_BILLING` 改为 `"true"`。
3. 另开终端使用 Stripe CLI 转发 Webhook 到本地：
   ```bash
   stripe listen --forward-to http://localhost:3000/api/billing/webhook
   ```
4. 在聊天设置点击 `$2 / 24h` 或寻人墙发帖，使用 Stripe 测试卡 `4242 4242 4242 4242` 完成支付，验证回调自动签发 `chatin_pass` Cookie 与恢复码。

---

## 四、常见排障（Troubleshooting）

| 问题现象 | 排查与解决方法 |
| :--- | :--- |
| 本地测试留言墙/寻人墙想清空旧测试数据 | 删除 `apps/web/.wrangler/state` 目录并重启 `npm run dev`，本地 D1 与 DO 状态将彻底重置。 |
| `npm run test:e2e` 报端口被占用 | 执行 `E2E_PORT=3215 npm run test:e2e` 换端口即可。 |
| 双窗口匹配时一直显示「正在匹配」 | 确认两个窗口没有共享同一浏览器 Cookie（必须使用**普通窗口 + 无痕窗口**或两个不同浏览器，服务端防自匹配逻辑会拒绝同一 `chatin_sid` 自己配自己）。 |
| 生产部署报错 `Missing required production secret` | 线上非 localhost 环境禁止默认密钥，需执行 `npx wrangler secret put IP_HASH_SALT` 与 `npx wrangler secret put TOKEN_SIGNING_SECRET`。 |
| 生产部署后 D1 表不存在 | 在 `apps/web` 下执行 `npx wrangler d1 execute chatin-db --remote --file=../../packages/db/migrations/0001_init.sql`（此外代码首次访问也会自动执行幂等建表）。 |

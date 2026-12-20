# CLAUDE.md · 校园雷达 Campus Radar

本文件是团队与 AI 编码代理在本仓库工作的统一规范。修改公共协议前先读本文件与 `docs/api.md`。

## 项目定位

面向大学生的 AI 校园通知理解与个人事务管理平台。用户粘贴校园通知原文并填写发布日期，系统调用 DeepSeek API 提取摘要、分类、适用对象和多个行动事项；用户审核修改后加入个人待办，数据保存在 localStorage。

## 常用命令

```bash
npm install        # 安装依赖
npm run dev        # 开发服务器 http://localhost:3000
npm run lint       # ESLint
npm run build      # 生产构建 + TypeScript 检查
npm test           # BYOK 连接 + 解析接口 mock 测试
npm start          # 运行生产构建
```

提交前至少运行 `npm run lint` 与 `npm run build`。

## 技术栈

- Next.js 16（App Router）+ React 19 + TypeScript（strict）
- Tailwind CSS 4 + Lucide React
- Next.js Route Handlers + Zod 4
- DeepSeek API（OpenAI SDK 兼容接口、JSON Output）
- localStorage（第一版，不做数据库与账号系统）

> Next.js 16 与训练数据中的旧版本存在差异。写代码前按 `AGENTS.md` 的提示阅读 `node_modules/next/dist/docs/` 中的相关文档。

## 目录与负责人

| 目录 / 文件 | 负责人 | 说明 |
| --- | --- | --- |
| `app/api/` | 陈浩宁 2025337621285（A） | 后端 Route Handlers |
| `lib/deepseek.ts` | 陈浩宁 2025337621285（A） | DeepSeek 服务端封装（BYOK，运行时 Key） |
| `lib/ai-providers.ts` | 陈浩宁 2025337621285（A） | 供应商预设与 allowlist |
| `app/api/ai/test-connection/route.ts` | 陈浩宁 2025337621285（A） | 用户 Key/模型连接测试 |
| `lib/schemas.ts` | 陈浩宁 2025337621285（A） | Zod Schema（公共协议运行时校验） |
| `types/index.ts` | 陈浩宁 2025337621285（A） | 公共 TypeScript 类型 |
| `docs/api.md` | 陈浩宁 2025337621285（A） | API 接口说明 |
| `lib/ai-prompt.ts` | 刘小彤 2026337641086（B） | 通知解析 Prompt |
| `lib/ai-parser.ts` | 刘小彤 2026337641086（B） | AI 输出解析与归一化 |
| `data/test-notices.ts` | 刘小彤 2026337641086（B） | 测试通知集 |
| `tests/ai-parser.test.ts` | 刘小彤 2026337641086（B） | AI 解析测试 |
| `app/page.tsx`、`app/parse/`、`app/tasks/`、`app/calendar/`、`app/history/` | 朱亦彤 2026337701031（C） | 页面 |
| `app/settings/`、`components/ai-settings-form.tsx`、`lib/ai-settings.ts` | 朱亦彤 2026337701031（C） | AI 设置页与 Key 本地存储 |
| `components/` | 朱亦彤 2026337701031（C） | 前端组件 |
| `lib/storage.ts` | 朱亦彤 2026337701031（C） | localStorage 读写 |

## 公共数据协议（最重要）

**唯一来源**：

- 静态类型：`types/index.ts`
- 运行时校验：`lib/schemas.ts`

规则：

1. 日期统一 `YYYY-MM-DD`，时间统一 `HH:mm`（24 小时制）；没有明确值时必须是 `null`，**禁止编造**。
2. 时间戳统一 ISO 8601 UTC（`new Date().toISOString()`）。
3. 一条通知可以产生多个 `Task`；不要把通知里的普通描述全部当作待办。
4. `evidence` 必须来自通知原文；`uncertainFields` 用于标记模型不确定的字段。
5. AI 输出必须先通过 `aiNoticeParseSchema` 校验，再转换为 `Notice` / `Task[]`。
6. 请求与响应必须通过 `parseNoticeRequestSchema` / `parseNoticeResponseSchema` 校验。
7. B、C 不得擅自修改公共协议；需要变更时先与 A 确认，并同步更新类型、Schema、文档和测试。
8. `ParseNoticeRequest` 必须包含 `ai: AiProviderConfig`；API Key 只用于当次调用，不得写入 `Notice` / `Task`、日志或错误响应。请求中 `apiKey` 为空字符串表示使用服务端默认 Key（`.env.local` 的 `DEEPSEEK_API_KEY`），`model` 为空表示使用预设默认模型。
9. `category` 闭集与 `generalInformation` 的 7 个前缀属于 **Prompt 层约定**，不在 1.2 Schema 中强制；由 AI 解析测试保证。要升级为协议约束时，需同时改 `types/index.ts`、`lib/schemas.ts` 和前端筛选。

接口契约见 `docs/api.md`。

## 编码规范

- TypeScript strict；禁止 `any`（确需时用 `unknown` 并收窄）。
- 所有外部输入（HTTP body、AI 输出、localStorage）在边界处用 Zod 校验。
- 使用 `@/` 路径别名（如 `@/types`、`@/lib/schemas`）。
- 服务端错误统一返回 `ParseNoticeResponse` 的失败结构，不泄露堆栈、通知正文或密钥。
- 组件保持职责单一；业务逻辑放在 `lib/`，不要堆在页面组件里。
- 文案使用中文；代码标识符使用英文。

## DeepSeek 调用（BYOK + 服务端默认 Key 兜底）

- 统一使用 `lib/deepseek.ts` 的 `requestDeepSeekJson` / `requestDeepSeekCompletion`，不要在业务代码里直接实例化 OpenAI 客户端。
- 调用时传入运行时的 `AiProviderConfig`（来自用户请求）；请求 `apiKey` 为空时由 `lib/deepseek.ts` 内唯一的 `process.env.DEEPSEEK_API_KEY` 读取点兜底，**其他业务代码不要读取该环境变量**。
- 本期仅允许 `deepseek`；Base URL 由 `lib/ai-providers.ts` 固定为 `https://aistore.hztele.com.cn/v1`（AI Store 网关，与 claude-race 命令同一接口与 Key），不能接受用户传入任意地址；默认模型 `Deepseek-v4.1-flash-1214`。
- JSON 解析必须传入 Zod Schema 校验（如 `aiNoticeParseSchema`）。
- 所有错误统一为 `DeepSeekError`，按 `docs/deepseek.md` 的映射表转换成 API 错误码。
- 该模块带 `server-only`，禁止从客户端组件导入。
- 测试连接统一走 `POST /api/ai/test-connection`；前端通过 `GET /api/ai/defaults` 判断服务端默认 Key 是否可用（只返回布尔值，不返回 Key）。

## 安全与配置

- API Key 优先由用户在 `/settings` 填写，仅保存在浏览器 `localStorage`；请求未带 Key 时，服务端回退到 `.env.local` 的 `DEEPSEEK_API_KEY`（服务端默认 Key）。两种来源都只用于当次请求，不存储、不写日志、不回显，默认 Key 不下发到浏览器。
- 服务端环境变量：可选 `DEEPSEEK_API_KEY`（默认 Key，仅写在 `.env.local`），以及 `DEEPSEEK_TIMEOUT_MS`、`DEEPSEEK_MAX_RETRIES`。
- `.env.local` 不提交；只提交 `.env.example`（默认 Key 仅以注释占位）。
- 不在日志、错误信息、响应、URL 中记录完整通知正文、用户隐私或 API Key。
- 禁止把真实密钥写进代码、测试或文档。
- 解析/测试接口响应统一加 `Cache-Control: no-store`。

## 范围约束

- P0：通知解析、待办管理、localStorage 持久化、异常处理。
- P1：首页 Dashboard、统计、近期截止、日历月视图、通知历史、原文依据展示、响应式。
- P2 本次不开发：微信/QQ 自动抓取、邮箱读取、统一身份认证、多用户账号、云端数据库、手机推送、真实教务系统、复杂权限、完整 PDF/Word/图片识别。

不要擅自扩大范围。

## Git 协作

- **代码类任务**：每张任务卡对应分支 `feat/SANG-<编号>-<简述>`；完成后提交 PR，禁止未经审核直接合并 `main`。
- **纯文档/检查类任务**（如 1.4 视觉规范、1.7 检查记录）：在 Multica 任务评论区交付 Markdown/附件即可，**不强制 PR**；如需把文档纳入仓库，再按文档 PR 处理。
- 提交信息建议：`feat(SANG-5): ...` / `fix(SANG-12): ...`。
- PR 描述写清：改动内容、验证命令、影响范围、未完成项。

## 完成定义（Definition of Done）

- 功能符合任务卡的验收标准。
- `npm run lint` 与 `npm run build` 通过。
- 涉及数据协议时，类型、Schema、文档、测试同步更新。
- 无真实密钥、无 `.env.local`、无无关文件被提交。
- 在对应 Multica 任务评论区留下验证证据。

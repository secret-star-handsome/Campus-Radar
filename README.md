# 校园雷达 · Campus Radar

面向大学生的 AI 校园通知理解与个人事务管理平台。用户粘贴校园通知原文并填写发布日期，系统调用 DeepSeek API 提取摘要、分类、适用对象和多个行动事项；用户审核修改后加入个人待办。

## 技术栈

- **前端**：Next.js 16（App Router）+ React 19 + TypeScript
- **样式**：Tailwind CSS 4 + Lucide React
- **后端**：Next.js Route Handlers + Zod
- **AI**：DeepSeek API（OpenAI SDK 兼容接口、JSON Output）
- **数据**：localStorage（第一版不做数据库与账号系统）

## 快速开始

### 方式一：Windows 一键启动（推荐）

直接**双击根目录的 `setup.bat`**：脚本会自动检查 Node.js（需 20+）、首次自动执行 `npm install` 与 `npm run build`，然后启动服务并自动打开浏览器访问 <http://localhost:3000>。保持窗口打开即可，按 `Ctrl+C` 停止服务。

> 命令行可选参数：`setup.bat --no-open` 启动但不自动打开浏览器。脚本已按中文 Windows 命令行（GBK）编码保存，并自动执行 `chcp 936` 保证中文提示正常显示。
>
> **关于 npm 警告**：首次 `npm install` 出现 `npm warn ERESOLVE overriding peer dependency`（eslint 10 与 eslint-config-next 内置插件的 peer 声明滞后）和 `EBADENGINE`（部分 eslint 依赖声明需要 Node 20.19+，而本机为 20.18）均属**正常警告，不是错误**，不影响安装、构建与运行；如在 Node 20.18 以下建议升级到 Node 22 LTS。

### 方式二：手动命令

```bash
npm install
cp .env.example .env.local   # 可选：填入服务端默认 AI Key（DEEPSEEK_API_KEY）或调整超时/重试
npm run dev
```

打开 <http://localhost:3000>。

- `.env.local` 里配置了 `DEEPSEEK_API_KEY` 时，不填任何 Key 即可直接解析通知（服务端默认 Key，与 claude-race 命令同一 AI 网关）。
- 没有服务端默认 Key 时，进入 **/settings** 填写自己的 API Key 后使用。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发服务器 |
| `npm run build` | 生产构建 |
| `npm start` | 运行生产构建 |
| `npm run lint` | ESLint 检查 |
| `npm test` | 全部自动化测试（BYOK 连接 / 默认 Key 探测 / 解析接口 / AI Prompt 与解析 / 全流程 e2e，均用本地 mock，无需真实 Key） |
| `npm run test:e2e` | 仅运行 3.4 全流程 e2e 测试（Route Handler + mock 上游 + 存储/校验/日期逻辑） |
| `python tools/validate.py --all` | 18 份 AI 解析样例语义校验（19/19，含 1 个 inputOnly） |
| `python tools/selftest.py` | 样例校验器自检（22/22） |

## 文档

- [API 接口说明](docs/api.md)
- [DeepSeek 服务封装](docs/deepseek.md)
- [开发规范与公共数据协议](CLAUDE.md)
- [视觉规范与页面原型](docs/design.md)
- [AI 解析设计](docs/ai-prompt.md) · [解析模块](docs/ai-parser.md) · [最终测试报告](docs/3.2-final-report.md)
- [前端功能验收记录](docs/3.3-acceptance.md)
- [全流程测试与问题修复记录](docs/3.4-full-flow-test.md)
- [作品说明文档](docs/3.5-作品说明.md) · [演示脚本与演示数据](docs/3.5-demo-script.md)

## 目录结构

```text
app/                页面与路由（App Router）
app/api/            Route Handlers（后端 API）
components/         前端组件
lib/                公共逻辑（DeepSeek 封装、Schema、存储、日期、校验等）
types/              TypeScript 类型（Notice / Task / AI 输出）
tests/              自动化测试（本地 mock 上游，无需真实 Key）
tools/              测试通知样例校验器（Python）
data/               测试通知（19 个用例）与 AI 输出样例（18 份）
docs/               接口、设计与各阶段验收/测试记录
CLAUDE.md           开发规范与公共数据协议
```

## AI Key（BYOK + 服务端默认 Key）

用户在 **/settings** 页面可以填写自己的 DeepSeek API Key；不填时使用服务端 `.env.local` 里的默认 Key（与 claude-race 命令同一 AI 网关与 Key）：

- 用户 Key 只保存在当前浏览器 `localStorage`（`campus-radar.ai-settings.v1`），随请求发送，服务端只用于当次调用，不存储、不写日志。
- 服务端默认 Key 只写在 `.env.local` 的 `DEEPSEEK_API_KEY`，不提交、不下发浏览器；`GET /api/ai/defaults` 只返回 `hasDefaultKey` 布尔值。
- 本期仅支持 DeepSeek，Base URL 固定为 `https://aistore.hztele.com.cn/v1`，默认模型 `Deepseek-v4.1-flash-1214`。
- 可随时在设置页清除本地 Key（回到服务端默认），或到控制台吊销自己的 Key。

## 服务端环境变量

| 变量 | 说明 |
| --- | --- |
| `DEEPSEEK_API_KEY` | 可选：服务端默认 AI Key（仅写在 `.env.local`），请求未带 Key 时兜底 |
| `DEEPSEEK_TIMEOUT_MS` | 单次请求超时，默认 `60000` |
| `DEEPSEEK_MAX_RETRIES` | 自动重试次数，默认 `2` |

> `.env.local` 已被 `.gitignore` 忽略；只提交 `.env.example`。不要把任何真实 API Key 写进代码、文档或仓库。

## 协作规范

- 主分支：`main`；每张任务卡对应 `feat/SANG-<编号>-<简述>` 分支和一个 PR。
- 禁止未经审核直接合并到 `main`。
- 统一数据协议以 `types/` 与 `lib/schemas.ts` 为准（阶段 1.2 落地），B、C 不得擅自修改。
- 仓库：<https://github.com/secret-star-handsome/Campus-Radar>

## 测试与质量

```bash
npm test                              # 118 项全绿（连接 7 + 默认 Key 2 + 解析 13 + AI Prompt 32 + AI 解析 41 + e2e 23，无需真实 Key）
python tools/validate.py --all        # 19/19
python tools/selftest.py              # 22/22
npm run lint && npm run build         # 0 error，10 条路由
```

- 自动化测试用本地 mock 模拟 DeepSeek `/chat/completions`，覆盖成功解析、多任务、模糊/编造日期、上游 401/429/500/空输出/截断/非法 JSON/Schema 错误、凭据拦截与脱敏、空 Key 回退服务端默认 Key。
- 全流程浏览器实测（真实 Edge 无头浏览器 + 本地 mock 上游）覆盖设置页 BYOK、解析→编辑→确认→待办增删改→刷新持久化→日历/历史/首页全链路；记录见 `docs/3.4-full-flow-test.md`。
- 真实模型回归：配置 `.env.local` 的 `DEEPSEEK_API_KEY` 后可不填 Key 直接用服务端默认（AI Store 网关），或在 `/settings` 填写自己的 Key（见 3.2 报告遗留项 O2）。

## 当前阶段

阶段三 · 系统整合、测试与最终交付：AI 解析、后端 API、前端页面与 BYOK 已全部合入 `main`；全流程测试与问题修复已完成，正在推进部署与最终提交。

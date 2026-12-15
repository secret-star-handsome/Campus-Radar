# 校园雷达 · Campus Radar

面向大学生的 AI 校园通知理解与个人事务管理平台。用户粘贴校园通知原文并填写发布日期，系统调用 DeepSeek API 提取摘要、分类、适用对象和多个行动事项；用户审核修改后加入个人待办。

## 技术栈

- **前端**：Next.js 16（App Router）+ React 19 + TypeScript
- **样式**：Tailwind CSS 4 + Lucide React
- **后端**：Next.js Route Handlers + Zod
- **AI**：DeepSeek API（OpenAI SDK 兼容接口、JSON Output）
- **数据**：localStorage（第一版不做数据库与账号系统）

## 快速开始

```bash
npm install
cp .env.example .env.local   # 可选：调整超时/重试；不需要配置 AI Key
npm run dev
```

打开 <http://localhost:3000>，首次使用请进入 **/settings** 填写自己的 DeepSeek API Key。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发服务器 |
| `npm run build` | 生产构建 |
| `npm start` | 运行生产构建 |
| `npm run lint` | ESLint 检查 |
| `npm test` | BYOK 连接 + 解析接口 mock 测试 |

## 文档

- [API 接口说明](docs/api.md)
- [DeepSeek 服务封装](docs/deepseek.md)
- [开发规范与公共数据协议](CLAUDE.md)

## 目录结构

```text
app/                页面与路由（App Router）
app/api/            Route Handlers（后端 API）
components/         前端组件
lib/                公共逻辑（DeepSeek 封装、Schema、存储等）
types/              TypeScript 类型（Notice / Task / AI 输出）
docs/               API 接口说明
public/             静态资源
CLAUDE.md           开发规范与公共数据协议
```

## AI Key（BYOK）

本项目不保存服务端 AI Key。用户在 **/settings** 页面填写自己的 DeepSeek API Key：

- Key 只保存在当前浏览器 `localStorage`（`campus-radar.ai-settings.v1`）。
- 解析/测试请求时随请求发送，服务端只用于当次调用，不存储、不写日志。
- 本期仅支持 DeepSeek，Base URL 固定为 `https://api.deepseek.com`。
- 可随时在设置页清除 Key，或到 DeepSeek 控制台吊销。

## 服务端环境变量

| 变量 | 说明 |
| --- | --- |
| `DEEPSEEK_TIMEOUT_MS` | 单次请求超时，默认 `60000` |
| `DEEPSEEK_MAX_RETRIES` | 自动重试次数，默认 `2` |

> `.env.local` 已被 `.gitignore` 忽略；只提交 `.env.example`。不要把任何真实 API Key 写进代码、文档或仓库。

## 协作规范

- 主分支：`main`；每张任务卡对应 `feat/SANG-<编号>-<简述>` 分支和一个 PR。
- 禁止未经审核直接合并到 `main`。
- 统一数据协议以 `types/` 与 `lib/schemas.ts` 为准（阶段 1.2 落地），B、C 不得擅自修改。
- 仓库：<https://github.com/secret-star-handsome/Campus-Radar>

## 当前阶段

阶段一 · 项目初始化与基础架构建设（1.1 已完成基础工程）。

# 校园雷达 API 接口说明

本文档定义前后端共同遵守的 HTTP 接口与数据格式。运行时校验以 `lib/schemas.ts` 为准，静态类型以 `types/index.ts` 为准；两者必须同步修改。

## 通用约定

- 开发环境 Base URL：`http://localhost:3000`
- 请求与响应均为 `application/json; charset=utf-8`
- 成功响应统一为 `{ "ok": true, "data": ... }`
- 失败响应统一为 `{ "ok": false, "error": { "code": ..., "message": ..., "details"?: ... } }`
- 日期格式：`YYYY-MM-DD`；没有明确日期时必须为 `null`，禁止编造。
- 时间格式：`HH:mm`（24 小时制）；没有明确时间时必须为 `null`，禁止编造。
- 时间戳格式：ISO 8601 UTC，例如 `2026-12-14T06:10:00.000Z`。
- 一条通知可以产生多个行动事项（多个 `Task`）。
- **AI Key（BYOK + 服务端默认兜底）**：API Key 优先用用户在浏览器设置页填写、随请求发送的值；请求中 `apiKey` 为空字符串时，服务端回退到 `.env.local` 的 `DEEPSEEK_API_KEY`（默认 Key 只存在于服务端环境变量，不下发浏览器）。服务端只用于当次调用，不存储、不写日志、不回显。本期仅支持 `deepseek`，Base URL 固定为 `https://aistore.hztele.com.cn/v1`（AI Store 网关，OpenAI 兼容），默认模型 `Deepseek-v4.1-flash-1214`。
- AI 相关响应统一加 `Cache-Control: no-store`。

## GET /api/ai/defaults

前端用来判断「不填本地 Key 时能否走服务端默认 Key」。只返回供应商预设与 `hasDefaultKey` 布尔值，**绝不返回 Key 本身**。响应带 `Cache-Control: no-store`。

```json
{
  "provider": "deepseek",
  "baseURL": "https://aistore.hztele.com.cn/v1",
  "defaultModel": "Deepseek-v4.1-flash-1214",
  "models": ["Deepseek-v4.1-flash-1214"],
  "hasDefaultKey": true
}
```

## POST /api/parse-notice

接收校园通知原文与发布日期，调用 DeepSeek 解析，返回归一化通知与待办草稿。

### 请求体

```json
{
  "content": "【通知原文】请有意参赛的同学于12月18日17:00前提交报名表……",
  "publishDate": "2026-12-10",
  "ai": {
    "provider": "deepseek",
    "apiKey": "sk-用户自己的Key",
    "model": "Deepseek-v4.1-flash-1214"
  }
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `content` | `string` | 是 | 通知原文，去除首尾空白后长度 1–20000 字符 |
| `publishDate` | `string \| null` | 是 | 通知发布日期，`YYYY-MM-DD`；没有发布日期时为 `null` |
| `ai` | `AiProviderConfig` | 是 | 用户运行时 AI 配置；`provider` 仅允许 `deepseek`；`apiKey` 0–256 字符（空字符串 = 使用服务端默认 Key）；`model` 0–128 字符（空字符串 = 使用默认模型 `Deepseek-v4.1-flash-1214`） |

### 成功响应（HTTP 200）

```json
{
  "ok": true,
  "data": {
    "notice": {
      "id": "6f1c2b7a-4d8e-4a1b-9c3d-2e5f6a7b8c90",
      "title": "大学生创新创业竞赛报名通知",
      "content": "【通知原文】……",
      "publishDate": "2026-12-10",
      "category": "竞赛活动",
      "summary": "请有意参赛的同学在规定时间内提交报名材料。",
      "parsedAt": "2026-12-14T06:10:00.000Z"
    },
    "targetAudience": "有意参赛的同学",
    "generalInformation": ["比赛地点：大学生活动中心 301"],
    "uncertainFields": [],
    "tasks": [
      {
        "id": "b2a9c4d1-7e3f-4a5b-8c6d-9e0f1a2b3c4d",
        "noticeId": "6f1c2b7a-4d8e-4a1b-9c3d-2e5f6a7b8c90",
        "title": "填写竞赛报名表",
        "category": "竞赛活动",
        "deadlineDate": "2026-12-18",
        "deadlineTime": "17:00",
        "priority": "high",
        "requirements": ["填写报名表"],
        "evidence": ["请于12月18日17:00前提交报名表"],
        "uncertainFields": [],
        "completed": false,
        "createdAt": "2026-12-14T06:10:00.000Z"
      }
    ]
  }
}
```

`data` 字段说明：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `notice` | `Notice` | 归一化后的通知；`id`、`parsedAt` 由服务端生成 |
| `targetAudience` | `string` | AI 提取的适用对象，供页面展示 |
| `generalInformation` | `string[]` | 非行动类的补充信息（时间、地点、主办方等） |
| `uncertainFields` | `string[]` | 通知级别的不确定字段说明 |
| `tasks` | `Task[]` | 由 `actionItems` 转换出的待办草稿，**尚未保存**；由用户确认后写入 localStorage |

> **`summary` 与 `generalInformation` 的边界**：`notice.summary` 是 1–3 句通知摘要；`generalInformation` 是无需执行、但需要知道的补充信息（地点、材料、主办方、联系方式等），每条带固定前缀。两者语义不同，不要互相替代。

### 失败响应

```json
{
  "ok": false,
  "error": {
    "code": "MODEL_OUTPUT_INVALID",
    "message": "模型返回的结构不符合约定格式",
    "details": ["deadlineDate: 日期格式必须为 YYYY-MM-DD"]
  }
}
```

| 错误码 | HTTP 状态 | 触发场景 |
| --- | --- | --- |
| `INVALID_REQUEST` | 400 | 请求体缺失、正文为空或超长、日期格式错误、AI 配置格式错误；正文含疑似 API Key/令牌时也会拒绝，不送入模型 |
| `AI_CONFIG_MISSING` | 400 | 请求未带 `ai` 配置；或 `apiKey` 为空且服务端也未配置默认 Key（`DEEPSEEK_API_KEY`） |
| `AI_PROVIDER_UNSUPPORTED` | 400 | provider 不是 `deepseek` |
| `AI_AUTH_FAILED` | 401 | API Key 无效或无权限（上游 401/403） |
| `AI_RATE_LIMITED` | 429 | 上游限流 |
| `UPSTREAM_ERROR` | 502/504 | AI 请求失败、超时或返回非 2xx |
| `EMPTY_MODEL_OUTPUT` | 502 | 模型返回空内容 |
| `MODEL_OUTPUT_INVALID` | 502 | 模型输出不是合法 JSON，或不符合 Zod Schema |
| `MODEL_OUTPUT_TRUNCATED` | 502 | 模型输出被截断（JSON 不完整） |
| `INTERNAL_ERROR` | 500 | 服务端未预期错误 |

> `details` 为可选字段，仅用于开发调试；不得包含完整通知正文、API Key 或其他敏感信息。生产环境建议只返回 `message`。

## POST /api/ai/test-connection

验证用户填写的 DeepSeek Key、模型与网络是否可用。请求体就是 `AiProviderConfig`（`apiKey`、`model` 可传空字符串以使用服务端默认）：

```json
{
  "provider": "deepseek",
  "apiKey": "sk-用户自己的Key",
  "model": "Deepseek-v4.1-flash-1214"
}
```

成功（HTTP 200）：

```json
{
  "ok": true,
  "data": {
    "provider": "deepseek",
    "model": "Deepseek-v4.1-flash-1214",
    "latencyMs": 820
  }
}
```

失败时返回统一错误体，例如：

```json
{
  "ok": false,
  "error": {
    "code": "AI_AUTH_FAILED",
    "message": "API Key 无效或没有访问权限"
  }
}
```

服务端不会返回上游原始错误体、模型输出内容或完整 API Key。响应统一带 `Cache-Control: no-store`。

## 数据结构

### Notice

```ts
type Notice = {
  id: string;
  title: string;
  content: string;
  publishDate: string | null; // YYYY-MM-DD
  category: string;
  summary: string;
  parsedAt: string; // ISO 8601 UTC
};
```

### Task

```ts
type Task = {
  id: string;
  noticeId: string;
  title: string;
  category: string;
  deadlineDate: string | null; // YYYY-MM-DD
  deadlineTime: string | null; // HH:mm
  priority: "high" | "medium" | "low";
  requirements: string[];
  evidence: string[];
  uncertainFields: string[];
  completed: boolean;
  createdAt: string; // ISO 8601 UTC
};
```

### AI 结构化输出

AI 原始输出结构（`AiNoticeParse`）位于 `types/index.ts`，后端使用 `aiNoticeParseSchema` 校验后再转换为 `Notice` / `Task[]`。

```json
{
  "noticeTitle": "大学生创新创业竞赛报名通知",
  "category": "竞赛活动",
  "targetAudience": "有意参赛的同学",
  "summary": "请有意参赛的同学在规定时间内提交报名材料。",
  "actionItems": [
    {
      "title": "填写竞赛报名表",
      "deadlineDate": "2026-12-18",
      "deadlineTime": "17:00",
      "priority": "high",
      "requirements": ["填写报名表"],
      "evidence": ["请于12月18日17:00前提交报名表"],
      "uncertainFields": []
    }
  ],
  "generalInformation": [],
  "uncertainFields": []
}
```

> **Prompt 层约定（非协议约束）**：`category` 的闭集与 `generalInformation` 的 7 个前缀由 1.3 的 Prompt 和 `tests/ai-parser.test.ts` 保证；`lib/schemas.ts` 仍按字符串/数组校验，不升级为协议 enum。若未来要升级为协议约束，需同步 `types/index.ts`、`lib/schemas.ts` 与前端筛选。

## 安全要求

- API Key 优先由用户在 `/settings` 填写，只保存在浏览器 `localStorage`；服务端只用于当次请求，不存储、不写日志、不回显。
- 可选的服务端默认 Key 只写在 `.env.local` 的 `DEEPSEEK_API_KEY`（已被 `.gitignore` 忽略），仅在请求 `apiKey` 为空时由服务端兜底使用，不写入代码/文档/测试，也不下发到浏览器；`.env.example` 只保留注释占位与超时/重试配置。
- 本期仅允许 `deepseek`，Base URL 由服务端固定，不能接受用户传入任意地址。
- `.env.local` 已被 `.gitignore` 忽略，只提交 `.env.example`。
- 服务端不得记录用户通知正文；错误日志只记录错误码与必要元数据。
- AI 相关响应统一加 `Cache-Control: no-store`。

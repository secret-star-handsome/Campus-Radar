# DeepSeek 服务基础封装

服务端统一通过 `lib/deepseek.ts` 调用 DeepSeek。该模块带有 `import "server-only"`，被客户端组件导入时会在构建阶段直接报错。

## 环境变量

在 `.env.local` 中配置（不要提交）：

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `DEEPSEEK_API_KEY` | 是 | — | DeepSeek API Key，仅服务端读取 |
| `DEEPSEEK_BASE_URL` | 否 | `https://api.deepseek.com` | OpenAI 兼容 Base URL |
| `DEEPSEEK_MODEL` | 否 | `deepseek-flash` | 模型名称 |
| `DEEPSEEK_TIMEOUT_MS` | 否 | `60000` | 单次请求超时（毫秒，≥1000） |
| `DEEPSEEK_MAX_RETRIES` | 否 | `2` | SDK 自动重试次数（≥0） |

`.env.example` 已列出全部变量。

## 使用示例

```ts
import { requestDeepSeekJson } from "@/lib/deepseek";
import { aiNoticeParseSchema } from "@/lib/schemas";
import type { AiNoticeParse } from "@/types";

const result = await requestDeepSeekJson<AiNoticeParse>(
  {
    messages: [
      {
        role: "system",
        content:
          "你是校园通知解析器。只输出 JSON，字段与格式严格遵循给定协议。",
      },
      { role: "user", content: noticeContent },
    ],
    temperature: 0.2,
    maxTokens: 4000,
  },
  aiNoticeParseSchema,
);

// result.data 已经过 Zod 校验
// result.model / result.usage / result.finishReason 可用于日志与成本统计
```

普通文本调用使用 `requestDeepSeekCompletion`；两者默认都开启 JSON Output（`response_format: { type: "json_object" }`），所以 Prompt 中必须明确要求输出 JSON。

## 错误处理

所有错误统一为 `DeepSeekError`：

```ts
import { DeepSeekError } from "@/lib/deepseek";

try {
  // ...
} catch (error) {
  if (error instanceof DeepSeekError) {
    // error.code / error.status / error.details
  }
}
```

| `DeepSeekError.code` | 含义 | 建议映射到 API 错误码 |
| --- | --- | --- |
| `CONFIG_MISSING` | 缺少 `DEEPSEEK_API_KEY` | `INTERNAL_ERROR`（500） |
| `CONFIG_INVALID` | 环境变量格式非法 | `INTERNAL_ERROR`（500） |
| `REQUEST_TIMEOUT` | 请求超时 | `UPSTREAM_ERROR`（502/504） |
| `REQUEST_ABORTED` | 请求被 AbortSignal 取消 | `UPSTREAM_ERROR`（502） |
| `UPSTREAM_ERROR` | DeepSeek 返回非 2xx 或网络错误 | `UPSTREAM_ERROR`（502） |
| `EMPTY_RESPONSE` | 模型返回空内容 | `EMPTY_MODEL_OUTPUT`（502） |
| `OUTPUT_TRUNCATED` | `finish_reason === "length"` | `MODEL_OUTPUT_TRUNCATED`（502） |
| `INVALID_JSON` | 模型输出不是合法 JSON | `MODEL_OUTPUT_INVALID`（502） |
| `SCHEMA_MISMATCH` | JSON 不符合 Zod Schema | `MODEL_OUTPUT_INVALID`（502） |

`requestDeepSeekJson` 的 `details` 只包含 Zod 的 `code/path/message`，不包含模型原文或用户通知正文。

## 安全约定

- API Key 只在服务端环境变量中；不得出现在客户端代码、响应、日志或错误信息里。
- 不记录用户通知正文；需要排查时只记录错误码、模型名、token 用量与耗时。
- 不要从客户端组件导入 `lib/deepseek.ts`；`server-only` 会阻止这种用法。
- 不要在浏览器端实例化 `OpenAI` 客户端。

## 验证方式

1. 配置 `.env.local` 后，启动 `npm run dev`。
2. 在后续的 `POST /api/parse-notice` 路由中调用 `requestDeepSeekJson`。
3. 使用一条短通知做冒烟测试，确认返回结构通过 `aiNoticeParseSchema`。

当前仓库尚未提交真实 DeepSeek Key；接入 Key 后需补一次真实模型调用记录。

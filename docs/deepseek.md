# DeepSeek 服务封装（BYOK）

服务端统一通过 `lib/deepseek.ts` 调用 DeepSeek。该模块带有 `import "server-only"`，被客户端组件导入时会在构建阶段直接报错。

本项目采用 **BYOK（Bring Your Own Key）+ 服务端默认 Key 兜底**：API Key 优先用用户在浏览器设置页填写、随请求传入的值；请求中 `apiKey` 为空时，服务端回退到 `.env.local` 的 `DEEPSEEK_API_KEY`。两种来源的 Key 都只用于当次调用，不存储、不写日志、不下发浏览器。

## 供应商与安全约束

- 本期仅支持 `deepseek`。
- Base URL 固定为 `https://aistore.hztele.com.cn/v1`（AI Store 网关，OpenAI 兼容；与 `claude-race` 命令同一接口地址与 Key），前端不能传任意地址（避免 SSRF）。
- 模型默认 `Deepseek-v4.1-flash-1214`（推理模型，返回 `reasoning_content`，`max_tokens` 需留足推理余量）；设置页留空即用默认模型。
- 用户 Key 只保存在浏览器 `localStorage`；默认 Key 只写在 `.env.local`，不写入代码、数据库、文档或测试，不返回给浏览器、不记录到日志。
- 服务端非敏感配置：`DEEPSEEK_TIMEOUT_MS`、`DEEPSEEK_MAX_RETRIES`；可选默认 Key：`DEEPSEEK_API_KEY`。

## 服务端环境变量

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `DEEPSEEK_API_KEY` | 否 | 无 | 服务端默认 Key：请求未带 `apiKey` 时兜底；与 `apiKey` 都为空时返回 `CONFIG_MISSING` |
| `DEEPSEEK_TIMEOUT_MS` | 否 | `60000` | 单次请求超时（毫秒，≥1000） |
| `DEEPSEEK_MAX_RETRIES` | 否 | `2` | SDK 自动重试次数（≥0） |

`.env.example` 只包含 `DEEPSEEK_API_KEY` 的注释占位与后两项超时/重试配置，不包含真实 Key；真实 Key 只写在已被 `.gitignore` 忽略的 `.env.local`。

## 运行时配置

```ts
type AiProviderConfig = {
  provider: "deepseek";
  apiKey: string; // 空字符串 = 使用服务端默认 Key（DEEPSEEK_API_KEY）
  model: string; // 空字符串 = 使用预设默认模型 Deepseek-v4.1-flash-1214
};
```

请求示例：

```ts
import { requestDeepSeekJson } from "@/lib/deepseek";
import { aiNoticeParseSchema } from "@/lib/schemas";
import type { AiNoticeParse, AiProviderConfig } from "@/types";

const ai: AiProviderConfig = {
  provider: "deepseek",
  apiKey: userApiKey, // 来自前端请求，仅本次使用；空字符串则回退服务端 DEEPSEEK_API_KEY
  model: "Deepseek-v4.1-flash-1214",
};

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
  ai,
);

// result.data 已经过 Zod 校验
// result.model / result.usage / result.finishReason 可用于日志与成本统计
```

普通文本调用使用 `requestDeepSeekCompletion(request, ai)`；两者默认都开启 JSON Output（`response_format: { type: "json_object" }`），Prompt 中必须明确要求输出 JSON。

## 连接测试

`POST /api/ai/test-connection` 接收 `AiProviderConfig`，调用一次最小请求验证 Key/模型（`apiKey`、`model` 可传空字符串以使用服务端默认）：

```json
{
  "provider": "deepseek",
  "apiKey": "sk-...",
  "model": "Deepseek-v4.1-flash-1214"
}
```

成功：

```json
{
  "ok": true,
  "data": { "provider": "deepseek", "model": "Deepseek-v4.1-flash-1214", "latencyMs": 820 }
}
```

测试连接给推理模型的 `max_tokens` 为 256（不会请求 JSON Output）；推理模型会先消耗 reasoning token，上限过小会得到空 content + `finish_reason=length`。

失败示例：

```json
{
  "ok": false,
  "error": { "code": "AI_AUTH_FAILED", "message": "API Key 无效或没有访问权限" }
}
```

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

| `DeepSeekError.code` | 含义 | 映射到 API 错误码 |
| --- | --- | --- |
| `CONFIG_MISSING` | 请求未带 Key 且服务端未配置 `DEEPSEEK_API_KEY` | `AI_CONFIG_MISSING`（400） |
| `CONFIG_INVALID` | 服务端数值/配置非法 | `INTERNAL_ERROR`（500） |
| `PROVIDER_UNSUPPORTED` | 非 deepseek 供应商 | `AI_PROVIDER_UNSUPPORTED`（400） |
| `AUTH_FAILED` | Key 无效或无权限（401/403） | `AI_AUTH_FAILED`（401） |
| `RATE_LIMITED` | 上游限流（429） | `AI_RATE_LIMITED`（429） |
| `REQUEST_TIMEOUT` | 请求超时 | `UPSTREAM_ERROR`（504） |
| `REQUEST_ABORTED` | 请求被取消 | `UPSTREAM_ERROR`（502） |
| `UPSTREAM_ERROR` | 其他上游/网络错误 | `UPSTREAM_ERROR`（502） |
| `EMPTY_RESPONSE` | 模型返回空内容 | `EMPTY_MODEL_OUTPUT`（502） |
| `OUTPUT_TRUNCATED` | `finish_reason === "length"` | `MODEL_OUTPUT_TRUNCATED`（502） |
| `INVALID_JSON` | 输出不是合法 JSON | `MODEL_OUTPUT_INVALID`（502） |
| `SCHEMA_MISMATCH` | JSON 不符合 Zod Schema | `MODEL_OUTPUT_INVALID`（502） |

`requestDeepSeekJson` 的 `details` 只包含 Zod 的 `code/path/message`，不包含模型原文、用户通知正文或 API Key。

## 日志与脱敏

- 不记录请求体、通知正文、完整 Key。
- 如必须排查，只记录：错误码、provider、model、token 用量、耗时。
- 不要在浏览器控制台打印 `AiProviderConfig` 对象。
- API 响应统一加 `Cache-Control: no-store`。

## 验证方式

1. `npm run lint`、`npm run build`。
2. `npm test`：本地 mock OpenAI 兼容服务验证连接接口（缺 Key、非 deepseek、401、429、500、Key 不泄漏）与解析接口（多任务、null 日期、空输出、截断、非法 JSON、Schema 不匹配、凭据拦截）。
3. 启动 `npm run dev`：`GET /api/ai/defaults` 确认 `hasDefaultKey`；进入 `/settings`，Key 留空直接点「测试连接」（走服务端默认 Key）或填写自己的 Key 后测试。
4. 测试成功后，在解析页发起一次短通知解析，确认返回通过 `aiNoticeParseSchema`。
5. 检查浏览器 Network、服务端日志、响应体均不包含完整 Key。

当前仓库不包含任何真实 Key；真实调用走 `.env.local` 的服务端默认 Key（未配置时需用户在设置页填写自己的 Key）。

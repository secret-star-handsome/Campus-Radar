# DeepSeek 服务封装（BYOK）

服务端统一通过 `lib/deepseek.ts` 调用 DeepSeek。该模块带有 `import "server-only"`，被客户端组件导入时会在构建阶段直接报错。

本项目采用 **BYOK（Bring Your Own Key）**：API Key 由用户在浏览器设置页填写，随请求传入服务端；服务端只用于当次调用，不存储、不写日志。

## 供应商与安全约束

- 本期仅支持 `deepseek`。
- Base URL 固定为 `https://api.deepseek.com`，前端不能传任意地址（避免 SSRF）。
- 模型默认 `deepseek-flash`，用户可在设置页改为 `deepseek-chat` / `deepseek-reasoner`。
- API Key 不写入 `.env`、不写入数据库、不返回给浏览器、不记录到日志。
- 服务端只保留非敏感配置：`DEEPSEEK_TIMEOUT_MS`、`DEEPSEEK_MAX_RETRIES`。

## 服务端环境变量

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `DEEPSEEK_TIMEOUT_MS` | 否 | `60000` | 单次请求超时（毫秒，≥1000） |
| `DEEPSEEK_MAX_RETRIES` | 否 | `2` | SDK 自动重试次数（≥0） |

`.env.example` 只包含这两项，不包含 API Key。

## 运行时配置

```ts
type AiProviderConfig = {
  provider: "deepseek";
  apiKey: string;
  model: string;
};
```

请求示例：

```ts
import { requestDeepSeekJson } from "@/lib/deepseek";
import { aiNoticeParseSchema } from "@/lib/schemas";
import type { AiNoticeParse, AiProviderConfig } from "@/types";

const ai: AiProviderConfig = {
  provider: "deepseek",
  apiKey: userApiKey, // 来自前端请求，仅本次使用
  model: "deepseek-flash",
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

`POST /api/ai/test-connection` 接收 `AiProviderConfig`，调用一次最小请求验证 Key/模型：

```json
{
  "provider": "deepseek",
  "apiKey": "sk-...",
  "model": "deepseek-flash"
}
```

成功：

```json
{
  "ok": true,
  "data": { "provider": "deepseek", "model": "deepseek-flash", "latencyMs": 820 }
}
```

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
| `CONFIG_MISSING` | 缺少 API Key | `AI_CONFIG_MISSING`（400） |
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
3. 启动 `npm run dev`，进入 `/settings` 填写 Key，点击「测试连接」。
4. 测试成功后，在解析页发起一次短通知解析，确认返回通过 `aiNoticeParseSchema`。
5. 检查浏览器 Network、服务端日志、响应体均不包含完整 Key。

当前仓库不包含任何真实 DeepSeek Key；真实调用需要用户自行在设置页填写。

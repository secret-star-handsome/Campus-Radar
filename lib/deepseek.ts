import "server-only";

import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { z } from "zod";

import {
  getAiProviderPreset,
  isSupportedAiProvider,
  normalizeAiProviderConfig,
} from "@/lib/ai-providers";
import type { AiProviderConfig } from "@/types";

/**
 * DeepSeek 服务端封装（BYOK）。
 *
 * 安全约定：
 * - 本模块只能被服务端代码导入（server-only 会在客户端构建时直接报错）。
 * - API Key 优先用用户在浏览器填写、随请求传入的值；请求未带 Key 时回退到
 *   服务端 `.env.local` 的 `DEEPSEEK_API_KEY`（默认 Key 只存在于环境变量，不写进代码/仓库）。
 * - 无论哪种来源，Key 都只用于当次调用，不存储、不写日志、不回显。
 * - Base URL 由供应商预设固定，不接受用户传入任意地址。
 * - 不记录用户通知正文。
 */

export const DEEPSEEK_DEFAULTS = {
  timeoutMs: 60_000,
  maxRetries: 2,
  temperature: 0.2,
} as const;

export const DEEPSEEK_ERROR_CODES = [
  "CONFIG_MISSING",
  "CONFIG_INVALID",
  "PROVIDER_UNSUPPORTED",
  "AUTH_FAILED",
  "RATE_LIMITED",
  "REQUEST_TIMEOUT",
  "REQUEST_ABORTED",
  "UPSTREAM_ERROR",
  "EMPTY_RESPONSE",
  "OUTPUT_TRUNCATED",
  "INVALID_JSON",
  "SCHEMA_MISMATCH",
] as const;

export type DeepSeekErrorCode = (typeof DEEPSEEK_ERROR_CODES)[number];

export class DeepSeekError extends Error {
  readonly code: DeepSeekErrorCode;
  readonly status?: number;
  readonly details?: unknown;
  readonly originalError?: unknown;

  constructor(
    code: DeepSeekErrorCode,
    message: string,
    options: {
      status?: number;
      details?: unknown;
      originalError?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "DeepSeekError";
    this.code = code;
    this.status = options.status;
    this.details = options.details;
    this.originalError = options.originalError;
  }
}

export type DeepSeekConfig = {
  provider: AiProviderConfig["provider"];
  apiKey: string;
  baseURL: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
};

export type DeepSeekMessage = ChatCompletionMessageParam;

export type DeepSeekCompletionRequest = {
  messages: DeepSeekMessage[];
  temperature?: number;
  maxTokens?: number;
  /** 默认开启 JSON Output；传 false 可关闭。 */
  jsonMode?: boolean;
  signal?: AbortSignal;
};

export type DeepSeekUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

export type DeepSeekCompletion = {
  content: string;
  model: string;
  finishReason: string | null;
  usage: DeepSeekUsage | null;
};

export type DeepSeekJsonResult<T> = DeepSeekCompletion & {
  data: T;
};

function readIntegerEnv(name: string, fallback: number, min: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;

  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new DeepSeekError(
      "CONFIG_INVALID",
      `${name} 必须是大于等于 ${min} 的整数`,
    );
  }
  return value;
}

/**
 * 把用户传入的 AI 配置解析成服务端调用配置。
 * Provider 只允许预设中的值；Base URL 固定；
 * 请求未带 Key 时回退到服务端环境变量 DEEPSEEK_API_KEY，两处都没有才抛出 CONFIG_MISSING。
 */
export function resolveDeepSeekConfig(
  input: AiProviderConfig,
): DeepSeekConfig {
  if (!isSupportedAiProvider(input.provider)) {
    throw new DeepSeekError(
      "PROVIDER_UNSUPPORTED",
      "暂不支持该 AI 供应商，本期仅支持 DeepSeek",
    );
  }

  const normalized = normalizeAiProviderConfig(input);
  const apiKey =
    normalized.apiKey || process.env.DEEPSEEK_API_KEY?.trim() || "";
  if (!apiKey) {
    throw new DeepSeekError(
      "CONFIG_MISSING",
      "缺少 API Key，请先在设置页填写",
    );
  }

  const preset = getAiProviderPreset(normalized.provider);

  return {
    provider: normalized.provider,
    apiKey,
    baseURL: preset.baseURL,
    model: normalized.model,
    timeoutMs: readIntegerEnv(
      "DEEPSEEK_TIMEOUT_MS",
      DEEPSEEK_DEFAULTS.timeoutMs,
      1_000,
    ),
    maxRetries: readIntegerEnv(
      "DEEPSEEK_MAX_RETRIES",
      DEEPSEEK_DEFAULTS.maxRetries,
      0,
    ),
  };
}

/** 创建 OpenAI 兼容客户端。不要把这个客户端或 apiKey 传给客户端组件。 */
export function createDeepSeekClient(config: DeepSeekConfig): OpenAI {
  return new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    timeout: config.timeoutMs,
    maxRetries: config.maxRetries,
  });
}

function toDeepSeekError(error: unknown): DeepSeekError {
  if (error instanceof DeepSeekError) return error;

  if (error instanceof OpenAI.APIUserAbortError) {
    return new DeepSeekError("REQUEST_ABORTED", "AI 请求已取消", {
      originalError: error,
    });
  }

  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new DeepSeekError("REQUEST_TIMEOUT", "AI 请求超时", {
      originalError: error,
    });
  }

  if (
    error instanceof OpenAI.AuthenticationError ||
    error instanceof OpenAI.PermissionDeniedError
  ) {
    return new DeepSeekError("AUTH_FAILED", "API Key 无效或没有访问权限", {
      status: error.status,
      originalError: error,
    });
  }

  if (error instanceof OpenAI.RateLimitError) {
    return new DeepSeekError("RATE_LIMITED", "AI 请求过于频繁，请稍后再试", {
      status: error.status,
      originalError: error,
    });
  }

  if (error instanceof OpenAI.APIError) {
    const status = typeof error.status === "number" ? error.status : undefined;
    return new DeepSeekError(
      "UPSTREAM_ERROR",
      status ? `AI 请求失败（HTTP ${status}）` : "AI 请求失败",
      { status, originalError: error },
    );
  }

  return new DeepSeekError("UPSTREAM_ERROR", "调用 AI 服务时发生未知错误", {
    originalError: error,
  });
}

/**
 * 发起一次 Chat Completions 调用，返回文本、模型名、结束原因与 token 用量。
 * 默认开启 JSON Output（response_format: json_object），此时 Prompt 中必须明确要求输出 JSON。
 */
export async function requestDeepSeekCompletion(
  request: DeepSeekCompletionRequest,
  aiConfig: AiProviderConfig,
): Promise<DeepSeekCompletion> {
  const config = resolveDeepSeekConfig(aiConfig);
  const client = createDeepSeekClient(config);

  try {
    const completion = await client.chat.completions.create(
      {
        model: config.model,
        messages: request.messages,
        temperature: request.temperature ?? DEEPSEEK_DEFAULTS.temperature,
        ...(request.maxTokens === undefined
          ? {}
          : { max_tokens: request.maxTokens }),
        ...(request.jsonMode === false
          ? {}
          : { response_format: { type: "json_object" as const } }),
      },
      { signal: request.signal },
    );

    const choice = completion.choices[0];
    const content = choice?.message?.content?.trim() ?? "";

    if (!content) {
      throw new DeepSeekError("EMPTY_RESPONSE", "模型返回空内容");
    }

    if (choice?.finish_reason === "length") {
      throw new DeepSeekError(
        "OUTPUT_TRUNCATED",
        "模型输出达到长度上限，结果可能被截断",
      );
    }

    const usage = completion.usage
      ? {
          promptTokens: completion.usage.prompt_tokens,
          completionTokens: completion.usage.completion_tokens,
          totalTokens: completion.usage.total_tokens,
        }
      : null;

    return {
      content,
      model: completion.model,
      finishReason: choice?.finish_reason ?? null,
      usage,
    };
  } catch (error) {
    throw toDeepSeekError(error);
  }
}

/**
 * 发起 JSON Output 调用，并用传入的 Zod Schema 校验结果。
 * 解析或校验失败时抛出 INVALID_JSON / SCHEMA_MISMATCH。
 */
export async function requestDeepSeekJson<T>(
  request: Omit<DeepSeekCompletionRequest, "jsonMode">,
  schema: z.ZodType<T>,
  aiConfig: AiProviderConfig,
): Promise<DeepSeekJsonResult<T>> {
  const completion = await requestDeepSeekCompletion(
    { ...request, jsonMode: true },
    aiConfig,
  );

  let parsed: unknown;
  try {
    parsed = JSON.parse(completion.content);
  } catch (error) {
    throw new DeepSeekError("INVALID_JSON", "模型输出不是合法 JSON", {
      originalError: error,
      details: { contentLength: completion.content.length },
    });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new DeepSeekError("SCHEMA_MISMATCH", "模型输出不符合预期结构", {
      details: result.error.issues.map(({ code, path, message }) => ({
        code,
        path,
        message,
      })),
    });
  }

  return { ...completion, data: result.data };
}

/**
 * 最小连通性测试：发一条很短的用户消息，确认 Key、模型与网络可用。
 * 不返回模型输出内容，只返回模型名与耗时。
 */
export async function testDeepSeekConnection(
  aiConfig: AiProviderConfig,
): Promise<{ model: string; latencyMs: number }> {
  const config = resolveDeepSeekConfig(aiConfig);
  const startedAt = Date.now();

  await requestDeepSeekCompletion(
    {
      messages: [{ role: "user", content: "ping" }],
      // 推理模型（如 Deepseek-v4.1-flash-1214）会先消耗 reasoning token，
      // 上限过小会得到空 content + finish_reason=length，这里留足余量。
      maxTokens: 256,
      temperature: 0,
      jsonMode: false,
    },
    aiConfig,
  );

  return {
    model: config.model,
    latencyMs: Date.now() - startedAt,
  };
}

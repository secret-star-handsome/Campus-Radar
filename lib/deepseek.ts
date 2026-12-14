import "server-only";

import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { z } from "zod";

/**
 * DeepSeek 服务端封装。
 *
 * 安全约定：
 * - 本模块只能被服务端代码导入（server-only 会在客户端构建时直接报错）。
 * - API Key 只从服务端环境变量读取，不写入日志、不返回给浏览器。
 * - 不记录用户通知正文。
 */

export const DEEPSEEK_DEFAULTS = {
  baseURL: "https://api.deepseek.com",
  model: "deepseek-flash",
  timeoutMs: 60_000,
  maxRetries: 2,
  temperature: 0.2,
} as const;

export const DEEPSEEK_ERROR_CODES = [
  "CONFIG_MISSING",
  "CONFIG_INVALID",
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

function assertHttpURL(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
  } catch {
    throw new DeepSeekError(
      "CONFIG_INVALID",
      "DEEPSEEK_BASE_URL 必须是合法的 http(s) 地址",
    );
  }
  return value;
}

/** 当前进程是否已配置 API Key（用于健康检查，不读取或返回 Key 本身）。 */
export function isDeepSeekConfigured(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim());
}

/**
 * 读取并校验 DeepSeek 环境变量。
 * 缺少 Key 时抛出 CONFIG_MISSING；数值或 URL 非法时抛出 CONFIG_INVALID。
 */
export function getDeepSeekConfig(): DeepSeekConfig {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) {
    throw new DeepSeekError(
      "CONFIG_MISSING",
      "缺少 DEEPSEEK_API_KEY，请在 .env.local 中配置后重启服务",
    );
  }

  const baseURL = assertHttpURL(
    process.env.DEEPSEEK_BASE_URL?.trim() || DEEPSEEK_DEFAULTS.baseURL,
  );
  const model = process.env.DEEPSEEK_MODEL?.trim() || DEEPSEEK_DEFAULTS.model;
  const timeoutMs = readIntegerEnv(
    "DEEPSEEK_TIMEOUT_MS",
    DEEPSEEK_DEFAULTS.timeoutMs,
    1_000,
  );
  const maxRetries = readIntegerEnv(
    "DEEPSEEK_MAX_RETRIES",
    DEEPSEEK_DEFAULTS.maxRetries,
    0,
  );

  return { apiKey, baseURL, model, timeoutMs, maxRetries };
}

/** 创建 OpenAI 兼容客户端。不要把这个客户端或 apiKey 传给客户端组件。 */
export function createDeepSeekClient(
  config: DeepSeekConfig = getDeepSeekConfig(),
): OpenAI {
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
    return new DeepSeekError("REQUEST_ABORTED", "DeepSeek 请求已取消", {
      originalError: error,
    });
  }

  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new DeepSeekError("REQUEST_TIMEOUT", "DeepSeek 请求超时", {
      originalError: error,
    });
  }

  if (error instanceof OpenAI.APIError) {
    const status = typeof error.status === "number" ? error.status : undefined;
    return new DeepSeekError(
      "UPSTREAM_ERROR",
      status ? `DeepSeek 请求失败（HTTP ${status}）` : "DeepSeek 请求失败",
      { status, originalError: error },
    );
  }

  return new DeepSeekError("UPSTREAM_ERROR", "调用 DeepSeek 时发生未知错误", {
    originalError: error,
  });
}

/**
 * 发起一次 Chat Completions 调用，返回文本、模型名、结束原因与 token 用量。
 * 默认开启 JSON Output（response_format: json_object），此时 Prompt 中必须明确要求输出 JSON。
 */
export async function requestDeepSeekCompletion(
  request: DeepSeekCompletionRequest,
): Promise<DeepSeekCompletion> {
  const config = getDeepSeekConfig();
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
): Promise<DeepSeekJsonResult<T>> {
  const completion = await requestDeepSeekCompletion({
    ...request,
    jsonMode: true,
  });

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

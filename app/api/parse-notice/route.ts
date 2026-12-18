import { NextResponse } from "next/server";

import { PromptCredentialError } from "@/lib/ai-prompt";
import { parseNoticeWithAi } from "@/lib/ai-parser";
import { isSupportedAiProvider } from "@/lib/ai-providers";
import { DeepSeekError } from "@/lib/deepseek";
import { parseNoticeRequestSchema } from "@/lib/schemas";
import type { ApiErrorCode, ParseNoticeResponse } from "@/types";

function json(body: ParseNoticeResponse, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function mapDeepSeekError(error: DeepSeekError): {
  status: number;
  code: ApiErrorCode;
  message: string;
} {
  switch (error.code) {
    case "CONFIG_MISSING":
      return {
        status: 400,
        code: "AI_CONFIG_MISSING",
        message: "请先在设置页填写 API Key",
      };
    case "PROVIDER_UNSUPPORTED":
      return {
        status: 400,
        code: "AI_PROVIDER_UNSUPPORTED",
        message: "暂不支持该 AI 供应商，本期仅支持 DeepSeek",
      };
    case "AUTH_FAILED":
      return {
        status: 401,
        code: "AI_AUTH_FAILED",
        message: "API Key 无效或没有访问权限",
      };
    case "RATE_LIMITED":
      return {
        status: 429,
        code: "AI_RATE_LIMITED",
        message: "AI 请求过于频繁，请稍后再试",
      };
    case "REQUEST_TIMEOUT":
      return {
        status: 504,
        code: "UPSTREAM_ERROR",
        message: "AI 服务请求超时",
      };
    case "EMPTY_RESPONSE":
      return {
        status: 502,
        code: "EMPTY_MODEL_OUTPUT",
        message: "模型返回空内容，请重试",
      };
    case "OUTPUT_TRUNCATED":
      return {
        status: 502,
        code: "MODEL_OUTPUT_TRUNCATED",
        message: "模型输出被截断，请缩短通知或重试",
      };
    case "INVALID_JSON":
    case "SCHEMA_MISMATCH":
      return {
        status: 502,
        code: "MODEL_OUTPUT_INVALID",
        message: "模型返回的结构不符合约定格式，请重试",
      };
    default:
      return {
        status: 502,
        code: "UPSTREAM_ERROR",
        message: "AI 服务暂时不可用，请稍后重试",
      };
  }
}

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json(
      {
        ok: false,
        error: { code: "INVALID_REQUEST", message: "请求体必须是 JSON" },
      },
      400,
    );
  }

  if (typeof raw === "object" && raw !== null) {
    const candidate = raw as {
      ai?: unknown;
    };

    if (candidate.ai === undefined || candidate.ai === null) {
      return json(
        {
          ok: false,
          error: {
            code: "AI_CONFIG_MISSING",
            message: "请先在设置页填写 API Key",
          },
        },
        400,
      );
    }

    if (typeof candidate.ai === "object") {
      const ai = candidate.ai as {
        provider?: unknown;
        apiKey?: unknown;
      };

      if (
        typeof ai.provider === "string" &&
        !isSupportedAiProvider(ai.provider)
      ) {
        return json(
          {
            ok: false,
            error: {
              code: "AI_PROVIDER_UNSUPPORTED",
              message: "暂不支持该 AI 供应商，本期仅支持 DeepSeek",
            },
          },
          400,
        );
      }

      if (
        typeof ai.apiKey !== "string" ||
        ai.apiKey.trim().length === 0
      ) {
        return json(
          {
            ok: false,
            error: {
              code: "AI_CONFIG_MISSING",
              message: "请先在设置页填写 API Key",
            },
          },
          400,
        );
      }
    }
  }

  const parsed = parseNoticeRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return json(
      {
        ok: false,
        error: {
          code: "INVALID_REQUEST",
          message: "请求格式不正确",
          details: parsed.error.issues.map(({ code, path, message }) => ({
            code,
            path,
            message,
          })),
        },
      },
      400,
    );
  }

  try {
    // 统一走 parseNoticeWithAi（内部 = buildNoticeParseUserMessage + requestDeepSeekJson
    // + schema 校验 + normalizeNoticeParse），避免 route 与 2.2 两套调用漂移。
    const result = await parseNoticeWithAi({
      content: parsed.data.content,
      publishDate: parsed.data.publishDate,
      ai: parsed.data.ai,
    });

    if (result.meta.warnings.length > 0) {
      console.warn(
        "[parse-notice] normalized",
        JSON.stringify({ count: result.meta.warnings.length }),
      );
    }

    return json({ ok: true, data: result.data });
  } catch (error) {
    if (error instanceof PromptCredentialError) {
      return json(
        {
          ok: false,
          error: {
            code: "INVALID_REQUEST",
            message:
              "通知原文包含疑似 API Key/令牌，请移除后重试",
          },
        },
        400,
      );
    }

    if (error instanceof DeepSeekError) {
      const mapped = mapDeepSeekError(error);
      return json(
        {
          ok: false,
          error: { code: mapped.code, message: mapped.message },
        },
        mapped.status,
      );
    }

    return json(
      {
        ok: false,
        error: { code: "INTERNAL_ERROR", message: "解析失败，请稍后重试" },
      },
      500,
    );
  }
}

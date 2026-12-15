import { NextResponse } from "next/server";

import { isSupportedAiProvider } from "@/lib/ai-providers";
import { DeepSeekError, testDeepSeekConnection } from "@/lib/deepseek";
import { testConnectionRequestSchema } from "@/lib/schemas";
import type { ApiErrorCode, TestConnectionResponse } from "@/types";

function json(body: TestConnectionResponse, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function mapError(error: DeepSeekError): {
  status: number;
  code: ApiErrorCode;
  message: string;
} {
  switch (error.code) {
    case "CONFIG_MISSING":
      return {
        status: 400,
        code: "AI_CONFIG_MISSING",
        message: error.message,
      };
    case "PROVIDER_UNSUPPORTED":
      return {
        status: 400,
        code: "AI_PROVIDER_UNSUPPORTED",
        message: error.message,
      };
    case "AUTH_FAILED":
      return {
        status: 401,
        code: "AI_AUTH_FAILED",
        message: error.message,
      };
    case "RATE_LIMITED":
      return {
        status: 429,
        code: "AI_RATE_LIMITED",
        message: error.message,
      };
    case "REQUEST_TIMEOUT":
      return {
        status: 504,
        code: "UPSTREAM_ERROR",
        message: "AI 服务请求超时",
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
    const candidate = raw as { provider?: unknown; apiKey?: unknown };

    if (
      typeof candidate.provider === "string" &&
      !isSupportedAiProvider(candidate.provider)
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
      typeof candidate.apiKey !== "string" ||
      candidate.apiKey.trim().length === 0
    ) {
      return json(
        {
          ok: false,
          error: { code: "AI_CONFIG_MISSING", message: "请先填写 API Key" },
        },
        400,
      );
    }
  }

  const parsed = testConnectionRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return json(
      {
        ok: false,
        error: {
          code: "INVALID_REQUEST",
          message: "AI 配置格式不正确",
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
    const result = await testDeepSeekConnection(parsed.data);
    return json({
      ok: true,
      data: {
        provider: parsed.data.provider,
        model: result.model,
        latencyMs: result.latencyMs,
      },
    });
  } catch (error) {
    if (error instanceof DeepSeekError) {
      const mapped = mapError(error);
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
        error: { code: "INTERNAL_ERROR", message: "连接测试失败" },
      },
      500,
    );
  }
}

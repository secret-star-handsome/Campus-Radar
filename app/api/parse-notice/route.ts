import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import {
  NOTICE_PARSE_SYSTEM_PROMPT,
  PromptCredentialError,
  buildNoticeParseUserMessage,
} from "@/lib/ai-prompt";
import { isSupportedAiProvider } from "@/lib/ai-providers";
import { DeepSeekError, requestDeepSeekJson } from "@/lib/deepseek";
import { aiNoticeParseSchema, parseNoticeRequestSchema } from "@/lib/schemas";
import type {
  AiNoticeParse,
  ApiErrorCode,
  ParseNoticeData,
  ParseNoticeResponse,
  Task,
} from "@/types";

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

function toTasks(
  ai: AiNoticeParse,
  noticeId: string,
  createdAt: string,
): Task[] {
  return ai.actionItems.map((item) => ({
    id: randomUUID(),
    noticeId,
    title: item.title,
    category: ai.category,
    deadlineDate: item.deadlineDate,
    deadlineTime: item.deadlineTime,
    priority: item.priority,
    requirements: item.requirements,
    evidence: item.evidence,
    uncertainFields: item.uncertainFields,
    completed: false,
    createdAt,
  }));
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
    const userMessage = buildNoticeParseUserMessage({
      content: parsed.data.content,
      publishDate: parsed.data.publishDate,
    });

    const result = await requestDeepSeekJson<AiNoticeParse>(
      {
        messages: [
          { role: "system", content: NOTICE_PARSE_SYSTEM_PROMPT },
          { role: "user", content: userMessage },
        ],
        temperature: 0.2,
        maxTokens: 8000,
      },
      aiNoticeParseSchema,
      parsed.data.ai,
    );

    const now = new Date().toISOString();
    const noticeId = randomUUID();

    const data: ParseNoticeData = {
      notice: {
        id: noticeId,
        title: result.data.noticeTitle,
        content: parsed.data.content,
        publishDate: parsed.data.publishDate,
        category: result.data.category,
        summary: result.data.summary,
        parsedAt: now,
      },
      targetAudience: result.data.targetAudience,
      generalInformation: result.data.generalInformation,
      uncertainFields: result.data.uncertainFields,
      tasks: toTasks(result.data, noticeId, now),
    };

    return json({ ok: true, data });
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

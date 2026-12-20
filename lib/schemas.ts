import { z } from "zod";

import {
  AI_PROVIDERS,
  API_ERROR_CODES,
  NOTICE_CONTENT_MAX_LENGTH,
  PRIORITIES,
  type AiActionItem,
  type AiNoticeParse,
  type AiProviderConfig,
  type ApiErrorBody,
  type Notice,
  type ParseNoticeData,
  type ParseNoticeRequest,
  type ParseNoticeResponse,
  type Task,
  type TestConnectionData,
  type TestConnectionRequest,
  type TestConnectionResponse,
} from "@/types";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_ONLY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** 校验 YYYY-MM-DD 是否为真实存在的日历日期（拒绝 2026-02-30 这类值）。 */
function isRealCalendarDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** 仅日期：YYYY-MM-DD，且必须是真实日期。 */
export const dateOnlySchema = z
  .string()
  .regex(DATE_ONLY_PATTERN, "日期格式必须为 YYYY-MM-DD")
  .refine(isRealCalendarDate, "日期不存在");

/** 仅时间：HH:mm（24 小时制）。 */
export const timeOnlySchema = z
  .string()
  .regex(TIME_ONLY_PATTERN, "时间格式必须为 HH:mm（24 小时制）");

/** ISO 8601 UTC 时间戳。 */
export const isoDateTimeSchema = z
  .string()
  .regex(ISO_DATE_TIME_PATTERN, "时间戳必须为 ISO 8601 UTC 格式");

/** 任务优先级。 */
export const prioritySchema = z.enum(PRIORITIES);

/** API 错误码。 */
export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);

/** 通知。 */
export const noticeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  content: z.string().min(1),
  publishDate: dateOnlySchema.nullable(),
  category: z.string().min(1),
  summary: z.string(),
  parsedAt: isoDateTimeSchema,
}) satisfies z.ZodType<Notice>;

/** 待办任务。一条通知可以对应多个 Task。 */
export const taskSchema = z.object({
  id: z.string().min(1),
  noticeId: z.string().min(1),
  title: z.string().min(1),
  category: z.string().min(1),
  deadlineDate: dateOnlySchema.nullable(),
  deadlineTime: timeOnlySchema.nullable(),
  priority: prioritySchema,
  requirements: z.array(z.string()),
  evidence: z.array(z.string()),
  uncertainFields: z.array(z.string()),
  completed: z.boolean(),
  createdAt: isoDateTimeSchema,
}) satisfies z.ZodType<Task>;

/** AI 解析出的单条行动事项。缺失的数组按空数组容错。 */
export const aiActionItemSchema = z.object({
  title: z.string().min(1),
  deadlineDate: dateOnlySchema.nullable(),
  deadlineTime: timeOnlySchema.nullable(),
  priority: prioritySchema,
  requirements: z.array(z.string()).default([]),
  evidence: z.array(z.string()).default([]),
  uncertainFields: z.array(z.string()).default([]),
}) satisfies z.ZodType<AiActionItem>;

/** AI 结构化输出。 */
export const aiNoticeParseSchema = z.object({
  noticeTitle: z.string().min(1),
  category: z.string().min(1),
  targetAudience: z.string(),
  summary: z.string(),
  actionItems: z.array(aiActionItemSchema).default([]),
  generalInformation: z.array(z.string()).default([]),
  uncertainFields: z.array(z.string()).default([]),
}) satisfies z.ZodType<AiNoticeParse>;

/** 运行时 AI 供应商配置（Key 由用户提供，仅用于当次请求）。 */
export const aiProviderConfigSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  apiKey: z
    .string()
    .trim()
    .min(8, "API Key 至少 8 个字符")
    .max(256, "API Key 过长"),
  model: z
    .string()
    .trim()
    .min(1, "模型名称不能为空")
    .max(128, "模型名称过长"),
}) satisfies z.ZodType<AiProviderConfig>;

/**
 * 请求侧 AI 配置：允许空 apiKey / 空 model。
 * - apiKey 为空 → 服务端回退到 .env.local 的 DEEPSEEK_API_KEY（仍为空则 CONFIG_MISSING）。
 * - model 为空 → 回退到供应商预设默认模型。
 * 本地保存的设置仍使用上面的严格 aiProviderConfigSchema。
 */
export const aiRequestConfigSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  apiKey: z.string().trim().max(256, "API Key 过长"),
  model: z.string().trim().max(128, "模型名称过长"),
}) satisfies z.ZodType<AiProviderConfig>;

/** POST /api/parse-notice 请求体。 */
export const parseNoticeRequestSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, "通知内容不能为空")
    .max(
      NOTICE_CONTENT_MAX_LENGTH,
      `通知内容不能超过 ${NOTICE_CONTENT_MAX_LENGTH} 字`,
    ),
  publishDate: dateOnlySchema.nullable(),
  ai: aiRequestConfigSchema,
}) satisfies z.ZodType<ParseNoticeRequest>;

/** POST /api/parse-notice 成功响应数据。 */
export const parseNoticeDataSchema = z.object({
  notice: noticeSchema,
  targetAudience: z.string(),
  generalInformation: z.array(z.string()),
  uncertainFields: z.array(z.string()),
  tasks: z.array(taskSchema),
}) satisfies z.ZodType<ParseNoticeData>;

/** 统一错误体。 */
export const apiErrorSchema = z.object({
  code: apiErrorCodeSchema,
  message: z.string().min(1),
  details: z.unknown().optional(),
}) satisfies z.ZodType<ApiErrorBody>;

/** 统一成功响应。 */
export const parseNoticeSuccessSchema = z.object({
  ok: z.literal(true),
  data: parseNoticeDataSchema,
});

/** 统一失败响应。 */
export const parseNoticeFailureSchema = z.object({
  ok: z.literal(false),
  error: apiErrorSchema,
});

/** POST /api/parse-notice 响应。 */
export const parseNoticeResponseSchema = z.discriminatedUnion("ok", [
  parseNoticeSuccessSchema,
  parseNoticeFailureSchema,
]) satisfies z.ZodType<ParseNoticeResponse>;

/** POST /api/ai/test-connection 请求体。 */
export const testConnectionRequestSchema =
  aiRequestConfigSchema satisfies z.ZodType<TestConnectionRequest>;

/** POST /api/ai/test-connection 成功数据。 */
export const testConnectionDataSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  model: z.string().min(1),
  latencyMs: z.number().nonnegative(),
}) satisfies z.ZodType<TestConnectionData>;

/** POST /api/ai/test-connection 成功响应。 */
export const testConnectionSuccessSchema = z.object({
  ok: z.literal(true),
  data: testConnectionDataSchema,
});

/** POST /api/ai/test-connection 失败响应。 */
export const testConnectionFailureSchema = z.object({
  ok: z.literal(false),
  error: apiErrorSchema,
});

/** POST /api/ai/test-connection 响应。 */
export const testConnectionResponseSchema = z.discriminatedUnion("ok", [
  testConnectionSuccessSchema,
  testConnectionFailureSchema,
]) satisfies z.ZodType<TestConnectionResponse>;

/** 将 ZodError 转为便于记录和返回给调用方的单行文本。 */
export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "root";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

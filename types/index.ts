/**
 * 校园雷达 · 统一数据协议
 *
 * 本文件是 A（后端与整合）、B（AI 解析）、C（前端）共同遵守的唯一类型来源。
 * 运行时校验以 lib/schemas.ts 中的 Zod Schema 为准；两者必须保持同步。
 *
 * 约定：
 * - 日期：YYYY-MM-DD，缺失时使用 null，禁止编造。
 * - 时间：HH:mm（24 小时制），缺失时使用 null，禁止编造。
 * - 时间戳：ISO 8601 UTC，例如 2026-12-14T06:10:00.000Z。
 * - 一条通知可以产生多个 Task。
 */

/** 仅日期字符串，格式 YYYY-MM-DD。 */
export type DateOnly = string;

/** 仅时间字符串，格式 HH:mm。 */
export type TimeOnly = string;

/** ISO 8601 UTC 时间戳。 */
export type IsoDateTime = string;

/** 任务优先级。 */
export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** API 错误码。 */
export const API_ERROR_CODES = [
  "INVALID_REQUEST",
  "UPSTREAM_ERROR",
  "EMPTY_MODEL_OUTPUT",
  "MODEL_OUTPUT_INVALID",
  "MODEL_OUTPUT_TRUNCATED",
  "INTERNAL_ERROR",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** 通知正文最大长度（字符数）。 */
export const NOTICE_CONTENT_MAX_LENGTH = 20_000;

/** 通知。 */
export type Notice = {
  id: string;
  title: string;
  content: string;
  publishDate: DateOnly | null;
  category: string;
  summary: string;
  parsedAt: IsoDateTime;
};

/** 待办任务。一条通知可以对应多个 Task。 */
export type Task = {
  id: string;
  noticeId: string;
  title: string;
  category: string;
  deadlineDate: DateOnly | null;
  deadlineTime: TimeOnly | null;
  priority: Priority;
  requirements: string[];
  evidence: string[];
  uncertainFields: string[];
  completed: boolean;
  createdAt: IsoDateTime;
};

/** AI 解析出的单条行动事项。 */
export type AiActionItem = {
  title: string;
  deadlineDate: DateOnly | null;
  deadlineTime: TimeOnly | null;
  priority: Priority;
  requirements: string[];
  evidence: string[];
  uncertainFields: string[];
};

/**
 * AI 结构化输出。
 * 这是 DeepSeek 返回的原始结构，后端会将其转换为 Notice + Task[]。
 */
export type AiNoticeParse = {
  noticeTitle: string;
  category: string;
  targetAudience: string;
  summary: string;
  actionItems: AiActionItem[];
  generalInformation: string[];
  uncertainFields: string[];
};

/** POST /api/parse-notice 请求体。 */
export type ParseNoticeRequest = {
  content: string;
  publishDate: DateOnly | null;
};

/**
 * POST /api/parse-notice 成功响应数据。
 * - notice：归一化后的通知
 * - targetAudience / generalInformation / uncertainFields：来自 AI 输出、供前端展示的信息
 * - tasks：由 actionItems 转换出的待办草稿（尚未写入 localStorage）
 */
export type ParseNoticeData = {
  notice: Notice;
  targetAudience: string;
  generalInformation: string[];
  uncertainFields: string[];
  tasks: Task[];
};

/** 统一错误体。 */
export type ApiErrorBody = {
  code: ApiErrorCode;
  message: string;
  details?: unknown;
};

/** 统一成功响应。 */
export type ApiSuccess<T> = {
  ok: true;
  data: T;
};

/** 统一失败响应。 */
export type ApiFailure = {
  ok: false;
  error: ApiErrorBody;
};

/** POST /api/parse-notice 响应。 */
export type ParseNoticeResponse = ApiSuccess<ParseNoticeData> | ApiFailure;

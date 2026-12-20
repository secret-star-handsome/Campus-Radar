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

/**
 * AI 供应商。
 * 本期仅开放 DeepSeek；类型保持可扩展，后端 allowlist 只放行 deepseek。
 */
export const AI_PROVIDERS = ["deepseek"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/**
 * 运行时 AI 供应商配置。
 * API Key 由用户在浏览器填写，随请求发送；服务端只用于当次调用，不存储、不写日志。
 * 请求中 apiKey / model 传空字符串表示使用服务端默认（.env.local 的 DEEPSEEK_API_KEY 与预设默认模型）。
 */
export type AiProviderConfig = {
  provider: AiProvider;
  apiKey: string;
  model: string;
};

/** GET /api/ai/defaults 响应数据（只暴露是否存在默认 Key，绝不返回 Key 本身）。 */
export type AiDefaultsData = {
  provider: AiProvider;
  baseURL: string;
  defaultModel: string;
  models: string[];
  hasDefaultKey: boolean;
};

/** API 错误码。 */
export const API_ERROR_CODES = [
  "INVALID_REQUEST",
  "AI_CONFIG_MISSING",
  "AI_PROVIDER_UNSUPPORTED",
  "AI_AUTH_FAILED",
  "AI_RATE_LIMITED",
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
  /** 用户自带 AI 配置；Key 不落服务端。 */
  ai: AiProviderConfig;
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

/** POST /api/ai/test-connection 请求体。 */
export type TestConnectionRequest = AiProviderConfig;

/** POST /api/ai/test-connection 成功数据。 */
export type TestConnectionData = {
  provider: AiProvider;
  model: string;
  latencyMs: number;
};

/** POST /api/ai/test-connection 响应。 */
export type TestConnectionResponse =
  | ApiSuccess<TestConnectionData>
  | ApiFailure;

import "server-only";

import {
  GENERAL_INFO_PREFIXES,
  NOTICE_CATEGORIES,
  NOTICE_PARSE_SYSTEM_PROMPT,
  PROMPT_VERSION,
  buildNoticeParseUserMessage,
  findCredentialLeaks,
  redactCredentialText,
  type NoticeCategory,
} from "@/lib/ai-prompt";
import { requestDeepSeekJson, type DeepSeekUsage } from "@/lib/deepseek";
import { aiNoticeParseSchema } from "@/lib/schemas";
import type {
  AiActionItem,
  AiNoticeParse,
  AiProviderConfig,
  DateOnly,
  ParseNoticeData,
  Priority,
  Task,
  TimeOnly,
} from "@/types";

/**
 * 校园雷达 · AI 通知解析与归一化（任务 2.2）
 * 负责人：刘小彤 2026337641086（B）
 *
 * 职责边界：
 * - 本模块负责"调模型 + 把模型输出整理成协议"；HTTP 层（2.1）不碰归一化逻辑。
 * - Prompt 来自 1.3 的 lib/ai-prompt.ts，本模块只负责调用。
 *
 * 为什么不止是 JSON.parse：
 * 模型输出即使能通过 Zod，仍可能在语义上撒谎（编日期、改写原文、越界分类）。
 * 因此这里做两件事：
 * 1. 结构校验交给 aiNoticeParseSchema（A 的协议）。
 * 2. 语义校验在本模块实现——把 1.3 定义的规则变成**运行时强制**，
 *    发现可疑就修正并留痕，而不是原样透传给用户。
 *
 * BYOK 约束：
 * - 运行时的 apiKey 只透传给 lib/deepseek.ts，不写入 Prompt、不写入返回值。
 * - 归一化结果与元信息里均不含 Key。
 */

/** 解析失败的阶段，便于 2.1 映射错误码。 */
export type AiParseFailureStage =
  | "prompt_build"
  | "model_call"
  | "normalize";

export type AiParseMeta = {
  promptVersion: string;
  model: string;
  usage: DeepSeekUsage | null;
  finishReason: string | null;
  /** 归一化过程中做过的修正与发现的问题，供 2.1 写日志、供前端提示。 */
  warnings: string[];
};

export type AiParseResult = {
  data: ParseNoticeData;
  meta: AiParseMeta;
};

export type ParseNoticeInput = {
  content: string;
  publishDate: DateOnly | null;
  ai: AiProviderConfig;
};

/**
 * 可注入的模型调用器。
 *
 * 生产环境用默认实现（走 lib/deepseek.ts）；
 * 测试可注入 mock，避免依赖真实网络与真实 Key，
 * 也不必为了测试去改 A 固定的 Base URL。
 */
export type CompletionFn = typeof requestDeepSeekJson;

export type ParseNoticeOptions = {
  complete?: CompletionFn;
  /** 生成参数；默认与 2.1 的 route 一致，避免两条调用路径漂移。 */
  temperature?: number;
  maxTokens?: number;
};

/** 与 2.1 route 保持一致的默认生成参数。 */
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_MAX_TOKENS = 8000;

/* ──────────────────────────── 常量与工具 ──────────────────────────── */

const CATEGORY_SET = new Set<string>(NOTICE_CATEGORIES);
const CATEGORY_FALLBACK: NoticeCategory = "其他";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 相对日期表达。出现这些词时，日期来自换算而非原文直给。 */
const RELATIVE_TOKENS = [
  "今天",
  "明天",
  "后天",
  "本周",
  "下周",
  "天后",
  "周后",
  "个工作日内",
  "工作日后",
  "月底",
  "月初",
  "年底",
];

/** 模糊表达。出现这些词时，不应给出具体日期。 */
const VAGUE_TOKENS = [
  "另行通知",
  "时间待定",
  "地点待定",
  "近期",
  "择期",
  "以实际通知为准",
  "届时",
  "开学后",
  "国庆前",
  "尽快",
  "尽早",
  "待定",
  "另行公布",
  "中旬",
  "上旬",
  "下旬",
];

/** 强制措辞，用于 priority 在无截止日期时的判定。 */
const FORCE_TOKENS = [
  "务必",
  "必须",
  "须",
  "不得",
  "未经审批不得",
  "逾期不再受理",
  "逾期视为放弃",
  "否则取消资格",
  "按零分计",
  "否则不予受理",
];

/** 只升不降的修正词。 */
const BOOST_TOKENS = [
  "名额有限",
  "先到先得",
  "额满即止",
  "逾期不再受理",
  "逾期视为放弃",
  "否则取消资格",
  "按零分计",
];

const PRIORITY_RANK: Record<Priority, number> = { low: 0, medium: 1, high: 2 };

function isRealCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidTime(value: string): boolean {
  return TIME_RE.test(value);
}

/** 生成日期的三种常见写法，用于在 evidence 中做落地匹配。 */
function dateVariants(iso: string): string[] {
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return [iso];
  const [y, m, d] = parts;
  return [iso, `${y}年${m}月${d}日`, `${m}月${d}日`];
}

/**
 * evidence 是否能在原文中逐字定位。
 * 允许用「…」省略，但省略号两侧的片段必须按原文顺序出现。
 */
export function isQuoteVerbatim(quote: string, source: string): boolean {
  const parts = quote
    .split("…")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (parts.length === 0) return false;

  let cursor = 0;
  for (const part of parts) {
    const idx = source.indexOf(part, cursor);
    if (idx === -1) return false;
    cursor = idx + part.length;
  }
  return true;
}

/**
 * 日期是否有依据。
 * 依据来源：evidence 中出现该日期（任一写法），或出现可换算的相对表达。
 *
 * 刻意不拿整篇原文兜底：1.3 的原则是"日期必须落在被引用的依据上"。
 * 若允许用原文任意位置匹配，就会放过"把通知里别的事情的日期挪用过来"这类错误。
 */
export function isDateGrounded(deadlineDate: string, evidence: string[]): boolean {
  const evidenceText = evidence.join(" ");
  if (dateVariants(deadlineDate).some((v) => evidenceText.includes(v))) {
    return true;
  }
  return RELATIVE_TOKENS.some((t) => evidenceText.includes(t));
}

/** priority 的确定性规则，必须与 lib/ai-prompt.ts 第六节一致。 */
export function computeExpectedPriority(options: {
  publishDate: DateOnly | null;
  deadlineDate: DateOnly | null;
  evidenceText: string;
  fullSource: string;
}): Priority {
  const { publishDate, deadlineDate, evidenceText, fullSource } = options;
  let value: Priority;

  if (publishDate === null) {
    value = "medium";
  } else if (deadlineDate === null) {
    value = FORCE_TOKENS.some((t) => evidenceText.includes(t)) ? "medium" : "low";
  } else {
    const deltaDays =
      (Date.parse(`${deadlineDate}T00:00:00Z`) -
        Date.parse(`${publishDate}T00:00:00Z`)) /
      86_400_000;

    if (deltaDays < 0) {
      value = "high";
    } else if (deltaDays <= 7) {
      value = "high";
    } else if (deltaDays <= 30) {
      value = "medium";
    } else {
      value = "low";
    }
  }

  if (
    BOOST_TOKENS.some((t) => fullSource.includes(t)) &&
    PRIORITY_RANK[value] < PRIORITY_RANK.medium
  ) {
    value = "medium";
  }

  return value;
}

/** 从正文首句概括一个短标题（原文无标题时用）。 */
function deriveTitleFromContent(source: string): string {
  const firstLine = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);

  if (!firstLine) return "未命名通知";
  return firstLine.length <= 30 ? firstLine : `${firstLine.slice(0, 30)}…`;
}

/** 去掉字符串里的换行与多余空白，协议要求字段内不含换行。 */
function flatten(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/* ──────────────────────────── 归一化 ──────────────────────────── */

export type NormalizeOptions = {
  content: string;
  publishDate: DateOnly | null;
  /** 由调用方生成，便于测试注入；缺省用 randomUUID。 */
  noticeId?: string;
  parsedAt?: string;
};

export type NormalizeOutcome = {
  data: ParseNoticeData;
  warnings: string[];
};

/**
 * 把 AI 的原始输出整理成符合协议的 Notice + Task[]。
 *
 * 关键原则：**宁可修掉，也不把可疑数据透传给用户**。
 * 每次修正都会写入 warnings（供日志/前端提示），保证"修了什么"可追溯。
 */
export function normalizeNoticeParse(
  raw: AiNoticeParse,
  options: NormalizeOptions,
): NormalizeOutcome {
  const { content, publishDate } = options;
  const warnings: string[] = [];
  const noticeId = options.noticeId ?? crypto.randomUUID();
  const parsedAt = options.parsedAt ?? new Date().toISOString();

  // 1) 标题：协议要求非空，原文无标题时用首句概括
  let title = flatten(raw.noticeTitle ?? "");
  if (!title) {
    title = deriveTitleFromContent(content);
    warnings.push("noticeTitle 为空，已用正文首句概括");
  }

  // 2) 分类：闭集之外的归入「其他」
  let category = flatten(raw.category ?? "");
  if (!CATEGORY_SET.has(category)) {
    warnings.push(`category「${category}」不在闭集内，已归入「${CATEGORY_FALLBACK}」`);
    category = CATEGORY_FALLBACK;
  }

  // 3) 摘要 / 适用对象
  let summary = flatten(raw.summary ?? "");
  let targetAudience = flatten(raw.targetAudience ?? "");

  // 4) 一般信息：前缀不合法的补一个「其他：」，避免信息丢失
  const generalInformation: string[] = [];
  for (const entry of raw.generalInformation ?? []) {
    const text = flatten(entry);
    if (!text) continue;
    // 前缀必须紧跟中文冒号：GENERAL_INFO_PREFIXES 只存前缀词，不含冒号。
    // 若只判断 startsWith("地点")，"地点在行政楼302" 会被误判为合规。
    if (GENERAL_INFO_PREFIXES.some((p) => text.startsWith(`${p}：`))) {
      generalInformation.push(text);
    } else {
      generalInformation.push(`其他：${text}`);
      warnings.push(`generalInformation 缺少合法前缀，已补「其他：」：${text.slice(0, 20)}`);
    }
  }

  // 5) 行动事项
  const tasks: Task[] = [];
  const normalizedItems: AiActionItem[] = [];

  raw.actionItems.forEach((item, index) => {
    const itemTitle = flatten(item.title ?? "");
    if (!itemTitle) {
      warnings.push(`actionItems[${index}] 标题为空，已丢弃该条`);
      return;
    }

    // 5.1 evidence：过滤掉原文中找不到的（疑似改写/编造）
    const rawEvidence = Array.isArray(item.evidence) ? item.evidence : [];
    const evidence = rawEvidence
      .map((q) => (typeof q === "string" ? q.trim() : ""))
      .filter((q) => q.length > 0);

    const verbatim = evidence.filter((q) => isQuoteVerbatim(q, content));
    if (verbatim.length < evidence.length) {
      warnings.push(
        `actionItems[${index}] 有 ${evidence.length - verbatim.length} 条 evidence 在原文中找不到，已剔除`,
      );
    }
    if (verbatim.length === 0) {
      warnings.push(`actionItems[${index}] 没有可用 evidence，日期将不被采信`);
    }

    // 5.2 deadlineDate：格式、真实日历、依据三重校验
    let deadlineDate: DateOnly | null =
      typeof item.deadlineDate === "string" ? item.deadlineDate.trim() : null;

    // 归一化把日期置 null 时，除了 warnings 之外还要同步补一条 uncertainFields，
    // 否则前端只看到一个 null，不知道「为什么这个日期没了」。
    let dateNullReason: string | null = null;

    if (deadlineDate !== null) {
      if (!DATE_RE.test(deadlineDate)) {
        warnings.push(`actionItems[${index}].deadlineDate 格式非法（${deadlineDate}），已置 null`);
        dateNullReason = `actionItems[${index}].deadlineDate: 原文日期「${deadlineDate}」格式非法，已置为 null`;
        deadlineDate = null;
      } else if (!isRealCalendarDate(deadlineDate)) {
        warnings.push(`actionItems[${index}].deadlineDate 不是真实日期（${deadlineDate}），已置 null`);
        dateNullReason = `actionItems[${index}].deadlineDate: 原文日期「${deadlineDate}」不是真实日历日，已置为 null`;
        deadlineDate = null;
      } else {
        const evidenceText = verbatim.join(" ");
        const vagueHit = VAGUE_TOKENS.some((t) => evidenceText.includes(t));

        if (vagueHit && !/\d{1,2}月\d{1,2}日/.test(evidenceText)) {
          warnings.push(
            `actionItems[${index}].deadlineDate 依据含模糊表达却给了具体日期（${deadlineDate}），已置 null`,
          );
          dateNullReason = `actionItems[${index}].deadlineDate: 原文依据为模糊表述，无法确定具体日期，已置为 null`;
          deadlineDate = null;
        } else if (!isDateGrounded(deadlineDate, verbatim)) {
          warnings.push(
            `actionItems[${index}].deadlineDate（${deadlineDate}）在原文与 evidence 中均无依据，已置 null`,
          );
          dateNullReason = `actionItems[${index}].deadlineDate: 原文证据中找不到日期依据，已置为 null`;
          deadlineDate = null;
        }
      }
    }

    // 5.3 deadlineTime
    let deadlineTime: TimeOnly | null =
      typeof item.deadlineTime === "string" ? item.deadlineTime.trim() : null;
    if (deadlineTime !== null && !isValidTime(deadlineTime)) {
      warnings.push(`actionItems[${index}].deadlineTime 格式非法（${deadlineTime}），已置 null`);
      deadlineTime = null;
    }
    // 没有日期却有时刻，语义不完整，一并清掉
    if (deadlineDate === null && deadlineTime !== null) {
      warnings.push(`actionItems[${index}] 无截止日期但有时刻，已清空 deadlineTime`);
      deadlineTime = null;
    }

    // 5.4 priority：不信任模型，按规则重算
    const evidenceText = verbatim.join(" ");
    const expected = computeExpectedPriority({
      publishDate,
      deadlineDate,
      evidenceText,
      fullSource: content,
    });
    if (item.priority !== expected) {
      warnings.push(
        `actionItems[${index}].priority 模型给 ${item.priority}，按规则应为 ${expected}，已修正`,
      );
    }

    // 5.5.1 相对日期落在发布日期之前：Prompt 要求必须记录处理方式，
    // 上一版运行时只在 priority 上反应（D<0 → high），没有补 uncertainFields，
    // 导致校验器 check_past_deadline 会报「未说明处理方式」。这里补上。
    let pastDeadlineReason: string | null = null;
    if (publishDate !== null && deadlineDate !== null) {
      const deltaDays =
        (Date.parse(`${deadlineDate}T00:00:00Z`) -
          Date.parse(`${publishDate}T00:00:00Z`)) /
        86_400_000;
      if (deltaDays < 0) {
        warnings.push(
          `actionItems[${index}].deadlineDate（${deadlineDate}）早于发布日期（${publishDate}）`,
        );
        pastDeadlineReason = `actionItems[${index}].deadlineDate: 截止日期 ${deadlineDate} 早于发布日期 ${publishDate}，已按最高优先级处理，请确认日期是否写错`;
      }
    }

    // 5.5 requirements / uncertainFields
    const requirements = (item.requirements ?? [])
      .map((r) => flatten(String(r)))
      .filter((r) => r.length > 0);

    const itemUncertain = (item.uncertainFields ?? [])
      .map((s) => flatten(String(s)))
      .filter((s) => s.length > 0);

    // 归一化把日期置 null 时，把原因同步进 uncertainFields（不只是 warnings）
    if (dateNullReason !== null) {
      const already = itemUncertain.some((s) => s.includes("deadlineDate"));
      if (!already) {
        itemUncertain.push(dateNullReason);
      }
    }

    // 5.5.1 截止日早于发布日：把处理方式同步进 uncertainFields（不只 warnings）
    if (pastDeadlineReason !== null) {
      const already = itemUncertain.some((s) => s.includes("deadlineDate"));
      if (!already) {
        itemUncertain.push(pastDeadlineReason);
      }
    }

    normalizedItems.push({
      title: itemTitle,
      deadlineDate,
      deadlineTime,
      priority: expected,
      requirements,
      evidence: verbatim,
      uncertainFields: itemUncertain,
    });

    // 任务 ID 必须全局唯一：前端的完成/编辑/删除都按 task.id 全局匹配，
    // 不同通知若都从 t1 开始编号，操作一条会连带改到另一条。
    // 用 randomUUID（与 2.1 原 toTasks 的做法一致），保证跨通知不冲突。
    const taskId = crypto.randomUUID();
    tasks.push({
      id: taskId,
      noticeId,
      title: itemTitle,
      category,
      deadlineDate,
      deadlineTime,
      priority: expected,
      requirements,
      evidence: verbatim,
      uncertainFields: itemUncertain,
      completed: false,
      createdAt: parsedAt,
    });
  });

  // 6) 通知级不确定字段：清洗 + 汇总
  const uncertainFields = (raw.uncertainFields ?? [])
    .map((s) => flatten(String(s)))
    .filter((s) => s.length > 0);

  // 7) 凭据兜底扫描（纵深防御：Prompt 层已拦，这里再查一次输出）
  const outgoing = JSON.stringify({
    title,
    summary,
    targetAudience,
    generalInformation,
    tasks: normalizedItems,
    uncertainFields,
  });
  const leaks = findCredentialLeaks(outgoing);
  if (leaks.length > 0) {
    // 不只记 warning：模型复述出的凭据不能原样返回给前端。
    // 把含凭据的文本替换成占位符，保证响应、日志、localStorage 里都不出现完整 Key。
    const names = leaks.map((l) => l.name).join("、");
    const scrub = (s: string): string => redactCredentialText(s);

    title = scrub(title);
    summary = scrub(summary);
    targetAudience = scrub(targetAudience);
    for (let i = 0; i < generalInformation.length; i += 1) {
      generalInformation[i] = scrub(generalInformation[i]);
    }
    for (let i = 0; i < uncertainFields.length; i += 1) {
      uncertainFields[i] = scrub(uncertainFields[i]);
    }
    for (const task of tasks) {
      task.title = scrub(task.title);
      task.requirements = task.requirements.map(scrub);
      task.evidence = task.evidence.map(scrub);
      task.uncertainFields = task.uncertainFields.map(scrub);
    }

    warnings.push(
      `输出中出现疑似凭据（${names}），已脱敏为占位符，请检查模型是否复述了原文中的密钥`,
    );
  }

  return {
    data: {
      notice: {
        id: noticeId,
        title,
        content,
        publishDate,
        category,
        summary,
        parsedAt,
      },
      targetAudience,
      generalInformation,
      uncertainFields,
      tasks,
    },
    warnings,
  };
}

/* ──────────────────────────── 主流程 ──────────────────────────── */

/**
 * 解析一份校园通知。
 *
 * 流程：
 * 1. 用 1.3 的 Prompt 拼装消息。原文含凭据时抛 `PromptCredentialError`，
 *    **不送模型**——由 2.1 捕获后返回 INVALID_REQUEST 并提示用户移除 Key。
 * 2. 调 DeepSeek JSON Output，并用 aiNoticeParseSchema 做结构校验。
 * 3. 归一化：语义规则强制 + 可疑数据修正留痕。
 *
 * 失败语义：
 * - 原文含凭据 → 抛 PromptCredentialError（不吞、不降级），由 2.1 映射错误码。
 * - 模型/网络/JSON/Schema 失败 → 抛出 DeepSeekError，由 2.1 按 code 映射错误码。
 *
 * 凭据口径（与 2.1 对齐）：
 * 采用"拦截 + 明确报错"，而非脱敏继续。理由：
 * 1. 2.1 的 app/api/parse-notice/route.ts 已实现 catch (PromptCredentialError)，
 *    返回"通知原文包含疑似 API Key/令牌，请移除后重试"，本模块只需与之一致。
 * 2. 原文含 Key 时，最安全的做法是不让它进入模型上下文，避免被复述进
 *    summary / evidence 后落到日志与前端。
 * 3. A 在 1.3 复核中给的措辞是"捕获后返回明确错误/安全提示，**或**脱敏继续"，
 *    两种都可；既然 2.1 已按前者实现，跟随它可避免二次改动。
 */
export async function parseNoticeWithAi(
  input: ParseNoticeInput,
  options: ParseNoticeOptions = {},
): Promise<AiParseResult> {
  // 原文含凭据时这里抛 PromptCredentialError，请求不会发出。
  const userMessage = buildNoticeParseUserMessage({
    content: input.content,
    publishDate: input.publishDate,
  });

  const complete = options.complete ?? requestDeepSeekJson;

  const completion = await complete(
    {
      messages: [
        { role: "system", content: NOTICE_PARSE_SYSTEM_PROMPT },
        { role: "user", content: userMessage },
      ],
      temperature: options.temperature ?? DEFAULT_TEMPERATURE,
      maxTokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    },
    aiNoticeParseSchema,
    input.ai,
  );

  const normalized = normalizeNoticeParse(completion.data, {
    content: input.content,
    publishDate: input.publishDate,
  });

  return {
    data: normalized.data,
    meta: {
      promptVersion: PROMPT_VERSION,
      model: completion.model,
      usage: completion.usage,
      finishReason: completion.finishReason,
      warnings: [...normalized.warnings],
    },
  };
}

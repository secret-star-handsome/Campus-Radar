/**
 * uncertainFields 条目的字段匹配（2.5）。
 *
 * 抽成独立纯逻辑模块的原因：
 * 1. 便于独立测试（TSX 文件无法被 Node 直接加载）；
 * 2. 匹配规则是这个模块的核心正确性，理应单独可验证。
 *
 * Prompt（lib/ai-prompt.ts）规定的条目格式是「字段路径: 原因」，例如：
 *   actionItems[0].deadlineDate: 原文表述为「另行通知」，无法确定具体日期
 *   actionItems[1].deadlineTime: 原文只写「下午」，无法确定具体时刻
 *   noticeTitle: 原文无明确标题，按正文概括
 *
 * 因此不能用 `startsWith("deadlineDate")`：带 `actionItems[i].` 前缀的条目
 * 永远匹配不到，用户编辑后旧标记不会消失。
 */

/** 转义正则元字符。 */
function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 判断一条 `uncertainFields` 条目是否描述指定字段。
 *
 * 兼容三种写法：
 * - `actionItems[0].deadlineDate: ...`（Prompt 规定的标准格式）
 * - `deadlineDate: ...`（模型简化输出）
 * - `actionItems[0].deadlineDate：...`（中文冒号）
 *
 * 要求字段名后必须紧跟冒号，避免把「deadlineDate 需要人工确认」这类
 * 自然语言句子误判为字段标记。
 */
export function uncertainEntryMatches(entry: string, fieldNames: string[]): boolean {
  const trimmed = entry.trim();
  if (trimmed.length === 0) return false;

  return fieldNames.some((name) => {
    const safe = escapeRegExp(name);
    const pattern = new RegExp(
      `^(?:actionItems\\[\\d+\\]\\.)?${safe}\\s*[:：]`,
    );

    return pattern.test(trimmed);
  });
}

/** 从数组中移除描述指定字段的条目。 */
export function removeUncertainEntries(
  entries: string[],
  fieldNames: string[],
): string[] {
  return entries.filter((entry) => !uncertainEntryMatches(entry, fieldNames));
}

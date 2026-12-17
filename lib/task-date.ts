/**
 * 日期与排序工具（2.4）。
 *
 * 只用协议内字段：`Task.deadlineDate` / `Task.deadlineTime` / `Task.priority`。
 * 不引入 `priorityScore` 之类协议外的计算字段。
 */

import type { DateOnly, Priority, Task } from "@/types";

const PRIORITY_WEIGHT: Record<Priority, number> = { high: 3, medium: 2, low: 1 };

/**
 * 取「今天」的本地日期字符串。
 *
 * 不用 toISOString()：那会按 UTC 取日期，在东八区凌晨 0–8 点会算成前一天。
 */
export function todayString(now: Date): DateOnly {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 日期字符串 → 本地当天 00:00 的时间戳。 */
function dateOnlyToTime(date: DateOnly): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** 距截止日期还有几天；无截止日期返回 null。 */
export function daysUntil(deadlineDate: DateOnly | null, now: Date): number | null {
  if (deadlineDate === null) return null;

  const today = dateOnlyToTime(todayString(now));
  return Math.round((dateOnlyToTime(deadlineDate) - today) / 86_400_000);
}

/** 是否已逾期（未完成且截止日期早于今天）。 */
export function isOverdue(task: Task, now: Date): boolean {
  const days = daysUntil(task.deadlineDate, now);
  return !task.completed && days !== null && days < 0;
}

/** 人类可读的剩余时间。 */
export function describeRemaining(task: Task, now: Date): string {
  if (task.completed) return "已完成";

  const days = daysUntil(task.deadlineDate, now);

  if (days === null) return "无截止日期";
  if (days < 0) return `已逾期 ${Math.abs(days)} 天`;
  if (days === 0) return "今天截止";
  if (days === 1) return "明天截止";

  return `还剩 ${days} 天`;
}

/**
 * 任务排序：未完成优先 → 截止日期早的在前 → 优先级高的在前。
 *
 * 无截止日期的排在最后，避免占住「近期截止」的位置。
 */
export function compareTasks(a: Task, b: Task): number {
  if (a.completed !== b.completed) return a.completed ? 1 : -1;

  if (a.deadlineDate === null && b.deadlineDate !== null) return 1;
  if (a.deadlineDate !== null && b.deadlineDate === null) return -1;

  if (a.deadlineDate !== null && b.deadlineDate !== null && a.deadlineDate !== b.deadlineDate) {
    return a.deadlineDate < b.deadlineDate ? -1 : 1;
  }

  return PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
}

/**
 * 首页统计与分组（2.4）。
 *
 * 全部为纯函数，不读当前时间——由调用方传入 now，
 * 避免预渲染阶段求值不稳定值导致 `next build` 失败。
 */

import { daysUntil, isOverdue, todayString } from "@/lib/task-date";
import type { Task } from "@/types";

/** 首页统计结果。 */
export type TaskStats = {
  total: number;
  /** 未完成数量。 */
  open: number;
  completed: number;
  overdue: number;
  /** 今天到期的未完成任务数。 */
  dueToday: number;
  /** 七天内到期的未完成任务数。 */
  dueThisWeek: number;
  completionRate: number;
};

/** 计算首页统计。 */
export function computeStats(tasks: Task[], now: Date): TaskStats {
  const total = tasks.length;
  const completed = tasks.filter((t) => t.completed).length;

  return {
    total,
    open: total - completed,
    completed,
    overdue: tasks.filter((t) => isOverdue(t, now)).length,
    dueToday: tasks.filter((t) => !t.completed && daysUntil(t.deadlineDate, now) === 0).length,
    dueThisWeek: tasks.filter((t) => {
      const d = daysUntil(t.deadlineDate, now);
      return !t.completed && d !== null && d >= 0 && d <= 7;
    }).length,
    completionRate: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}

/** 按时限分组，用于「近期截止」提醒。顺序即显示顺序。 */
export function groupByUrgency(
  tasks: Task[],
  now: Date,
): Array<{ label: string; tasks: Task[] }> {
  const bucketOf = (task: Task): number => {
    const d = daysUntil(task.deadlineDate, now);

    if (task.completed) return 6;
    if (d === null) return 5;
    if (d < 0) return 0;
    if (d === 0) return 1;
    if (d <= 3) return 2;
    if (d <= 7) return 3;
    if (d <= 30) return 4;
    return 5;
  };

  const labels = ["已逾期", "今天截止", "三天内", "一周内", "一个月内", "更晚 / 无期限", "已完成"];
  const groups = new Map<number, Task[]>();

  for (const task of tasks) {
    const key = bucketOf(task);
    const list = groups.get(key) ?? [];
    list.push(task);
    groups.set(key, list);
  }

  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([key, list]) => ({ label: labels[key] ?? "其他", tasks: list }));
}

/** 按分类统计任务数量（可选的增强展示，不影响 P0/P1）。 */
export function countByCategory(tasks: Task[]): Array<{ category: string; count: number }> {
  const map = new Map<string, number>();

  for (const task of tasks) {
    map.set(task.category, (map.get(task.category) ?? 0) + 1);
  }

  return [...map.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

/** 今日到期且未完成的任务。 */
export function pickTodayTasks(tasks: Task[], now: Date): Task[] {
  const today = todayString(now);
  return tasks.filter((t) => !t.completed && t.deadlineDate === today);
}

/** 近期截止：未完成、有日期，按紧迫度排序后取前 n 条。 */
export function pickUpcoming(tasks: Task[], now: Date, n = 5): Task[] {
  return tasks
    .filter((t) => !t.completed && t.deadlineDate !== null)
    .filter((t) => {
      const d = daysUntil(t.deadlineDate, now);
      return d !== null && d >= 0;
    })
    .sort((a, b) => {
      const da = daysUntil(a.deadlineDate, now) ?? 0;
      const db = daysUntil(b.deadlineDate, now) ?? 0;
      return da - db;
    })
    .slice(0, n);
}

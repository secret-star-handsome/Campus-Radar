/**
 * 日历网格生成（2.7）。
 *
 * 时区安全是这里的核心要求：所有日期都用「年/月/日」整数构造本地日期，
 * 全程不使用 `toISOString()`，因此不会因 UTC 偏移导致日期错一天。
 */

import { todayString } from "@/lib/task-date";
import type { DateOnly, Task } from "@/types";

/** 把年月日格式化为 `YYYY-MM-DD`，不经过任何时区转换。 */
export function toDateOnly(year: number, month: number, day: number): DateOnly {
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

/** 某年某月有多少天。`month` 为 1–12。 */
export function daysInMonth(year: number, month: number): number {
  // 下个月的第 0 天 = 本月最后一天
  return new Date(year, month, 0).getDate();
}

/** 某年某月 1 号是星期几（0=周日 … 6=周六）。 */
export function weekdayOfFirstDay(year: number, month: number): number {
  return new Date(year, month - 1, 1).getDay();
}

export type CalendarCell = {
  date: DateOnly;
  /** 是否属于当前月份（前后补白的格子为 false）。 */
  inMonth: boolean;
  /** 是否今天。 */
  isToday: boolean;
};

/**
 * 生成某月的日历网格（周一为一周首日，补齐整周）。
 *
 * @param year 年份
 * @param month 月份 1–12
 * @param today 今天的 `YYYY-MM-DD`；传 null 时不标记今天（预渲染安全）
 */
export function buildMonthGrid(
  year: number,
  month: number,
  today: DateOnly | null,
): CalendarCell[] {
  const total = daysInMonth(year, month);

  // getDay() 周日=0；转换为周一=0 的偏移
  const firstWeekday = weekdayOfFirstDay(year, month);
  const leading = (firstWeekday + 6) % 7;

  const cells: CalendarCell[] = [];

  // 上月补白
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevTotal = daysInMonth(prevYear, prevMonth);

  for (let i = leading; i > 0; i -= 1) {
    const day = prevTotal - i + 1;
    cells.push({
      date: toDateOnly(prevYear, prevMonth, day),
      inMonth: false,
      isToday: false,
    });
  }

  // 本月
  for (let day = 1; day <= total; day += 1) {
    const date = toDateOnly(year, month, day);
    cells.push({ date, inMonth: true, isToday: date === today });
  }

  // 下月补白，补到整周
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  let day = 1;

  while (cells.length % 7 !== 0) {
    cells.push({
      date: toDateOnly(nextYear, nextMonth, day),
      inMonth: false,
      isToday: false,
    });
    day += 1;
  }

  return cells;
}

/** 按截止日期把任务分组。无截止日期的任务不进入日历。 */
export function groupTasksByDate(tasks: Task[]): Map<DateOnly, Task[]> {
  const map = new Map<DateOnly, Task[]>();

  for (const task of tasks) {
    if (task.deadlineDate === null) continue;
    const list = map.get(task.deadlineDate) ?? [];
    list.push(task);
    map.set(task.deadlineDate, list);
  }

  return map;
}

/** 取当前本地日期的年月，用于日历初始定位。 */
export function currentYearMonth(now: Date): { year: number; month: number } {
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

/** 偏移月份；delta 为 +1 表示下个月。 */
export function shiftMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  // 用「月份索引」换算，避免手动处理跨年
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** 把 ISO 时间戳格式化为本地时间文案（用于「解析于 …」）。 */
export function formatLocalDateTime(iso: string): string {
  const d = new Date(iso);

  if (Number.isNaN(d.getTime())) return "—";

  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

/** 供测试使用：今天字符串。 */
export { todayString };

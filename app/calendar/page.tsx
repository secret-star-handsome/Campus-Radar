"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";

import { PageHeader, PriorityBadge } from "@/components/ui";
import { useAppState } from "@/components/state-provider";
import { useToday } from "@/components/use-today";
import { buildMonthGrid, groupTasksByDate, shiftMonth } from "@/lib/calendar";
import { compareTasks, describeRemaining } from "@/lib/task-date";

/**
 * 日历月视图（2.7）。
 *
 * - 周一为一周首日，标记有任务的日期。
 * - 点某天查看当天任务。
 * - 无截止日期的任务单独列在下方，不进入网格。
 * - 日期全程按本地年月日构造，不使用 toISOString()，避免时区偏移。
 */

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

/** 预渲染阶段没有「今天」，用固定月份占位，保证服务端与客户端结构一致。 */
const FALLBACK = { year: 2026, month: 1 };

export default function CalendarPage() {
  const { state, toggleTask } = useAppState();
  const today = useToday();

  const [cursor, setCursor] = useState<{ year: number; month: number } | null>(null);
  const [activeDate, setActiveDate] = useState<string | null>(null);

  // 用户未翻月时跟随「今天」所在的月份
  const view = useMemo(() => {
    if (cursor !== null) return cursor;
    if (today === null) return FALLBACK;

    return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  }, [cursor, today]);

  const cells = useMemo(
    () => buildMonthGrid(view.year, view.month, today),
    [view.year, view.month, today],
  );

  const byDate = useMemo(() => groupTasksByDate(state.tasks), [state.tasks]);

  const undated = useMemo(
    () => state.tasks.filter((t) => t.deadlineDate === null).sort(compareTasks),
    [state.tasks],
  );

  const selectedTasks = useMemo(
    () => (activeDate === null ? [] : [...(byDate.get(activeDate) ?? [])].sort(compareTasks)),
    [activeDate, byDate],
  );

  const now = useMemo(() => new Date(`${today ?? "2026-01-01"}T00:00:00`), [today]);

  function shift(delta: number) {
    setCursor(shiftMonth(view.year, view.month, delta));
    setActiveDate(null);
  }

  function goToday() {
    if (today === null) return;
    setCursor({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });
    setActiveDate(today);
  }

  return (
    <div className="space-y-5">
      <PageHeader title="日历" description="按月查看任务截止日，点某一天看当天要做什么。" />

      {/* 月份切换 */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">
          {view.year} 年 {view.month} 月
        </h2>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => shift(-1)}
            aria-label="上个月"
            className="rounded-full border border-zinc-300 p-1.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="rounded-full border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            今天
          </button>
          <button
            type="button"
            onClick={() => shift(1)}
            aria-label="下个月"
            className="rounded-full border border-zinc-300 p-1.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* 星期表头 */}
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-zinc-500">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>

      {/* 日期网格：窄屏格子更矮，避免 7 列在 375px 下过挤 */}
      <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
        {cells.map((cell) => {
          const dayTasks = byDate.get(cell.date) ?? [];
          const active = cell.date === activeDate;
          const hasOpen = dayTasks.some((t) => !t.completed);

          return (
            <button
              key={cell.date}
              type="button"
              onClick={() => setActiveDate(cell.date)}
              aria-label={`${cell.date}，${dayTasks.length} 项任务`}
              aria-pressed={active}
              className={`min-h-14 rounded-lg border p-1 text-left transition sm:min-h-20 sm:p-1.5 ${
                active
                  ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40"
                  : "border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900"
              } ${cell.inMonth ? "" : "opacity-40"}`}
            >
              <span
                className={`inline-block text-xs font-medium ${
                  cell.isToday
                    ? "rounded-full bg-emerald-600 px-1.5 py-0.5 text-white"
                    : "text-zinc-600 dark:text-zinc-300"
                }`}
              >
                {Number(cell.date.slice(-2))}
              </span>

              <div className="mt-1 space-y-0.5">
                {dayTasks.slice(0, 2).map((task) => (
                  <p
                    key={task.id}
                    className={`truncate rounded px-1 text-[11px] ${
                      task.completed
                        ? "bg-zinc-100 text-zinc-400 line-through dark:bg-zinc-800"
                        : task.priority === "high"
                          ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                          : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    }`}
                  >
                    {task.title}
                  </p>
                ))}
                {dayTasks.length > 2 && (
                  <p className="text-[11px] text-zinc-400">+{dayTasks.length - 2}</p>
                )}
                {/* 有任务时给个明显的点，避免细条看不清 */}
                {dayTasks.length > 0 && (
                  <span
                    className={`mt-0.5 inline-block size-1.5 rounded-full ${
                      hasOpen ? "bg-emerald-500" : "bg-zinc-300"
                    }`}
                    aria-hidden="true"
                  />
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* 当天详情 */}
      <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <h3 className="text-sm font-semibold">
          {activeDate === null ? "选择一天查看详情" : `${activeDate} 到期任务`}
        </h3>

        {activeDate === null ? (
          <p className="mt-2 text-sm text-zinc-500">点日历上的任意一天。</p>
        ) : selectedTasks.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">这一天没有到期的任务。</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {selectedTasks.map((task) => (
              <li key={task.id} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleTask(task.id)}
                  aria-label={task.completed ? `取消完成：${task.title}` : `完成：${task.title}`}
                  className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
                    task.completed
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-zinc-300 hover:border-emerald-600 dark:border-zinc-600"
                  }`}
                >
                  {task.completed && <Check size={10} aria-hidden="true" />}
                </button>
                <span
                  className={`text-sm ${task.completed ? "text-zinc-400 line-through" : ""}`}
                >
                  {task.title}
                </span>
                <PriorityBadge priority={task.priority} />
                {task.deadlineTime !== null && (
                  <span className="text-xs text-zinc-500">{task.deadlineTime}</span>
                )}
                <span className="text-xs text-zinc-400">{describeRemaining(task, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 无截止日期 */}
      {undated.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/40">
          <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            无截止日期的任务（{undated.length}）
          </h3>
          <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
            这些任务不会出现在日历网格中。
          </p>
          <ul className="mt-2 space-y-1">
            {undated.map((task) => (
              <li key={task.id} className="flex items-center gap-2 text-sm">
                <button
                  type="button"
                  onClick={() => toggleTask(task.id)}
                  aria-label={task.completed ? `取消完成：${task.title}` : `完成：${task.title}`}
                  className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
                    task.completed
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-amber-400 hover:border-emerald-600"
                  }`}
                >
                  {task.completed && <Check size={10} aria-hidden="true" />}
                </button>
                <span
                  className={`text-amber-900 dark:text-amber-200 ${
                    task.completed ? "text-zinc-400 line-through" : ""
                  }`}
                >
                  {task.title}
                </span>
                <PriorityBadge priority={task.priority} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.tasks.length === 0 && (
        <p className="rounded-xl border border-dashed border-zinc-300 px-4 py-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
          还没有任务。先{" "}
          <Link href="/parse" className="text-emerald-700 underline dark:text-emerald-400">
            解析一条通知
          </Link>
          。
        </p>
      )}
    </div>
  );
}

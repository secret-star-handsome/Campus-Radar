"use client";

import { useMemo } from "react";
import Link from "next/link";
import { CalendarClock, CheckCircle2, CircleDot, FileText, Sparkles } from "lucide-react";

import { useAppState } from "@/components/state-provider";
import { useToday } from "@/components/use-today";
import {
  DeadlineLabel,
  EmptyState,
  PageHeader,
  PriorityBadge,
  StatCard,
  TaskRow,
} from "@/components/ui";
import { useAiSettings } from "@/lib/ai-settings";
import {
  computeStats,
  countByCategory,
  groupByUrgency,
  pickTodayTasks,
  pickUpcoming,
} from "@/lib/task-stats";

/**
 * 首页 Dashboard（2.4）。
 *
 * 覆盖：今日任务 / 未完成任务 / 已完成任务统计、近期截止提醒、快捷解析入口。
 * 分类分布与紧迫度分组为可选增强，不阻塞 P0/P1。
 */
export default function HomePage() {
  const { state, toggleTask } = useAppState();
  const today = useToday();
  const aiSettings = useAiSettings();

  // 预渲染阶段没有「今天」，用固定基准日占位，避免读不稳定值
  const now = useMemo(() => new Date(`${today ?? "2026-01-01"}T00:00:00`), [today]);

  const stats = useMemo(() => computeStats(state.tasks, now), [state.tasks, now]);
  const todayTasks = useMemo(() => pickTodayTasks(state.tasks, now), [state.tasks, now]);
  const upcoming = useMemo(() => pickUpcoming(state.tasks, now, 5), [state.tasks, now]);
  const groups = useMemo(() => groupByUrgency(state.tasks, now), [state.tasks, now]);
  const byCategory = useMemo(() => countByCategory(state.tasks), [state.tasks]);

  const cards = [
    { label: "今日任务", value: stats.dueToday, tone: "warning" as const, hint: "今天截止" },
    { label: "未完成", value: stats.open, tone: "default" as const, hint: "待处理事项" },
    {
      label: "已完成",
      value: stats.completed,
      tone: "success" as const,
      hint: `完成率 ${stats.completionRate}%`,
    },
    { label: "已逾期", value: stats.overdue, tone: "danger" as const, hint: "需尽快处理" },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="工作台"
        description="把校园通知变成你的行动清单。"
        action={
          <Link
            href="/parse"
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-emerald-700"
          >
            <FileText size={15} aria-hidden="true" />
            解析一条通知
          </Link>
        }
      />

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map((card) => (
          <StatCard key={card.label} {...card} />
        ))}
      </section>

      {/* 快捷解析入口 */}
      <section className="grid gap-3 sm:grid-cols-2">
        <Link
          href="/parse"
          className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 transition hover:bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30"
        >
          <FileText
            size={18}
            className="shrink-0 text-emerald-700 dark:text-emerald-400"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-sm font-medium text-emerald-900 dark:text-emerald-200">
              粘贴通知原文
            </p>
            <p className="mt-0.5 text-xs text-emerald-700/80 dark:text-emerald-400/80">
              解析后生成带截止时间的待办
            </p>
          </div>
        </Link>

        <Link
          href={aiSettings === null ? "/settings" : "/parse"}
          className={`flex items-center gap-3 rounded-xl border p-4 transition ${
            aiSettings === null
              ? "border-amber-200 bg-amber-50/60 hover:bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30"
              : "border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
          }`}
        >
          <Sparkles
            size={18}
            className={`shrink-0 ${
              aiSettings === null
                ? "text-amber-700 dark:text-amber-400"
                : "text-zinc-600 dark:text-zinc-300"
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p
              className={`text-sm font-medium ${
                aiSettings === null
                  ? "text-amber-900 dark:text-amber-200"
                  : "text-zinc-800 dark:text-zinc-100"
              }`}
            >
              {aiSettings === null ? "先配置 AI Key" : "继续解析"}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {aiSettings === null ? "未配置 Key，点这里去设置" : `当前模型：${aiSettings.model}`}
            </p>
          </div>
        </Link>
      </section>

      {state.tasks.length === 0 ? (
        <EmptyState
          title="还没有任何通知"
          description="粘贴一条校园通知，系统会把它拆成一条条带截止时间的待办。"
          action={
            <Link
              href="/parse"
              className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              去解析通知
            </Link>
          }
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <section className="lg:col-span-2">
            {/* 今日任务 */}
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              <CalendarClock size={15} aria-hidden="true" />
              今日任务
              {todayTasks.length > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-normal text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                  {todayTasks.length} 项今天截止
                </span>
              )}
            </h2>
            {todayTasks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-zinc-300 px-4 py-5 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                今天没有到期的任务
              </p>
            ) : (
              <ul className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-amber-200 bg-white dark:divide-zinc-800 dark:border-amber-900 dark:bg-zinc-900">
                {todayTasks.map((task) => (
                  <TaskRow key={task.id} task={task} now={now} onToggle={toggleTask} />
                ))}
              </ul>
            )}

            {/* 近期截止提醒 */}
            <h2 className="mb-3 mt-6 text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              近期截止
            </h2>
            <ul className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
              {upcoming.length === 0 ? (
                <li className="px-4 py-6 text-center text-sm text-zinc-500">
                  没有即将到期的待办
                </li>
              ) : (
                upcoming.map((task) => (
                  <li key={task.id} className="flex items-start gap-3 px-4 py-3">
                    <CircleDot
                      size={15}
                      className="mt-0.5 shrink-0 text-zinc-300"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{task.title}</span>
                        <PriorityBadge priority={task.priority} />
                      </div>
                      <div className="mt-1">
                        <DeadlineLabel task={task} now={now} />
                      </div>
                    </div>
                  </li>
                ))
              )}
            </ul>
          </section>

          <section>
            {/* 可选增强：分类分布 */}
            <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              分类分布
              <span className="ml-1.5 text-xs font-normal text-zinc-400">（增强）</span>
            </h2>
            <ul className="space-y-2 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              {byCategory.length === 0 ? (
                <li className="text-sm text-zinc-500">暂无数据</li>
              ) : (
                byCategory.map(({ category, count }) => (
                  <li key={category} className="flex items-center justify-between text-sm">
                    <span className="text-zinc-600 dark:text-zinc-300">{category}</span>
                    <span className="text-zinc-900 dark:text-zinc-100">{count}</span>
                  </li>
                ))
              )}
            </ul>

            <div className="mt-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center justify-between text-sm">
                <span className="text-zinc-700 dark:text-zinc-200">完成进度</span>
                <span className="text-zinc-900 dark:text-zinc-100">
                  {stats.completed} / {stats.total}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{ width: `${stats.completionRate}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                完成率 {stats.completionRate}% · 未完成 {stats.open} 项
              </p>
            </div>

            {/* 可选增强：紧迫度分组 */}
            <h2 className="mb-3 mt-4 text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              按紧迫度分组
              <span className="ml-1.5 text-xs font-normal text-zinc-400">（增强）</span>
            </h2>
            <div className="space-y-2">
              {groups.map((group) => (
                <div key={group.label} className="flex items-center gap-3 text-sm">
                  <span className="w-24 shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                    {group.label}
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{
                        width: `${Math.min(
                          100,
                          (group.tasks.length / Math.max(1, state.tasks.length)) * 100,
                        )}%`,
                      }}
                    />
                  </div>
                  <span className="w-6 text-right text-xs text-zinc-500">
                    {group.tasks.length}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
              <CheckCircle2 size={16} aria-hidden="true" />
              {stats.dueThisWeek > 0 ? `本周还有 ${stats.dueThisWeek} 项到期` : "本周没有到期任务"}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

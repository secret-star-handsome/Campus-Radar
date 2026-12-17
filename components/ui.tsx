import { AlertTriangle, Check } from "lucide-react";

import { describeRemaining, isOverdue } from "@/lib/task-date";
import type { Priority, Task } from "@/types";

/**
 * 基础 UI 组件规范的可复用实现（2.4）。
 * 视觉细节见 1.4 文档第六节。
 */

/** 优先级徽章。 */
export function PriorityBadge({ priority }: { priority: Priority }) {
  const styles: Record<Priority, string> = {
    high: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300",
    medium: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
    low: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
  };
  const labels: Record<Priority, string> = { high: "高", medium: "中", low: "低" };

  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${styles[priority]}`}>
      {labels[priority]}
    </span>
  );
}

/** 截止时间 + 剩余天数。`now` 必须由调用方传入，避免预渲染读不稳定值。 */
export function DeadlineLabel({ task, now }: { task: Task; now: Date }) {
  const overdue = isOverdue(task, now);
  const text =
    task.deadlineDate === null
      ? "无截止日期"
      : `${task.deadlineDate}${task.deadlineTime === null ? "" : ` ${task.deadlineTime}`}`;

  return (
    <span
      className={`inline-flex items-center gap-1 text-xs ${
        overdue ? "text-rose-600 dark:text-rose-400" : "text-zinc-500 dark:text-zinc-400"
      }`}
    >
      {overdue && <AlertTriangle size={12} aria-hidden="true" />}
      {text}
      {task.deadlineDate !== null && (
        <>
          <span className="text-zinc-400">·</span>
          {describeRemaining(task, now)}
        </>
      )}
    </span>
  );
}

/** 统计卡片。 */
export function StatCard({
  label,
  value,
  tone = "default",
  hint,
}: {
  label: string;
  value: number | string;
  tone?: "default" | "warning" | "danger" | "success";
  hint?: string;
}) {
  const tones = {
    default: "text-zinc-900 dark:text-zinc-50",
    warning: "text-amber-600 dark:text-amber-400",
    danger: "text-rose-600 dark:text-rose-400",
    success: "text-emerald-600 dark:text-emerald-400",
  } as const;

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <span className="text-xs text-zinc-500 dark:text-zinc-400">{label}</span>
      <p className={`mt-2 text-2xl font-semibold ${tones[tone]}`}>{value}</p>
      {hint !== undefined && (
        <p className="mt-0.5 text-xs text-zinc-400 dark:text-zinc-500">{hint}</p>
      )}
    </div>
  );
}

/** 页面标题区。 */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{description}</p>
      </div>
      {action !== undefined && <div>{action}</div>}
    </div>
  );
}

/** 空状态。 */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-zinc-300 bg-white/60 px-6 py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/40">
      <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
        {description}
      </p>
      {action !== undefined && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** 任务行（含完成勾选）。 */
export function TaskRow({
  task,
  now,
  onToggle,
}: {
  task: Task;
  now: Date;
  onToggle: (taskId: string) => void;
}) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <button
        type="button"
        onClick={() => onToggle(task.id)}
        aria-label={task.completed ? `标记未完成：${task.title}` : `标记完成：${task.title}`}
        className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition ${
          task.completed
            ? "border-emerald-600 bg-emerald-600 text-white"
            : "border-zinc-300 hover:border-emerald-600 dark:border-zinc-600"
        }`}
      >
        {task.completed && <Check size={12} aria-hidden="true" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`text-sm font-medium ${task.completed ? "text-zinc-400 line-through" : ""}`}
          >
            {task.title}
          </span>
          <PriorityBadge priority={task.priority} />
          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            {task.category}
          </span>
        </div>
        <div className="mt-1">
          <DeadlineLabel task={task} now={now} />
        </div>
      </div>
    </li>
  );
}

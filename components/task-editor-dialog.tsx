"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

import {
  emptyDraft,
  validateDraft,
  type TaskDraft,
} from "@/lib/task-draft";
import type { Priority } from "@/types";

/**
 * 任务编辑弹窗（2.6）。
 *
 * 可编辑字段严格映射 1.2 的 Task 字段：
 *   title / category / deadlineDate / deadlineTime / priority / requirements
 * `evidence` 与 `uncertainFields` 只读（来自原文与模型判定）。
 *
 * 草稿转换与校验放在 `lib/task-draft.ts`，便于独立测试。
 */

export type { TaskDraft };
export { emptyDraft };

const PRIORITIES: Array<{ value: Priority; label: string }> = [
  { value: "high", label: "高" },
  { value: "medium", label: "中" },
  { value: "low", label: "低" },
];

/** 任务编辑弹窗。 */
export function TaskEditorDialog({
  title,
  initial,
  onCancel,
  onSubmit,
}: {
  title: string;
  initial: TaskDraft;
  onCancel: () => void;
  onSubmit: (draft: TaskDraft) => void;
}) {
  const [draft, setDraft] = useState<TaskDraft>(initial);
  const [error, setError] = useState<string | null>(null);

  // Esc 关闭
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  function handleSubmit() {
    const err = validateDraft(draft);
    if (err !== null) {
      setError(err);
      return;
    }
    onSubmit(draft);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="关闭"
        onClick={onCancel}
        className="absolute inset-0 bg-zinc-900/40"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full max-w-lg space-y-3 rounded-xl border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <label className="block text-sm">
          <span className="font-medium text-zinc-700 dark:text-zinc-200">任务标题 *</span>
          <input
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            maxLength={100}
            autoFocus
            className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium text-zinc-700 dark:text-zinc-200">分类</span>
            <input
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
            />
          </label>

          <label className="block text-sm">
            <span className="font-medium text-zinc-700 dark:text-zinc-200">优先级</span>
            <select
              value={draft.priority}
              onChange={(e) => setDraft({ ...draft, priority: e.target.value as Priority })}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
            >
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="font-medium text-zinc-700 dark:text-zinc-200">截止日期</span>
            <input
              type="date"
              value={draft.deadlineDate}
              onChange={(e) => {
                const nextDate = e.target.value;
                // 清空日期时同步清空时间：否则时间输入框会被禁用，
                // 旧时间既改不了也删不掉，保存时校验又无法通过。
                setDraft({
                  ...draft,
                  deadlineDate: nextDate,
                  deadlineTime: nextDate === "" ? "" : draft.deadlineTime,
                });
              }}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            />
          </label>

          <label className="block text-sm">
            <span className="font-medium text-zinc-700 dark:text-zinc-200">截止时间</span>
            <input
              type="time"
              value={draft.deadlineTime}
              onChange={(e) => setDraft({ ...draft, deadlineTime: e.target.value })}
              disabled={draft.deadlineDate.length === 0}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-950"
            />
          </label>
        </div>

        <label className="block text-sm">
          <span className="font-medium text-zinc-700 dark:text-zinc-200">
            要求 / 材料（每行一条）
          </span>
          <textarea
            value={draft.requirements}
            onChange={(e) => setDraft({ ...draft, requirements: e.target.value })}
            rows={3}
            className="mt-1 w-full resize-y rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
        </label>

        {error !== null && (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="rounded-full bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

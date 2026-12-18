"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, ChevronUp, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";

import { PageHeader, PriorityBadge, EmptyState } from "@/components/ui";
import { TaskEditorDialog } from "@/components/task-editor-dialog";
import { draftToPatch, emptyDraft, toDraft, type TaskDraft } from "@/lib/task-draft";
import { useAppState } from "@/components/state-provider";
import { useToday } from "@/components/use-today";
import { compareTasks, describeRemaining, isOverdue } from "@/lib/task-date";
import { removeUncertainEntries } from "@/lib/uncertain-fields";
import { createId } from "@/lib/id";
import { PRIORITIES, type Priority, type Task } from "@/types";

/**
 * 待办面板（2.6）。
 *
 * 覆盖：列表 / 新增 / 编辑 / 删除、完成状态切换、分类·截止日期·优先级展示、
 * localStorage 持久化、首次访问与空数据、存储不可用降级。
 */

type Filter = "all" | "open" | "done" | "overdue";

/** 「手动创建」占位通知的 id，用于挂载用户手动新增的任务。 */
const MANUAL_NOTICE_ID = "manual-notice";

/** 生成一条手动通知，满足 Task 必须挂在 Notice 下的协议约束。 */
function manualNotice(): {
  id: string;
  title: string;
  content: string;
  publishDate: null;
  category: string;
  summary: string;
  parsedAt: string;
} {
  return {
    id: MANUAL_NOTICE_ID,
    title: "手动创建的任务",
    content: "这些任务由用户在待办面板中手动添加，不来自通知解析。",
    publishDate: null,
    category: "生活服务",
    summary: "用户手动创建",
    parsedAt: new Date().toISOString(),
  };
}

export default function TasksPage() {
  const {
    state,
    storageAvailable,
    addNotice,
    addTask,
    updateTask,
    toggleTask,
    deleteTask,
  } = useAppState();
  const today = useToday();

  const [filter, setFilter] = useState<Filter>("open");
  const [priority, setPriority] = useState<Priority | "all">("all");
  const [category, setCategory] = useState<string>("all");
  const [keyword, setKeyword] = useState("");

  /** 当前正在编辑的任务；`null` 表示无弹窗。 */
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const now = useMemo(() => new Date(`${today ?? "2026-01-01"}T00:00:00`), [today]);

  const categories = useMemo(
    () => [...new Set(state.tasks.map((t) => t.category))],
    [state.tasks],
  );

  const visible = useMemo(() => {
    let list = state.tasks;

    if (filter === "open") list = list.filter((t) => !t.completed);
    if (filter === "done") list = list.filter((t) => t.completed);
    if (filter === "overdue") {
      list = list.filter((t) => isOverdue(t, now));
    }

    if (priority !== "all") list = list.filter((t) => t.priority === priority);
    if (category !== "all") list = list.filter((t) => t.category === category);

    const query = keyword.trim().toLowerCase();
    if (query.length > 0) {
      list = list.filter((t) =>
        [t.title, t.category, ...t.requirements, ...t.evidence]
          .join(" ")
          .toLowerCase()
          .includes(query),
      );
    }

    return [...list].sort(compareTasks);
  }, [state.tasks, filter, priority, category, keyword, now]);

  const stats = useMemo(() => {
    const total = state.tasks.length;
    const completed = state.tasks.filter((t) => t.completed).length;
    const overdue = state.tasks.filter((t) => isOverdue(t, now)).length;

    return { total, completed, open: total - completed, overdue };
  }, [state.tasks, now]);

  /**
   * 保存编辑。
   *
   * 与 2.5 解析页一致：用户手动改过的字段，应从 `uncertainFields` 中移除
   * 对应条目（该字段已被确认，不再「不确定」）。
   *
   * 匹配用 `removeUncertainEntries`，它同时兼容
   * `actionItems[0].deadlineDate: ...` 与 `deadlineDate: ...` 两种格式。
   */
  function handleSaveEdit(draft: TaskDraft) {
    if (editing === null) return;

    const patch = draftToPatch(draft);

    // 找出相对原值真正发生变化的字段，只清理这些字段的不确定标记。
    // 未改动的字段保留原有标记，避免误清。
    const changedFields: string[] = [];
    if (patch.title !== editing.title) changedFields.push("title");
    if (patch.category !== editing.category) changedFields.push("category");
    if (patch.deadlineDate !== editing.deadlineDate) changedFields.push("deadlineDate");
    if (patch.deadlineTime !== editing.deadlineTime) changedFields.push("deadlineTime");
    if (patch.priority !== editing.priority) changedFields.push("priority");
    if (
      JSON.stringify(patch.requirements) !== JSON.stringify(editing.requirements)
    ) {
      changedFields.push("requirements");
    }

    if (changedFields.length > 0) {
      patch.uncertainFields = removeUncertainEntries(
        editing.uncertainFields,
        changedFields,
      );
    }

    updateTask(editing.id, patch);
    setEditing(null);
  }

  /** 新增任务：若没有手动通知则先创建一条。 */
  function handleCreate(draft: TaskDraft) {
    const notice = state.notices.find((n) => n.id === MANUAL_NOTICE_ID);

    if (notice === undefined) {
      addNotice(manualNotice(), []);
    }

    addTask({
      id: createId(),
      noticeId: MANUAL_NOTICE_ID,
      category: draft.category.trim() || "生活服务",
      deadlineDate: draft.deadlineDate.length === 0 ? null : draft.deadlineDate,
      deadlineTime: draft.deadlineTime.length === 0 ? null : draft.deadlineTime,
      priority: draft.priority,
      requirements: draft.requirements
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
      evidence: [],
      uncertainFields: [],
      completed: false,
      createdAt: new Date().toISOString(),
      title: draft.title.trim(),
    });
    setCreating(false);
  }

  const filters: Array<{ key: Filter; label: string }> = [
    { key: "open", label: `未完成 ${stats.open}` },
    { key: "done", label: `已完成 ${stats.completed}` },
    { key: "overdue", label: `已逾期 ${stats.overdue}` },
    { key: "all", label: `全部 ${stats.total}` },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="任务面板"
        description="按优先级排序，点开任务可以看到它来自哪条通知的哪句话。"
        action={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              <Plus size={15} aria-hidden="true" />
              新增任务
            </button>
            <Link
              href="/parse"
              className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              解析通知
            </Link>
          </div>
        }
      />

      {/* 存储不可用提示 */}
      {!storageAvailable && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            当前浏览器无法写入本地存储（可能是隐私模式或空间已满）。
            你可以正常操作，但刷新后数据不会保留。
          </span>
        </div>
      )}

      {/* 筛选 */}
      <div className="flex flex-wrap items-center gap-2">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={`rounded-full px-3 py-1.5 text-sm transition ${
              filter === f.key
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300"
            }`}
          >
            {f.label}
          </button>
        ))}

        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as Priority | "all")}
          aria-label="按优先级筛选"
          className="ml-auto rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
        >
          <option value="all">全部优先级</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p === "high" ? "高" : p === "medium" ? "中" : "低"}
            </option>
          ))}
        </select>

        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="按分类筛选"
          className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
        >
          <option value="all">全部分类</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="搜索任务、要求、原文…"
          aria-label="搜索任务"
          className="w-48 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
        />
      </div>

      {/* 列表 */}
      {state.tasks.length === 0 ? (
        <EmptyState
          title="还没有任何任务"
          description="解析一条校园通知自动生成待办，也可以点右上角「新增任务」手动添加。"
          action={
            <Link
              href="/parse"
              className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              去解析通知
            </Link>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState title="当前筛选条件下没有任务" description="换个筛选条件或清空搜索词试试。" />
      ) : (
        <ul className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {visible.map((task) => {
            const overdue = isOverdue(task, now);
            const open = expanded === task.id;

            return (
              <li key={task.id} className="px-4 py-3">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => toggleTask(task.id)}
                    aria-label={
                      task.completed ? `取消完成：${task.title}` : `标记完成：${task.title}`
                    }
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
                        className={`text-sm font-medium ${
                          task.completed ? "text-zinc-400 line-through" : ""
                        }`}
                      >
                        {task.title}
                      </span>
                      <PriorityBadge priority={task.priority} />
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {task.category}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span
                        className={`inline-flex items-center gap-1 text-xs ${
                          overdue
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-zinc-500 dark:text-zinc-400"
                        }`}
                      >
                        {overdue && <TriangleAlert size={12} aria-hidden="true" />}
                        {task.deadlineDate === null
                          ? "无截止日期"
                          : `${task.deadlineDate}${
                              task.deadlineTime === null ? "" : ` ${task.deadlineTime}`
                            }`}
                        {task.deadlineDate !== null && (
                          <>
                            <span className="text-zinc-400">·</span>
                            {describeRemaining(task, now)}
                          </>
                        )}
                      </span>
                      {task.requirements.length > 0 && (
                        <span className="text-xs text-zinc-500 dark:text-zinc-400">
                          📎 {task.requirements.join("、")}
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setExpanded(open ? null : task.id)}
                        aria-expanded={open}
                        className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        查看原文依据
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(task)}
                        className="inline-flex items-center gap-1 text-xs text-zinc-600 hover:underline dark:text-zinc-300"
                      >
                        <Pencil size={12} />
                        编辑
                      </button>
                    </div>

                    {open && (
                      <div className="mt-2 space-y-2 rounded-lg bg-zinc-50 p-3 text-xs dark:bg-zinc-800/60">
                        {task.evidence.length === 0 ? (
                          <p className="text-zinc-500">未提供原文依据</p>
                        ) : (
                          task.evidence.map((q, idx) => (
                            <blockquote
                              key={`${idx}-${q}`}
                              className="border-l-2 border-emerald-500 pl-2 text-zinc-700 dark:text-zinc-200"
                            >
                              {q}
                            </blockquote>
                          ))
                        )}
                        {task.uncertainFields.length > 0 && (
                          <p className="text-amber-700 dark:text-amber-400">
                            待确认：{task.uncertainFields.join("；")}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => deleteTask(task.id)}
                    aria-label={`删除任务：${task.title}`}
                    className="shrink-0 rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 编辑弹窗 */}
      {editing !== null && (
        <TaskEditorDialog
          title="编辑任务"
          initial={toDraft(editing)}
          onCancel={() => setEditing(null)}
          onSubmit={handleSaveEdit}
        />
      )}

      {/* 新增弹窗 */}
      {creating && (
        <TaskEditorDialog
          title="新增任务"
          initial={emptyDraft()}
          onCancel={() => setCreating(false)}
          onSubmit={handleCreate}
        />
      )}
    </div>
  );
}

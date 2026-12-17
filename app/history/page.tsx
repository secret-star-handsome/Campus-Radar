"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";

import { EmptyState, PageHeader } from "@/components/ui";
import { useAppState } from "@/components/state-provider";
import { formatLocalDateTime } from "@/lib/calendar";
import { compareTasks } from "@/lib/task-date";

/**
 * 通知历史（2.7）。
 *
 * - 按解析时间倒序展示通知列表。
 * - 展开可看通知原文、关联任务、以及解析出的补充信息。
 * - `parsedAt` 是 ISO UTC，展示前转成本地时间，避免用户看到 UTC 字符串。
 */

export default function HistoryPage() {
  const { state, deleteNotice } = useAppState();
  const [expanded, setExpanded] = useState<string | null>(null);

  /** 按解析时间倒序；同一时间用 id 兜底保证顺序稳定。 */
  const notices = useMemo(
    () =>
      [...state.notices].sort((a, b) => {
        if (a.parsedAt !== b.parsedAt) return a.parsedAt < b.parsedAt ? 1 : -1;
        return a.id < b.id ? 1 : -1;
      }),
    [state.notices],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="通知历史"
        description="所有解析过的通知都存在本地浏览器里，可随时回看原文与关联任务。"
        action={
          <Link
            href="/parse"
            className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            解析新通知
          </Link>
        }
      />

      {notices.length === 0 ? (
        <EmptyState
          title="还没有解析记录"
          description="解析过的通知会出现在这里，方便你回头核对原文。"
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
        <ul className="space-y-3">
          {notices.map((notice) => {
            const tasks = state.tasks
              .filter((t) => t.noticeId === notice.id)
              .sort(compareTasks);
            const done = tasks.filter((t) => t.completed).length;
            const open = expanded === notice.id;

            return (
              <li
                key={notice.id}
                className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-start gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold">{notice.title}</h2>
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {notice.category}
                      </span>
                    </div>

                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      解析于 {formatLocalDateTime(notice.parsedAt)}
                      {notice.publishDate !== null && ` · 发布于 ${notice.publishDate}`}
                      {" · "}
                      {tasks.length} 项待办，已完成 {done}
                    </p>

                    {notice.summary.length > 0 && (
                      <p className="mt-1 line-clamp-2 text-sm text-zinc-600 dark:text-zinc-300">
                        {notice.summary}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : notice.id)}
                    aria-expanded={open}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 text-xs hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    {open ? "收起" : "原文"}
                  </button>

                  <button
                    type="button"
                    onClick={() => deleteNotice(notice.id)}
                    aria-label={`删除通知：${notice.title}`}
                    className="shrink-0 rounded-full border border-rose-300 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/50"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                {open && (
                  <div className="space-y-3 border-t border-zinc-200 p-4 dark:border-zinc-800">
                    {/* 原文 */}
                    <div>
                      <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                        通知原文
                      </p>
                      <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-50 p-3 text-xs leading-6 dark:bg-zinc-800/60">
                        {notice.content}
                      </pre>
                    </div>

                    {/* 关联任务 */}
                    <div>
                      <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                        关联任务（{tasks.length}）
                      </p>
                      {tasks.length === 0 ? (
                        <p className="mt-1 text-xs text-zinc-500">
                          这条通知没有保存任何任务。
                        </p>
                      ) : (
                        <ul className="mt-1 space-y-1">
                          {tasks.map((task) => (
                            <li
                              key={task.id}
                              className="flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300"
                            >
                              <span>{task.completed ? "✅" : "⬜"}</span>
                              <span className={task.completed ? "line-through" : ""}>
                                {task.title}
                              </span>
                              <span className="text-zinc-400">
                                {task.deadlineDate === null
                                  ? "无截止日期"
                                  : `${task.deadlineDate}${
                                      task.deadlineTime === null ? "" : ` ${task.deadlineTime}`
                                    }`}
                              </span>
                              {task.uncertainFields.length > 0 && (
                                <span className="text-amber-600 dark:text-amber-400">
                                  待确认
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

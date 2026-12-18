"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";

import { PriorityBadge } from "@/components/ui";
import { describeIssues, validateTasksForSave } from "@/lib/parse-validate";
import { removeUncertainEntries } from "@/lib/uncertain-fields";
import type { ParseNoticeData, Priority, Task } from "@/types";

/**
 * 解析结果组件（2.5）。
 *
 * 可编辑字段严格映射 1.2 的 Task 字段：
 *   title / deadlineDate / deadlineTime / priority / requirements
 * 不引入 location / materials / priorityOverride 等协议外字段。
 *
 * evidence 与 uncertainFields 不可编辑：前者来自原文（编辑会破坏可回溯性），
 * 后者是模型的不确定标记，用户改动对应字段后由本组件自动移除。
 */

export type DraftTask = Task;

const PRIORITY_OPTIONS: Array<{ value: Priority; label: string }> = [
  { value: "high", label: "高" },
  { value: "medium", label: "中" },
  { value: "low", label: "低" },
];

/** 从 generalInformation 里按前缀取条目，用于派生展示地点/材料（不写入 Task）。 */
function pickByPrefix(items: string[], prefixes: string[]): string[] {
  return items
    .filter((item) => prefixes.some((p) => item.startsWith(p)))
    .map((item) => item.replace(new RegExp(`^(${prefixes.join("|")})\\s*[：:]?\\s*`), "").trim())
    .filter((v) => v.length > 0);
}

/**
 * 判断一条 uncertainFields 条目是否描述指定字段。
 *
 * 规则实现见 `lib/uncertain-fields.ts`——单独成模块便于测试。
 */
export { uncertainEntryMatches } from "@/lib/uncertain-fields";

/** 单条待办的可编辑行。 */
function DraftTaskRow({
  task,
  selected,
  hasIssue,
  onToggleSelect,
  onChange,
  onRemove,
}: {
  task: DraftTask;
  selected: boolean;
  /** 该任务是否存在阻塞入库的问题（如空标题）。 */
  hasIssue: boolean;
  onToggleSelect: (id: string) => void;
  onChange: (id: string, patch: Partial<Task>) => void;
  onRemove: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  /**
   * 要求/材料的原始文本。
   *
   * 不能直接用 `task.requirements.join("\n")` 作为输入框受控值：这样每次按键都会
   * 经过「拆分 → 去空行 → 再拼接」，用户按下回车产生的末尾换行会被立刻吞掉，
   * 无法新增一行。这里保留输入原文，只把拆分后的数组同步进任务。
   */
  const [reqText, setReqText] = useState(() => task.requirements.join("\n"));

  /** 修改字段时，把描述该字段的 uncertainFields 条目移除（它已经确定了）。 */
  function patch(field: keyof Task, value: unknown, fieldNames: string[]) {
    const nextUncertain = removeUncertainEntries(task.uncertainFields, fieldNames);
    onChange(task.id, { [field]: value, uncertainFields: nextUncertain });
  }

  /** 修改截止日期；清空日期时一并清空时间，避免残留时间把输入框锁死。 */
  function handleDateChange(raw: string) {
    if (raw !== "") {
      patch("deadlineDate", raw, ["deadlineDate"]);
      return;
    }
    const clearedFields =
      task.deadlineTime !== null ? ["deadlineDate", "deadlineTime"] : ["deadlineDate"];
    onChange(task.id, {
      deadlineDate: null,
      deadlineTime: null,
      uncertainFields: removeUncertainEntries(task.uncertainFields, clearedFields),
    });
  }

  return (
    <li
      className={`rounded-lg border p-3 ${
        hasIssue
          ? "border-rose-300 bg-rose-50/40 dark:border-rose-900 dark:bg-rose-950/20"
          : "border-zinc-200 dark:border-zinc-700"
      }`}
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(task.id)}
          className="mt-1.5 size-4 shrink-0 accent-emerald-600"
          aria-label={`选择任务：${task.title}`}
        />

        <div className="min-w-0 flex-1 space-y-2">
          {/* 标题 */}
          <input
            value={task.title}
            onChange={(e) => patch("title", e.target.value, ["title"])}
            maxLength={100}
            aria-label="任务标题"
            className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium hover:border-zinc-200 focus:border-emerald-500 focus:outline-none dark:hover:border-zinc-700"
          />

          {/* 日期 / 时间 / 优先级 */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={task.deadlineDate ?? ""}
              onChange={(e) => handleDateChange(e.target.value)}
              aria-label="截止日期"
              className="rounded border border-zinc-300 bg-white px-1.5 py-1 dark:border-zinc-700 dark:bg-zinc-950"
            />
            <input
              type="time"
              value={task.deadlineTime ?? ""}
              onChange={(e) =>
                patch("deadlineTime", e.target.value === "" ? null : e.target.value, [
                  "deadlineTime",
                ])
              }
              disabled={task.deadlineDate === null}
              aria-label="截止时间"
              className="rounded border border-zinc-300 bg-white px-1.5 py-1 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-950"
            />
            {task.deadlineDate === null && (
              <span className="text-zinc-400">无截止日期</span>
            )}

            <select
              value={task.priority}
              onChange={(e) => patch("priority", e.target.value as Priority, ["priority"])}
              aria-label="优先级"
              className="rounded border border-zinc-300 bg-white px-1.5 py-1 dark:border-zinc-700 dark:bg-zinc-950"
            >
              {PRIORITY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>

            <PriorityBadge priority={task.priority} />
          </div>

          {/* 要求（多行，每行一个 requirements 项） */}
          <div>
            <label className="text-xs text-zinc-500">要求 / 材料（每行一条）</label>
            <textarea
              value={reqText}
              onChange={(e) => {
                const raw = e.target.value;
                setReqText(raw);
                patch(
                  "requirements",
                  raw
                    .split("\n")
                    .map((s) => s.trim())
                    .filter((s) => s.length > 0),
                  ["requirements"],
                );
              }}
              rows={2}
              aria-label="要求与材料"
              className="mt-0.5 w-full resize-y rounded border border-zinc-300 bg-white px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>

          {/* 原文依据（只读） */}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline dark:text-emerald-400"
          >
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            查看原文依据
          </button>
          {expanded && (
            <div className="space-y-1 rounded bg-zinc-50 p-2 text-xs dark:bg-zinc-800/60">
              {task.evidence.length === 0 ? (
                <p className="text-zinc-500">未提供原文依据</p>
              ) : (
                task.evidence.map((quote, idx) => (
                  <blockquote
                    key={`${idx}-${quote}`}
                    className="border-l-2 border-emerald-500 pl-2 text-zinc-700 dark:text-zinc-200"
                  >
                    {quote}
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
          onClick={() => onRemove(task.id)}
          aria-label={`删除任务：${task.title}`}
          className="shrink-0 rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </li>
  );
}

/** 解析结果面板：展示 notice 信息 + 可编辑待办 + 选择确认。 */
export function ParseResultPanel({
  data,
  tasks,
  selected,
  onTaskChange,
  onTaskRemove,
  onToggleSelect,
  onToggleAll,
  onConfirm,
  onSaveNoticeOnly,
  onDiscard,
  confirming,
}: {
  data: ParseNoticeData;
  tasks: DraftTask[];
  selected: Set<string>;
  onTaskChange: (id: string, patch: Partial<Task>) => void;
  onTaskRemove: (id: string) => void;
  onToggleSelect: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  onConfirm: () => void;
  onSaveNoticeOnly: () => void;
  onDiscard: () => void;
  confirming: boolean;
}) {
  const { notice, targetAudience, generalInformation, uncertainFields } = data;

  /**
   * 地点/材料从 generalInformation 的「地点：」「材料：」前缀派生展示，不写入 Task。
   *
   * 这些条目已经在下方「地点」「材料」两栏里单独展示，就不再重复出现在
   * 「补充信息」列表中，避免同一信息出现两次。
   */
  const LOCATION_PREFIXES = ["地点", "地址", "会场"];
  const MATERIAL_PREFIXES = ["材料", "携带"];

  const locations = pickByPrefix(generalInformation, LOCATION_PREFIXES);
  const materials = pickByPrefix(generalInformation, MATERIAL_PREFIXES);

  const isDerivedEntry = (item: string): boolean =>
    [...LOCATION_PREFIXES, ...MATERIAL_PREFIXES].some((p) => item.startsWith(p));

  const otherInformation = generalInformation.filter((item) => !isDerivedEntry(item));

  /**
   * 实时校验选中任务。
   *
   * 放在渲染期计算而非确认时才算，这样用户清空标题就能立刻看到红字提示，
   * 而不是点「加入我的待办」才发现失败。
   */
  const selectedTasks = tasks.filter((t) => selected.has(t.id));
  const blockingIssues = validateTasksForSave(selectedTasks);

  const allSelected = tasks.length > 0 && tasks.every((t) => selected.has(t.id));

  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      {/* 通知基本信息 */}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{notice.title}</h2>
        <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          {notice.category}
        </span>
      </div>

      <p className="text-sm text-zinc-600 dark:text-zinc-300">{notice.summary}</p>

      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-zinc-500">适用对象</dt>
          <dd>{targetAudience.length > 0 ? targetAudience : "未识别"}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">发布日期</dt>
          <dd>{notice.publishDate ?? "未提供"}</dd>
        </div>
        {locations.length > 0 && (
          <div>
            <dt className="text-xs text-zinc-500">地点</dt>
            <dd>{locations.join("；")}</dd>
          </div>
        )}
        {materials.length > 0 && (
          <div>
            <dt className="text-xs text-zinc-500">材料</dt>
            <dd>{materials.join("；")}</dd>
          </div>
        )}
      </dl>

      {otherInformation.length > 0 && (
        <div>
          <p className="text-xs text-zinc-500">补充信息</p>
          <ul className="mt-1 list-inside list-disc text-sm text-zinc-600 dark:text-zinc-300">
            {otherInformation.map((info, idx) => (
              <li key={`${idx}-${info}`}>{info}</li>
            ))}
          </ul>
        </div>
      )}

      {uncertainFields.length > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          需要确认：{uncertainFields.join("；")}
        </p>
      )}

      {/* 待办草稿 */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            待办草稿（{tasks.length} 项，可编辑，取消勾选可跳过）
          </h3>
          {tasks.length > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(e) => onToggleAll(e.target.checked)}
                className="size-3.5 accent-emerald-600"
              />
              全选
            </label>
          )}
        </div>

        {tasks.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-zinc-300 px-3 py-4 text-center text-sm text-zinc-500 dark:border-zinc-700">
            这条通知没有识别出需要执行的待办
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {tasks.map((task) => (
              <DraftTaskRow
                key={task.id}
                task={task}
                selected={selected.has(task.id)}
                hasIssue={blockingIssues.some((i) => i.taskId === task.id)}
                onToggleSelect={onToggleSelect}
                onChange={onTaskChange}
                onRemove={onTaskRemove}
              />
            ))}
          </ul>
        )}
      </div>

      {/* 入库前校验：实时提示选中任务里的问题，避免点确认才失败 */}
      {blockingIssues.length > 0 && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
        >
          有 {blockingIssues.length} 处问题需要先修正：{describeIssues(blockingIssues)}
        </p>
      )}

      {/* 确认交互 */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={selected.size === 0 || confirming || blockingIssues.length > 0}
          title={
            blockingIssues.length > 0 ? "请先修正上方标记的问题" : undefined
          }
          className="rounded-full bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          加入我的待办（{selected.size}）
        </button>
        <button
          type="button"
          onClick={onSaveNoticeOnly}
          disabled={confirming}
          className="rounded-full border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          只保存通知
        </button>
        <button
          type="button"
          onClick={onDiscard}
          disabled={confirming}
          className="rounded-full border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          放弃
        </button>
      </div>
    </section>
  );
}

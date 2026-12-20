"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, Sparkles } from "lucide-react";

import { ParseResultPanel } from "@/components/parse-result-panel";
import { PageHeader } from "@/components/ui";
import { useAppState } from "@/components/state-provider";
import { useToday } from "@/components/use-today";
import { useAiSettings, useServerAiDefault } from "@/lib/ai-settings";
import { describeIssues, validateTasksForSave } from "@/lib/parse-validate";
import { parseNoticeResponseSchema } from "@/lib/schemas";
import type { ParseNoticeResponse, Task } from "@/types";

/** 解析结果（从响应 schema 推导，避免手写重复类型）。 */
type ParseData = Extract<ParseNoticeResponse, { ok: true }>["data"];

type KeyIssue = "missing" | "invalid" | null;

/** 通知正文最大长度，与后端 Zod 约束一致。 */
const CONTENT_MAX = 20_000;

/**
 * 通知解析页面（2.5）。
 *
 * 流程：粘贴原文 + 选发布日期 → 解析（BYOK）→ 展示结果 → 编辑 / 勾选 → 确认入库。
 * 缺 Key 时禁用解析并引导去设置页。
 */
export default function ParsePage() {
  const router = useRouter();
  const { addNotice } = useAppState();
  const today = useToday();
  const aiSettings = useAiSettings();
  const serverAi = useServerAiDefault();

  const [content, setContent] = useState("");
  const [publishDate, setPublishDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyIssue, setKeyIssue] = useState<KeyIssue>(null);

  const [result, setResult] = useState<ParseData | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // 本地保存了 Key 用它；否则服务端配置了默认 Key（.env.local）也能解析
  const hasKey = aiSettings !== null || serverAi.available;
  const canParse = hasKey && content.trim().length > 0 && !busy;
  const aiLabel =
    aiSettings !== null
      ? `AI：${aiSettings.model}`
      : serverAi.available
        ? `AI：服务端默认（${serverAi.defaultModel}）`
        : "未配置 AI Key";

  /** 调用解析接口。 */
  async function handleParse() {
    if (!hasKey) {
      setKeyIssue("missing");
      return;
    }

    if (content.trim().length === 0) {
      setError("请先粘贴通知原文");
      return;
    }

    setBusy(true);
    setError(null);
    setKeyIssue(null);
    setResult(null);
    setTasks([]);
    setSelected(new Set());

    try {
      const response = await fetch("/api/parse-notice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          publishDate: publishDate.length === 0 ? null : publishDate,
          // BYOK：Key 随本次请求发送，服务端用完即弃；
          // 未配置本地 Key 时传空值，由服务端回退到默认 Key 与默认模型
          ai: aiSettings ?? { provider: "deepseek", apiKey: "", model: "" },
        }),
      });

      const json: unknown = await response.json();
      const checked = parseNoticeResponseSchema.safeParse(json);

      if (!checked.success) {
        setError("服务端返回的数据格式不符合约定");
        return;
      }

      const payload = checked.data;

      if (!payload.ok) {
        switch (payload.error.code) {
          case "AI_CONFIG_MISSING":
            setKeyIssue("missing");
            return;
          case "AI_AUTH_FAILED":
            setKeyIssue("invalid");
            return;
          case "AI_PROVIDER_UNSUPPORTED":
            // 供应商不支持 ≠ Key 无效，单独提示，避免误导用户去改 Key
            setError("当前 AI 供应商不受支持，本期仅支持 DeepSeek");
            return;
          default:
            setError(payload.error.message);
            return;
        }
      }

      setResult(payload.data);
      setTasks(payload.data.tasks);
      setSelected(new Set(payload.data.tasks.map((t) => t.id)));
    } catch {
      setError("网络请求失败，请检查服务是否运行");
    } finally {
      setBusy(false);
    }
  }

  /** 修改单条待办。 */
  function handleTaskChange(id: string, patch: Partial<Task>) {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }

  /** 删除待办并同步取消勾选。 */
  function handleTaskRemove(id: string) {
    setTasks((prev) => prev.filter((t) => t.id !== id));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function handleToggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleToggleAll(checked: boolean) {
    setSelected(checked ? new Set(tasks.map((t) => t.id)) : new Set());
  }

  /**
   * 确认：先校验选中任务，通过后写入 localStorage 并跳任务面板。
   *
   * 必须校验：`taskSchema.title` 有 `.min(1)`，若允许空标题入库，
   * 下次读取时整个状态会 safeParse 失败并回退空状态，导致用户数据丢失。
   */
  function handleConfirm() {
    if (result === null) return;

    const chosen = tasks.filter((t) => selected.has(t.id));
    const issues = validateTasksForSave(chosen);

    if (issues.length > 0) {
      setError(describeIssues(issues));
      return;
    }

    setError(null);
    addNotice(result.notice, chosen);
    router.push("/tasks");
  }

  /** 只保存通知，不保存任务。 */
  function handleSaveNoticeOnly() {
    if (result === null) return;

    setError(null);
    addNotice(result.notice, []);
    router.push("/history");
  }

  /** 放弃本次结果。 */
  function handleDiscard() {
    setResult(null);
    setTasks([]);
    setSelected(new Set());
    setError(null);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="解析通知"
        description="粘贴通知原文，AI 会提取时间、适用对象与要求，并拆成待办。"
        action={
          <Link
            href="/settings"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs ${
              hasKey
                ? "border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
            }`}
          >
            <KeyRound size={13} aria-hidden="true" />
            {aiLabel}
          </Link>
        }
      />

      {/* 输入区 */}
      <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <label htmlFor="notice-content" className="block text-sm font-medium text-zinc-700 dark:text-zinc-200">
          通知原文
        </label>
        <textarea
          id="notice-content"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={10}
          maxLength={CONTENT_MAX}
          placeholder="把校园通知整段粘贴到这里……"
          className="mt-1.5 w-full resize-y rounded-lg border border-zinc-300 bg-white p-3 text-sm leading-6 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-950"
        />
        <div className="mt-1 flex justify-between text-xs text-zinc-400">
          <span>
            {content.trim().length} / {CONTENT_MAX}
          </span>
          {content.length > 0 && (
            <button type="button" onClick={() => setContent("")} className="hover:underline">
              清空
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label
              htmlFor="publish-date"
              className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
            >
              发布日期
            </label>
            <input
              id="publish-date"
              type="date"
              value={publishDate}
              onChange={(e) => setPublishDate(e.target.value)}
              className="mt-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>
          <button
            type="button"
            onClick={() => setPublishDate(today ?? "")}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            用今天
          </button>

          <button
            type="button"
            onClick={() => void handleParse()}
            disabled={!canParse}
            className="inline-flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            {busy ? "解析中…" : "开始解析"}
          </button>
        </div>

        {error !== null && (
          <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
            {error}
          </p>
        )}

        {keyIssue !== null && (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <KeyRound size={16} className="shrink-0" aria-hidden="true" />
            <span className="flex-1">
              {keyIssue === "missing"
                ? "还没有配置 AI Key，服务端也未配置默认 Key。请填写后再解析通知。"
                : "当前 API Key 无法使用（无效或没有权限）。请到设置页检查。"}
            </span>
            <Link
              href="/settings"
              className="rounded-full bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
            >
              去设置 AI Key
            </Link>
          </div>
        )}
      </section>

      {/* 结果区 */}
      {result !== null && (
        <ParseResultPanel
          data={result}
          tasks={tasks}
          selected={selected}
          onTaskChange={handleTaskChange}
          onTaskRemove={handleTaskRemove}
          onToggleSelect={handleToggleSelect}
          onToggleAll={handleToggleAll}
          onConfirm={handleConfirm}
          onSaveNoticeOnly={handleSaveNoticeOnly}
          onDiscard={handleDiscard}
          confirming={false}
        />
      )}
    </div>
  );
}

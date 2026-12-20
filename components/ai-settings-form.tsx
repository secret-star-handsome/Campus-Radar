"use client";

import { useState } from "react";
import { Check, Eye, EyeOff, Loader2, Trash2, TriangleAlert } from "lucide-react";

import { AI_PROVIDER_PRESETS } from "@/lib/ai-providers";
import {
  clearAiSettings,
  maskApiKey,
  saveAiSettings,
  useAiSettings,
  useServerAiDefault,
} from "@/lib/ai-settings";
import { aiProviderConfigSchema, aiRequestConfigSchema } from "@/lib/schemas";
import type { AiProviderConfig } from "@/types";

type Feedback = {
  kind: "idle" | "info" | "success" | "error";
  text: string;
};

type TestConnectionResult =
  | { ok: true; data: { model: string; latencyMs: number } }
  | { ok: false; error: { message?: string } };

/**
 * 供应商固定为 deepseek（2.10）。
 *
 * 用常量而非可选状态：本期只有一种供应商，直接禁用下拉比允许切换再校验更可靠，
 * 也从根上满足「非 deepseek provider 无法提交」。
 */
const PROVIDER: AiProviderConfig["provider"] = "deepseek";

export default function AiSettingsForm() {
  const savedSettings = useAiSettings();
  const serverAi = useServerAiDefault();
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [feedback, setFeedback] = useState<Feedback>({
    kind: "idle",
    text: "",
  });

  const preset = AI_PROVIDER_PRESETS[PROVIDER];

  function currentConfig(): AiProviderConfig {
    return {
      provider: PROVIDER,
      apiKey: apiKey.trim() || savedSettings?.apiKey || "",
      model: model.trim() || savedSettings?.model || preset.defaultModel,
    };
  }

  /** 测试连接：允许 Key 为空（走服务端默认 Key），仅校验格式。 */
  function validateForTest(): AiProviderConfig | null {
    const result = aiRequestConfigSchema.safeParse(currentConfig());

    if (!result.success) {
      setFeedback({
        kind: "error",
        text: result.error.issues[0]?.message ?? "AI 配置不完整",
      });
      return null;
    }

    if (!result.data.apiKey && !serverAi.available) {
      setFeedback({
        kind: "error",
        text: "请填写 API Key（服务端未配置默认 Key）",
      });
      return null;
    }

    return result.data;
  }

  /** 保存到本地浏览器：必须填写真实 Key。 */
  function validateForSave(): AiProviderConfig | null {
    const result = aiProviderConfigSchema.safeParse(currentConfig());

    if (!result.success) {
      setFeedback({
        kind: "error",
        text: result.error.issues[0]?.message ?? "AI 配置不完整",
      });
      return null;
    }

    return result.data;
  }

  async function handleSave() {
    const config = validateForSave();
    if (!config) return;

    setBusy("save");
    setFeedback({ kind: "info", text: "正在保存到本机浏览器…" });

    try {
      saveAiSettings(config);
      setApiKey("");
      setModel("");
      setShowKey(false);
      setFeedback({
        kind: "success",
        text: "已保存。Key 只存在当前浏览器，不会上传到服务器存储。",
      });
    } catch {
      setFeedback({ kind: "error", text: "保存失败，请检查浏览器存储权限" });
    } finally {
      setBusy(null);
    }
  }

  async function handleTestConnection() {
    const config = validateForTest();
    if (!config) return;

    setBusy("test");
    setFeedback({ kind: "info", text: "正在测试连接…" });

    try {
      const response = await fetch("/api/ai/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      const result = (await response.json()) as TestConnectionResult;

      if (!result.ok) {
        setFeedback({
          kind: "error",
          text: result.error?.message ?? "连接失败，请检查 Key 与模型",
        });
        return;
      }

      setFeedback({
        kind: "success",
        text: `连接成功：${result.data.model}（${result.data.latencyMs} ms）`,
      });
    } catch {
      setFeedback({
        kind: "error",
        text: "无法连接测试接口，请确认服务已启动",
      });
    } finally {
      setBusy(null);
    }
  }

  function handleClear() {
    clearAiSettings();
    setApiKey("");
    setModel("");
    setShowKey(false);
    setFeedback({ kind: "info", text: "已清除本机保存的 AI 设置" });
  }

  return (
    <div className="space-y-5">
      {/* 供应商：固定 DeepSeek，不可切换 */}
      <div>
        <label
          htmlFor="ai-provider"
          className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
        >
          AI 供应商
        </label>
        <select
          id="ai-provider"
          value={PROVIDER}
          disabled
          className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        >
          {Object.values(AI_PROVIDER_PRESETS).map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          本期仅支持 DeepSeek，接口地址固定为 {preset.baseURL}
        </p>
      </div>

      {/* API Key */}
      <div>
        <label
          htmlFor="ai-api-key"
          className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
        >
          API Key
        </label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="ai-api-key"
            type={showKey ? "text" : "password"}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={
              savedSettings
                ? "留空则继续使用已保存的 Key"
                : serverAi.available
                  ? "留空则使用服务端默认 Key"
                  : "sk-..."
            }
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            aria-label={showKey ? "隐藏 Key" : "显示 Key"}
            className="shrink-0 rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
        {savedSettings !== null && (
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            已保存：<span className="font-mono">{maskApiKey(savedSettings.apiKey)}</span>
          </p>
        )}
        {savedSettings === null && serverAi.available && (
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            未保存本地 Key，当前使用服务端默认 Key（{serverAi.defaultModel}）；
            「测试连接」可直接检测服务端默认配置。
          </p>
        )}
      </div>

      {/* 模型 */}
      <div>
        <label
          htmlFor="ai-model"
          className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
        >
          模型
        </label>
        <input
          id="ai-model"
          list="ai-model-options"
          value={model || savedSettings?.model || preset.defaultModel}
          onChange={(event) => setModel(event.target.value)}
          placeholder={preset.defaultModel}
          className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-950"
        />
        <datalist id="ai-model-options">
          {preset.models.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          默认 {preset.defaultModel}；留空使用默认模型，如账号不支持可手动填写网关提供的其他模型。
        </p>
      </div>

      {/* 操作：窄屏时按钮自然换行，「清除」不再右推挤在一行 */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleSave}
          disabled={busy !== null}
          className="rounded-full bg-emerald-600 px-5 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy === "save" ? "保存中…" : "保存"}
        </button>
        <button
          type="button"
          onClick={handleTestConnection}
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          {busy === "test" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Check size={14} />
          )}
          测试连接
        </button>
        <button
          type="button"
          onClick={handleClear}
          disabled={busy !== null}
          className="inline-flex items-center gap-1 rounded-full border border-rose-300 px-4 py-2 text-sm text-rose-600 hover:bg-rose-50 disabled:opacity-50 sm:ml-auto dark:border-rose-900 dark:hover:bg-rose-950/50"
        >
          <Trash2 size={14} />
          清除 Key
        </button>
      </div>

      {/* 反馈 */}
      {feedback.text.length > 0 && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 text-sm ${
            feedback.kind === "error"
              ? "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
              : feedback.kind === "success"
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "bg-zinc-50 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
          }`}
        >
          {feedback.text}
        </p>
      )}

      {/* 安全提示 */}
      <div className="flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="space-y-1">
          <p>Key 只保存在当前浏览器的 localStorage，不会上传到服务器保存。</p>
          <p>解析通知时 Key 会随该次请求发给服务端调用一次 AI，用完即弃、不写日志。</p>
          <p>不填写时使用服务端在 .env.local 中配置的默认 Key，它不会下发到浏览器。</p>
          <p>请勿在公共电脑保存；如怀疑泄露，请到 DeepSeek 控制台吊销并重新生成。</p>
        </div>
      </div>
    </div>
  );
}

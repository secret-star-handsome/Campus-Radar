"use client";

import Link from "next/link";
import { useState } from "react";

import { AI_PROVIDER_PRESETS } from "@/lib/ai-providers";
import {
  clearAiSettings,
  maskApiKey,
  saveAiSettings,
  useAiSettings,
} from "@/lib/ai-settings";
import { aiProviderConfigSchema } from "@/lib/schemas";
import type { AiProviderConfig } from "@/types";

type Feedback = {
  kind: "idle" | "info" | "success" | "error";
  text: string;
};

type TestConnectionResult =
  | { ok: true; data: { model: string; latencyMs: number } }
  | { ok: false; error: { message?: string } };

const DEFAULT_PROVIDER: AiProviderConfig["provider"] = "deepseek";

export default function AiSettingsForm() {
  const savedSettings = useAiSettings();
  const [provider, setProvider] =
    useState<AiProviderConfig["provider"]>(DEFAULT_PROVIDER);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [feedback, setFeedback] = useState<Feedback>({
    kind: "idle",
    text: "",
  });

  const preset = AI_PROVIDER_PRESETS[provider];

  function currentConfig(): AiProviderConfig {
    return {
      provider,
      apiKey: apiKey.trim() || savedSettings?.apiKey || "",
      model: model.trim() || savedSettings?.model || preset.defaultModel,
    };
  }

  function validate(): AiProviderConfig | null {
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
    const config = validate();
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
    const config = validate();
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
    <div className="w-full max-w-xl space-y-8">
      <header className="space-y-2">
        <Link
          href="/"
          className="text-sm text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← 返回首页
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          AI 设置
        </h1>
        <p className="text-sm leading-6 text-zinc-600 dark:text-zinc-400">
          使用你自己的 DeepSeek API Key。Key 只保存在当前浏览器，不会写入服务端存储或日志。
        </p>
      </header>

      <section className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="space-y-2">
          <label
            htmlFor="ai-provider"
            className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
          >
            供应商
          </label>
          <select
            id="ai-provider"
            value={provider}
            onChange={(event) => {
              const next = event.target
                .value as AiProviderConfig["provider"];
              setProvider(next);
              setModel(AI_PROVIDER_PRESETS[next].defaultModel);
            }}
            className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          >
            {Object.values(AI_PROVIDER_PRESETS).map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
            <option disabled value="__more">
              更多供应商（后续开放）
            </option>
          </select>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            本期仅开放 DeepSeek；Base URL 固定为 {preset.baseURL}。
          </p>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="ai-api-key"
            className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
          >
            API Key
          </label>
          <div className="flex gap-2">
            <input
              id="ai-api-key"
              type={showKey ? "text" : "password"}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                savedSettings
                  ? "留空则继续使用已保存的 Key"
                  : "sk-..."
              }
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm text-zinc-900 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
            <button
              type="button"
              onClick={() => setShowKey((value) => !value)}
              className="rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {showKey ? "隐藏" : "显示"}
            </button>
          </div>
          {savedSettings ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              已保存：{maskApiKey(savedSettings.apiKey)}
            </p>
          ) : null}
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            请勿在公共电脑保存；如怀疑泄露，请到 DeepSeek 控制台吊销并重新生成。
          </p>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="ai-model"
            className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
          >
            模型
          </label>
          <input
            id="ai-model"
            list="ai-model-options"
            value={model || savedSettings?.model || preset.defaultModel}
            onChange={(event) => setModel(event.target.value)}
            placeholder={preset.defaultModel}
            className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm text-zinc-900 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
          <datalist id="ai-model-options">
            {preset.models.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            默认 {preset.defaultModel}；如账号不支持，可改为 deepseek-chat 或 deepseek-reasoner。
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={busy !== null}
            className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {busy === "test" ? "测试中…" : "测试连接"}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={busy !== null}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            {busy === "save" ? "保存中…" : "保存"}
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={busy !== null}
            className="rounded-lg px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 dark:text-red-400 dark:hover:bg-red-950"
          >
            清除
          </button>
        </div>

        {feedback.text ? (
          <p
            role="status"
            className={
              feedback.kind === "error"
                ? "text-sm text-red-600 dark:text-red-400"
                : feedback.kind === "success"
                  ? "text-sm text-emerald-600 dark:text-emerald-400"
                  : "text-sm text-zinc-600 dark:text-zinc-400"
            }
          >
            {feedback.text}
          </p>
        ) : null}
      </section>
    </div>
  );
}

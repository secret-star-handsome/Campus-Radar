"use client";

import Link from "next/link";
import { KeyRound } from "lucide-react";

import AiSettingsForm from "@/components/ai-settings-form";
import { PageHeader } from "@/components/ui";
import { useAiSettings } from "@/lib/ai-settings";

/**
 * AI 设置页（2.10）。
 *
 * 与 2.4 的侧边栏布局配合：本页只渲染内容区，不再自带页面外壳与「返回首页」。
 */
export default function SettingsPage() {
  const settings = useAiSettings();

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI 设置"
        description="使用你自己的 DeepSeek API Key。Key 只保存在当前浏览器，不会写入服务端存储或日志。"
        action={
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs ${
              settings === null
                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                : "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
            }`}
          >
            <KeyRound size={13} aria-hidden="true" />
            {settings === null ? "未配置" : settings.model}
          </span>
        }
      />

      <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <AiSettingsForm />
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="font-semibold">还没有 Key？</h2>
        <p className="mt-2 text-zinc-600 dark:text-zinc-300">
          到{" "}
          <a
            href="https://platform.deepseek.com/api_keys"
            target="_blank"
            rel="noreferrer noopener"
            className="text-emerald-700 underline dark:text-emerald-400"
          >
            DeepSeek 开放平台
          </a>{" "}
          创建 API Key 后粘贴到上方。
        </p>
        <p className="mt-2 text-zinc-500 dark:text-zinc-400">
          未配置时，解析页的「开始解析」会提示先去设置，不会静默失败。返回{" "}
          <Link href="/parse" className="text-emerald-700 underline dark:text-emerald-400">
            解析通知
          </Link>
          。
        </p>
      </section>
    </div>
  );
}

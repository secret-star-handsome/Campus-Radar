"use client";

import Link from "next/link";
import { KeyRound } from "lucide-react";

import AiSettingsForm from "@/components/ai-settings-form";
import { PageHeader } from "@/components/ui";
import { useAiSettings, useServerAiDefault } from "@/lib/ai-settings";

/**
 * AI 设置页（2.10）。
 *
 * 与 2.4 的侧边栏布局配合：本页只渲染内容区，不再自带页面外壳与「返回首页」。
 */
export default function SettingsPage() {
  const settings = useAiSettings();
  const serverAi = useServerAiDefault();
  const usingServerDefault = settings === null && serverAi.available;

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI 设置"
        description="使用你自己的 DeepSeek API Key。Key 只保存在当前浏览器，不会写入服务端存储或日志；不填时使用服务端默认 Key。"
        action={
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs ${
              settings === null && !serverAi.available
                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                : "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
            }`}
          >
            <KeyRound size={13} aria-hidden="true" />
            {settings !== null
              ? settings.model
              : usingServerDefault
                ? `服务端默认（${serverAi.defaultModel}）`
                : "未配置"}
          </span>
        }
      />

      <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <AiSettingsForm />
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="font-semibold">还没有 Key？</h2>
        <p className="mt-2 text-zinc-600 dark:text-zinc-300">
          {usingServerDefault
            ? "服务端已配置默认 Key，不填写也可以直接解析通知；如需使用自己的 Key，可到 DeepSeek 开放平台创建后粘贴到上方覆盖。"
            : "到 DeepSeek 开放平台创建 API Key 后粘贴到上方。"}
        </p>
        <p className="mt-2 text-zinc-500 dark:text-zinc-400">
          未配置且服务端也没有默认 Key 时，解析页的「开始解析」会提示先去设置，不会静默失败。返回{" "}
          <Link href="/parse" className="text-emerald-700 underline dark:text-emerald-400">
            解析通知
          </Link>
          。
        </p>
      </section>
    </div>
  );
}

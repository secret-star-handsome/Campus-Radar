import type { Metadata } from "next";

import AiSettingsForm from "@/components/ai-settings-form";

export const metadata: Metadata = {
  title: "AI 设置 · 校园雷达",
  description: "配置自己的 DeepSeek API Key",
};

export default function SettingsPage() {
  return (
    <main className="flex min-h-screen justify-center bg-zinc-50 px-6 py-16 dark:bg-zinc-950">
      <AiSettingsForm />
    </main>
  );
}

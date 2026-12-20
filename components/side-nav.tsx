"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  FileText,
  History,
  LayoutDashboard,
  ListTodo,
  Menu,
  Settings,
  X,
} from "lucide-react";

import { maskApiKey, useAiSettings, useServerAiDefault } from "@/lib/ai-settings";

/**
 * 侧边栏导航（2.4）。
 *
 * 导航项严格按 1.4 v2：6 项，不含 profile / design。
 * 桌面端常驻左侧 240px；小屏折叠为抽屉。
 */
const NAV_ITEMS = [
  { href: "/", label: "工作台", icon: LayoutDashboard },
  { href: "/parse", label: "解析通知", icon: FileText },
  { href: "/tasks", label: "任务面板", icon: ListTodo },
  { href: "/calendar", label: "日历", icon: CalendarDays },
  { href: "/history", label: "通知历史", icon: History },
  { href: "/settings", label: "AI 设置", icon: Settings },
] as const;

export function SideNav() {
  const pathname = usePathname();
  const aiSettings = useAiSettings();
  const serverAi = useServerAiDefault();
  // 本地 Key 或服务端默认 Key 任一可用都算已配置
  const hasAi = aiSettings !== null || serverAi.available;
  const [mobileOpen, setMobileOpen] = useState(false);

  const nav = (
    <>
      <Link
        href="/"
        onClick={() => setMobileOpen(false)}
        className="flex items-center gap-2 px-3 py-1 text-base font-semibold text-zinc-900 dark:text-zinc-50"
      >
        <span aria-hidden="true" className="text-xl">
          📡
        </span>
        校园雷达
      </Link>
      <p className="mt-1 px-3 text-xs text-zinc-500 dark:text-zinc-400">通知 → 行动清单</p>

      <nav className="mt-5 flex-1 space-y-0.5" aria-label="主导航">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          const showDot = href === "/settings" && !hasAi;

          return (
            <Link
              key={href}
              href={href}
              onClick={() => setMobileOpen(false)}
              aria-current={active ? "page" : undefined}
              className={`relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${
                active
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }`}
            >
              <Icon size={16} aria-hidden="true" className="shrink-0" />
              <span className="flex-1">{label}</span>
              {showDot && (
                <span
                  className="size-1.5 rounded-full bg-amber-500"
                  aria-label="尚未配置 AI Key"
                />
              )}
            </Link>
          );
        })}
      </nav>

      <Link
        href="/settings"
        onClick={() => setMobileOpen(false)}
        className={`mt-3 block rounded-lg border p-3 text-xs transition ${
          !hasAi
            ? "border-amber-300 bg-amber-50 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40"
            : "border-zinc-200 bg-zinc-50 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800"
        }`}
      >
        <p className="flex items-center gap-1.5 font-medium">
          <Settings size={12} aria-hidden="true" />
          当前 AI：
          {aiSettings?.model ??
            (serverAi.available ? serverAi.defaultModel || "服务端默认" : "未配置")}
        </p>
        <p className="mt-1 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          {aiSettings !== null
            ? maskApiKey(aiSettings.apiKey)
            : serverAi.available
              ? "使用服务端默认 Key"
              : "点击配置 DeepSeek Key"}
        </p>
      </Link>
    </>
  );

  return (
    <>
      <aside className="hidden w-60 shrink-0 border-r border-zinc-200 bg-white lg:flex lg:flex-col dark:border-zinc-800 dark:bg-zinc-950">
        <div className="sticky top-0 flex h-screen flex-col p-3">{nav}</div>
      </aside>

      <div className="lg:hidden">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-zinc-200 bg-white/90 px-4 py-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="打开导航"
            className="rounded-lg border border-zinc-300 p-1.5 dark:border-zinc-700"
          >
            <Menu size={18} />
          </button>
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <span aria-hidden="true">📡</span>
            校园雷达
          </span>
        </header>

        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button
              type="button"
              aria-label="关闭导航"
              onClick={() => setMobileOpen(false)}
              className="absolute inset-0 bg-zinc-900/40"
            />
            <div className="absolute inset-y-0 left-0 flex w-64 flex-col bg-white p-3 shadow-xl dark:bg-zinc-950">
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="关闭导航"
                className="absolute right-2 top-2 rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X size={16} />
              </button>
              {nav}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

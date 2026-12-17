import type { Metadata } from "next";
import "./globals.css";

import { SideNav } from "@/components/side-nav";
import { StateProvider } from "@/components/state-provider";

export const metadata: Metadata = {
  title: "校园雷达 · Campus Radar",
  description: "AI 校园通知理解与个人事务管理平台",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-zinc-50 text-zinc-900 antialiased dark:bg-zinc-950 dark:text-zinc-50">
        <StateProvider>
          <div className="flex min-h-screen">
            <SideNav />
            <main className="min-w-0 flex-1">
              <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">{children}</div>
            </main>
          </div>
        </StateProvider>
      </body>
    </html>
  );
}

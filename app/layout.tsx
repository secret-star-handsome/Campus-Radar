import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "校园雷达 · Campus Radar",
  description: "AI 校园通知理解与个人事务管理平台",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}

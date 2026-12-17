"use client";

/**
 * 渲染期安全的「今天」。
 *
 * 两个要点：
 * 1. 预渲染安全：服务端快照为 null，客户端才给真实日期，避免 hydration 不一致。
 * 2. 跨天自动更新：订阅「窗口重新获得焦点」「页面可见性变化」和
 *    午夜定时器，页面跨过 00:00 或从后台切回时会自动刷新日期，
 *    不需要用户手动刷新。
 */

import { useSyncExternalStore } from "react";

import { todayString } from "@/lib/task-date";

/** 当前快照缓存，避免每次 getSnapshot 都新建字符串导致无谓重渲染。 */
let cachedToday: string | null = null;
/** 已经安排到下一个午夜的定时器。 */
let midnightTimer: ReturnType<typeof setTimeout> | null = null;

const listeners = new Set<() => void>();

function emit() {
  const next = todayString(new Date());
  if (next !== cachedToday) {
    cachedToday = next;
    for (const listener of listeners) listener();
  }
}

/** 安排到下一个本地午夜的定时器。 */
function scheduleMidnight(): void {
  if (typeof window === "undefined") return;

  if (midnightTimer !== null) {
    clearTimeout(midnightTimer);
  }

  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    1,
  );
  const delay = nextMidnight.getTime() - now.getTime();

  midnightTimer = setTimeout(() => {
    emit();
    scheduleMidnight();
  }, Math.max(delay, 1000));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  cachedToday ??= todayString(new Date());
  scheduleMidnight();

  // 从后台切回时可能已经跨天，立即检查一次
  const onWake = () => emit();

  window.addEventListener("focus", onWake);
  document.addEventListener("visibilitychange", onWake);

  return () => {
    listeners.delete(listener);
    window.removeEventListener("focus", onWake);
    document.removeEventListener("visibilitychange", onWake);

    if (listeners.size === 0 && midnightTimer !== null) {
      clearTimeout(midnightTimer);
      midnightTimer = null;
    }
  };
}

function getSnapshot(): string {
  cachedToday ??= todayString(new Date());
  return cachedToday;
}

function getServerSnapshot(): null {
  return null;
}

/** 返回今天的 `YYYY-MM-DD`；预渲染与首帧为 null，需做空值处理。 */
export function useToday(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

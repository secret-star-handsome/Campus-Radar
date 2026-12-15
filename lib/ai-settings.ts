import { useSyncExternalStore } from "react";

import { aiProviderConfigSchema } from "@/lib/schemas";
import type { AiProviderConfig } from "@/types";

/**
 * 前端 AI 设置存储（仅浏览器）。
 *
 * - 与 Notice / Task 数据分开存储；清除待办不会删除 AI Key。
 * - Key 只保存在当前浏览器 localStorage；服务端不持久化。
 * - 读取失败或格式非法时回退为 null，不抛错阻塞页面。
 */

export const AI_SETTINGS_STORAGE_KEY = "campus-radar.ai-settings.v1";

let cachedRaw: string | null | undefined;
let cachedValue: AiProviderConfig | null = null;
const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) listener();
}

function readSnapshot(): AiProviderConfig | null {
  if (typeof window === "undefined") return null;

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
  } catch {
    raw = null;
  }

  if (raw === cachedRaw) return cachedValue;
  cachedRaw = raw;

  if (!raw) {
    cachedValue = null;
    return null;
  }

  try {
    const parsed = aiProviderConfigSchema.safeParse(JSON.parse(raw));
    cachedValue = parsed.success ? parsed.data : null;
  } catch {
    cachedValue = null;
  }

  return cachedValue;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === AI_SETTINGS_STORAGE_KEY) {
      cachedRaw = undefined;
      listener();
    }
  };

  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** React 组件中读取当前浏览器保存的 AI 设置；未配置时返回 null。 */
export function useAiSettings(): AiProviderConfig | null {
  return useSyncExternalStore(subscribe, readSnapshot, () => null);
}

export function loadAiSettings(): AiProviderConfig | null {
  return readSnapshot();
}

export function saveAiSettings(settings: AiProviderConfig): void {
  const parsed = aiProviderConfigSchema.parse(settings);
  window.localStorage.setItem(
    AI_SETTINGS_STORAGE_KEY,
    JSON.stringify(parsed),
  );
  cachedRaw = undefined;
  emitChange();
}

export function clearAiSettings(): void {
  window.localStorage.removeItem(AI_SETTINGS_STORAGE_KEY);
  cachedRaw = undefined;
  emitChange();
}

/** 只用于展示，不要把完整 Key 放进页面文本。 */
export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "********";
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

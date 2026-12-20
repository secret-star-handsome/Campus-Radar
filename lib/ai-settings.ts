import { useEffect, useState, useSyncExternalStore } from "react";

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

/**
 * 服务端默认 AI 配置探测（GET /api/ai/defaults）。
 * 浏览器没有保存本地 Key 时，只要服务端配置了 DEEPSEEK_API_KEY 就能直接解析。
 * 只拿布尔值与默认模型，Key 本身永远不下发到浏览器。
 */
export type ServerAiDefault = {
  /** 是否已完成探测；探测完成前不应把它当作「未配置」展示 */
  loaded: boolean;
  /** 服务端是否配置了默认 Key */
  available: boolean;
  defaultModel: string;
};

const SERVER_AI_DEFAULT_PENDING: ServerAiDefault = {
  loaded: false,
  available: false,
  defaultModel: "",
};
const SERVER_AI_DEFAULT_UNAVAILABLE: ServerAiDefault = {
  loaded: true,
  available: false,
  defaultModel: "",
};

let serverAiDefaultCache: ServerAiDefault | null = null;
let serverAiDefaultPromise: Promise<ServerAiDefault> | null = null;

function loadServerAiDefault(): Promise<ServerAiDefault> {
  if (serverAiDefaultPromise === null) {
    serverAiDefaultPromise = fetch("/api/ai/defaults", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return SERVER_AI_DEFAULT_UNAVAILABLE;
        const data: unknown = await response.json();
        if (typeof data !== "object" || data === null) {
          return SERVER_AI_DEFAULT_UNAVAILABLE;
        }
        const record = data as {
          hasDefaultKey?: unknown;
          defaultModel?: unknown;
        };
        const result: ServerAiDefault = {
          loaded: true,
          available: record.hasDefaultKey === true,
          defaultModel:
            typeof record.defaultModel === "string" ? record.defaultModel : "",
        };
        serverAiDefaultCache = result;
        return result;
      })
      .catch(() => SERVER_AI_DEFAULT_UNAVAILABLE);
  }
  return serverAiDefaultPromise;
}

/** 在客户端组件中读取服务端默认 Key 是否可用；SSR 阶段返回加载中状态。 */
export function useServerAiDefault(): ServerAiDefault {
  const [state, setState] = useState<ServerAiDefault>(
    () => serverAiDefaultCache ?? SERVER_AI_DEFAULT_PENDING,
  );

  useEffect(() => {
    // 已有缓存时初始 state 已是最新值，无需在 effect 里同步 setState
    if (serverAiDefaultCache !== null) return;
    let alive = true;
    void loadServerAiDefault().then((value) => {
      if (alive) setState(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  return serverAiDefaultCache ?? state;
}

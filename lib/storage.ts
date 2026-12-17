import { z } from "zod";

import { noticeSchema, taskSchema } from "@/lib/schemas";
import type { Notice, Task } from "@/types";

/**
 * localStorage 中的持久化结构（2.4 / 2.6）。
 *
 * - 只存协议内的 `Notice` / `Task`，不额外发明字段。
 * - 读写边界都用 Zod 校验，数据损坏时回退为空状态而不是让页面崩溃。
 */
export const storedStateSchema = z.object({
  version: z.literal(1),
  notices: z.array(noticeSchema),
  tasks: z.array(taskSchema),
});

export type StoredState = z.infer<typeof storedStateSchema>;

export const STORAGE_KEY = "campus-radar.state.v1";

/** 空状态。 */
export function emptyState(): StoredState {
  return { version: 1, notices: [], tasks: [] };
}

let cached: StoredState | null = null;
const listeners = new Set<() => void>();

/** 从 localStorage 读取并校验，失败返回空状态。 */
function readFromStorage(): StoredState {
  if (typeof window === "undefined") return emptyState();

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return emptyState();
  }

  if (raw === null || raw.length === 0) return emptyState();

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return emptyState();
  }

  const parsed = storedStateSchema.safeParse(json);
  return parsed.success ? parsed.data : emptyState();
}

/** 落盘；配额超限或隐私模式下静默失败，不影响内存状态。 */
function writeToStorage(state: StoredState): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略：保证 UI 不崩
  }
}

/**
 * 探测 localStorage 是否真的可写（2.6）。
 *
 * 隐私模式 / 配额耗尽 / 被策略禁用时，`getItem` 可能不抛错但 `setItem` 会。
 * 页面据此提示用户「数据不会被保存」，而不是让用户误以为存上了。
 *
 * 注意：探测本身会写一次 localStorage，**不要把它当作渲染快照直接调用**，
 * 否则每次渲染都会 setItem/removeItem。结果会被缓存，见 `getStorageAvailability`。
 */
export function isStorageAvailable(): boolean {
  if (typeof window === "undefined") return false;

  const probe = "__campus_radar_probe__";

  try {
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

/** 探测结果缓存；`null` 表示尚未探测过。 */
let storageAvailableCache: boolean | null = null;

/**
 * 取缓存的可用性；首次调用时探测一次，之后直接返回缓存。
 *
 * 作为 `useSyncExternalStore` 的 getSnapshot 使用时，必须保证：
 * - 同一渲染周期内多次调用返回同一值（不产生副作用）；
 * - 值稳定，不会因每次调用而改变导致无限重渲染。
 */
export function getStorageAvailability(): boolean {
  storageAvailableCache ??= isStorageAvailable();
  return storageAvailableCache;
}

/** 服务端与首帧固定返回 true，避免 hydration 不一致。 */
export function getStorageAvailabilityServer(): true {
  return true;
}

/** useSyncExternalStore 订阅函数。 */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  const onStorage = (event: StorageEvent): void => {
    if (event.key === STORAGE_KEY) {
      cached = readFromStorage();
      listener();
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }

  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

/** 客户端快照：复用缓存保证引用稳定。 */
export function getSnapshot(): StoredState {
  cached ??= readFromStorage();
  return cached;
}

const EMPTY_SNAPSHOT: StoredState = { version: 1, notices: [], tasks: [] };

/** 服务端快照：恒为空，保证 hydration 一致。 */
export function getServerSnapshot(): StoredState {
  return EMPTY_SNAPSHOT;
}

/** 更新缓存、落盘并通知订阅者。 */
export function setState(next: StoredState): void {
  cached = next;
  writeToStorage(next);
  for (const listener of listeners) listener();
}

/** 新增一条通知及其任务。同 id 会覆盖。 */
export function addNotice(state: StoredState, notice: Notice, tasks: Task[]): StoredState {
  const notices = [...state.notices.filter((n) => n.id !== notice.id), notice];
  const keep = new Set(notices.map((n) => n.id));

  return {
    ...state,
    notices,
    tasks: [...state.tasks.filter((t) => t.noticeId !== notice.id && keep.has(t.noticeId)), ...tasks],
  };
}

/** 切换任务完成状态。 `completedAt` 不在协议内，故只改 `completed`。 */
export function toggleTaskCompleted(state: StoredState, taskId: string): StoredState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId ? { ...task, completed: !task.completed } : task,
    ),
  };
}

/** 编辑任务的可变字段（2.6）。只允许协议内字段。 */
export function updateTask(state: StoredState, taskId: string, patch: Partial<Task>): StoredState {
  return {
    ...state,
    tasks: state.tasks.map((task) => (task.id === taskId ? { ...task, ...patch, id: task.id } : task)),
  };
}

/**
 * 手动新增一条任务（2.6）。
 *
 * 需要一个 `noticeId`，因为协议里 Task 必须挂在某条通知下。
 * 若用户没有解析过任何通知，调用方应先创建一条「手动创建」的占位通知。
 */
export function addTask(state: StoredState, task: Task): StoredState {
  return { ...state, tasks: [...state.tasks, task] };
}

/** 删除任务。 */
export function removeTask(state: StoredState, taskId: string): StoredState {
  return { ...state, tasks: state.tasks.filter((task) => task.id !== taskId) };
}

/** 删除通知及其全部任务。 */
export function removeNotice(state: StoredState, noticeId: string): StoredState {
  return {
    notices: state.notices.filter((notice) => notice.id !== noticeId),
    version: 1,
    tasks: state.tasks.filter((task) => task.noticeId !== noticeId),
  };
}

/** 清空全部数据（不影响 AI Key）。 */
export function clearState(): StoredState {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 忽略
    }
  }
  return emptyState();
}

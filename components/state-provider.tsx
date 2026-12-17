"use client";

/**
 * 全局状态容器（2.4 / 2.6）。
 *
 * localStorage 是外部数据源，用 useSyncExternalStore 订阅而不是在 effect 里 setState，
 * 既满足 React 19 的 hydration 规则，也不会引发级联渲染。
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  addNotice as addNoticeToState,
  addTask as addTaskToState,
  clearState,
  getServerSnapshot,
  getSnapshot,
  getStorageAvailability,
  getStorageAvailabilityServer,
  removeNotice as removeNoticeFromState,
  removeTask as removeTaskFromState,
  setState,
  subscribe,
  toggleTaskCompleted,
  updateTask as updateTaskInState,
  type StoredState,
} from "@/lib/storage";
import type { Notice, Task } from "@/types";

type StateContextValue = {
  state: StoredState;
  /** localStorage 是否可写；false 时页面应提示数据不会被保存。 */
  storageAvailable: boolean;
  addNotice: (notice: Notice, tasks: Task[]) => void;
  addTask: (task: Task) => void;
  updateTask: (taskId: string, patch: Partial<Task>) => void;
  toggleTask: (taskId: string) => void;
  deleteTask: (taskId: string) => void;
  deleteNotice: (noticeId: string) => void;
  reset: () => void;
};

const StateContext = createContext<StateContextValue | null>(null);

export function StateProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  // 用缓存版本作为快照：内部只在首次调用时探测一次，之后纯读取缓存，
  // 不会在每次渲染时都 setItem/removeItem 写一遍 localStorage。
  const storageAvailable = useSyncExternalStore(
    subscribe,
    getStorageAvailability,
    getStorageAvailabilityServer,
  );

  const addNotice = useCallback((notice: Notice, tasks: Task[]) => {
    setState(addNoticeToState(getSnapshot(), notice, tasks));
  }, []);

  const addTask = useCallback((task: Task) => {
    setState(addTaskToState(getSnapshot(), task));
  }, []);

  const updateTask = useCallback((taskId: string, patch: Partial<Task>) => {
    setState(updateTaskInState(getSnapshot(), taskId, patch));
  }, []);

  const toggleTask = useCallback((taskId: string) => {
    setState(toggleTaskCompleted(getSnapshot(), taskId));
  }, []);

  const deleteTask = useCallback((taskId: string) => {
    setState(removeTaskFromState(getSnapshot(), taskId));
  }, []);

  const deleteNotice = useCallback((noticeId: string) => {
    setState(removeNoticeFromState(getSnapshot(), noticeId));
  }, []);

  const reset = useCallback(() => {
    setState(clearState());
  }, []);

  const value = useMemo(
    () => ({
      state,
      storageAvailable,
      addNotice,
      addTask,
      updateTask,
      toggleTask,
      deleteTask,
      deleteNotice,
      reset,
    }),
    [
      state,
      storageAvailable,
      addNotice,
      addTask,
      updateTask,
      toggleTask,
      deleteTask,
      deleteNotice,
      reset,
    ],
  );

  return <StateContext.Provider value={value}>{children}</StateContext.Provider>;
}

/** 读取全局状态；必须在 StateProvider 内使用。 */
export function useAppState(): StateContextValue {
  const context = useContext(StateContext);

  if (context === null) {
    throw new Error("useAppState 必须在 StateProvider 内使用");
  }

  return context;
}

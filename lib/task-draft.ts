/**
 * 任务草稿的转换与校验（2.6）。
 *
 * 抽成独立的纯逻辑模块：
 * - 不依赖 React，可被 Node 直接测试；
 * - 可编辑字段严格映射 1.2 的 Task 字段。
 */

import type { Priority, Task } from "@/types";

/** 表单草稿。 */
export type TaskDraft = {
  title: string;
  category: string;
  deadlineDate: string;
  deadlineTime: string;
  priority: Priority;
  requirements: string;
};

/** 把已保存的 Task 转为表单草稿。 */
export function toDraft(task: Task): TaskDraft {
  return {
    title: task.title,
    category: task.category,
    deadlineDate: task.deadlineDate ?? "",
    deadlineTime: task.deadlineTime ?? "",
    priority: task.priority,
    requirements: task.requirements.join("\n"),
  };
}

/** 空草稿，用于新增。 */
export function emptyDraft(category = "生活服务"): TaskDraft {
  return {
    title: "",
    category,
    deadlineDate: "",
    deadlineTime: "",
    priority: "medium",
    requirements: "",
  };
}

/** 校验草稿；返回错误文案，通过则返回 null。 */
export function validateDraft(draft: TaskDraft): string | null {
  if (draft.title.trim().length === 0) return "任务标题不能为空";
  if (draft.title.length > 100) return "任务标题不能超过 100 字";
  if (draft.deadlineTime.length > 0 && draft.deadlineDate.length === 0) {
    return "填写截止时间前请先选择日期";
  }

  return null;
}

/** 把草稿转成 Task 的可变字段补丁。 */
export function draftToPatch(draft: TaskDraft): Partial<Task> {
  return {
    title: draft.title.trim(),
    category: draft.category.trim() || "生活服务",
    deadlineDate: draft.deadlineDate.length === 0 ? null : draft.deadlineDate,
    deadlineTime:
      draft.deadlineDate.length === 0 || draft.deadlineTime.length === 0
        ? null
        : draft.deadlineTime,
    priority: draft.priority,
    requirements: draft.requirements
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  };
}

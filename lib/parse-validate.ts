/**
 * 解析结果校验（2.5）。
 *
 * 抽成纯逻辑模块的原因：入库前的校验是数据安全的最后一道闸门，
 * 必须有独立可测的实现，而不是散落在组件里。
 *
 * 背景：`taskSchema.title` 有 `.min(1)` 约束。如果允许空标题入库，
 * 下次读取时整个 `storedStateSchema.safeParse` 会失败并回退空状态，
 * 导致用户所有数据丢失。所以必须在写入前拦住。
 */

import { dateOnlySchema, timeOnlySchema, taskSchema } from "@/lib/schemas";
import type { Task } from "@/types";

export type TaskIssue = {
  taskId: string;
  /** 任务标题，便于错误提示定位。 */
  taskTitle: string;
  field: string;
  message: string;
};

/**
 * 校验单条任务是否满足入库条件。
 *
 * 只校验用户在解析页可能改坏的字段：title / deadlineDate / deadlineTime /
 * priority / requirements。evidence 与 uncertainFields 不由用户编辑。
 */
export function validateTaskForSave(task: Task): TaskIssue[] {
  const issues: TaskIssue[] = [];
  const taskTitle = task.title.trim() || "（无标题）";

  if (task.title.trim().length === 0) {
    issues.push({
      taskId: task.id,
      taskTitle,
      field: "title",
      message: "任务标题不能为空",
    });
  }

  if (task.deadlineDate !== null) {
    const r = dateOnlySchema.safeParse(task.deadlineDate);
    if (!r.success) {
      issues.push({
        taskId: task.id,
        taskTitle,
        field: "deadlineDate",
        message: "截止日期格式必须为 YYYY-MM-DD",
      });
    }
  }

  if (task.deadlineTime !== null) {
    const r = timeOnlySchema.safeParse(task.deadlineTime);
    if (!r.success) {
      issues.push({
        taskId: task.id,
        taskTitle,
        field: "deadlineTime",
        message: "截止时间格式必须为 HH:mm",
      });
    }

    // 有时间必须有日期，否则无法计算紧迫度
    if (task.deadlineDate === null) {
      issues.push({
        taskId: task.id,
        taskTitle,
        field: "deadlineDate",
        message: "填写截止时间时必须同时选择日期",
      });
    }
  }

  return issues;
}

/**
 * 校验一组待入库任务。
 *
 * 除逐条校验外，还会用真正的 `taskSchema` 做一次整体校验，
 * 确保不会因为某个字段被改坏而在读取时炸掉整个存储。
 */
export function validateTasksForSave(tasks: Task[]): TaskIssue[] {
  const issues: TaskIssue[] = [];

  for (const task of tasks) {
    issues.push(...validateTaskForSave(task));

    // 逐条过 schema，兜住上面没覆盖到的约束
    const parsed = taskSchema.safeParse(task);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path.join(".") || "task";
        // 避免与上面的自定义提示重复
        if (issues.some((i) => i.taskId === task.id && i.field === field)) continue;

        issues.push({
          taskId: task.id,
          taskTitle: task.title.trim() || "（无标题）",
          field,
          message: issue.message,
        });
      }
    }
  }

  return issues;
}

/** 把校验问题汇总成一句可展示的提示。 */
export function describeIssues(issues: TaskIssue[]): string {
  if (issues.length === 0) return "";

  const first = issues[0];
  const more = issues.length > 1 ? `（另有 ${issues.length - 1} 处问题）` : "";

  return `「${first.taskTitle}」${first.message}${more}`;
}

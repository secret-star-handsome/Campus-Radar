import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { POST as parseNoticePOST } from "../app/api/parse-notice/route";
import { POST as testConnectionPOST } from "../app/api/ai/test-connection/route";
import { AI_PROVIDER_PRESETS } from "../lib/ai-providers";
import {
  AI_SETTINGS_STORAGE_KEY,
  clearAiSettings,
  loadAiSettings,
  maskApiKey,
  saveAiSettings,
} from "../lib/ai-settings";
import { buildMonthGrid, daysInMonth, formatLocalDateTime, shiftMonth } from "../lib/calendar";
import { createId } from "../lib/id";
import { validateTasksForSave } from "../lib/parse-validate";
import {
  parseNoticeResponseSchema,
  testConnectionResponseSchema,
} from "../lib/schemas";
import {
  STORAGE_KEY,
  storedStateSchema,
  addNotice,
  addTask,
  clearState,
  emptyState,
  getSnapshot,
  removeNotice,
  removeTask,
  setState,
  toggleTaskCompleted,
  updateTask,
} from "../lib/storage";
import { draftToPatch, emptyDraft, toDraft, validateDraft } from "../lib/task-draft";
import { compareTasks, daysUntil, describeRemaining, isOverdue, todayString } from "../lib/task-date";
import { computeStats, groupByUrgency, pickTodayTasks, pickUpcoming } from "../lib/task-stats";
import { removeUncertainEntries, uncertainEntryMatches } from "../lib/uncertain-fields";
import type { AiProviderConfig, Notice, ParseNoticeData, Task } from "../types";

/**
 * SANG-20（3.4）全流程端到端测试。
 *
 * 覆盖：真实 Route Handler + 本地 mock DeepSeek 上游 → 响应校验 → 用户编辑 →
 * 入库校验 → localStorage 写入/读取校验 → 待办增删改/完成 → BYOK 存储分离 →
 * 日期/日历/统计纯逻辑 → 关键异常与凭据安全。
 *
 * 不依赖真实 API Key 与浏览器；浏览器层交互由 3.4 验收记录中的 CDP 实测另行覆盖。
 * 运行：npm run test:e2e
 */

const KEY = "sk-test-e2e-1234567890";
const WRONG_KEY = "sk-wrong-key-99999999";
const NOTICE = [
  "关于2026年秋季学期国家助学金申请工作的通知",
  "",
  "各位同学：",
  "",
  "请于2026年12月15日17:00前登录学生资助系统填写《国家助学金申请表》，并将纸质版申请表提交至学院学生工作办公室。逾期不再受理。",
  "",
  "另请于12月20日前关注学院后续通知，参加资助政策宣讲会，具体时间另行通知。",
  "",
  "学生工作处",
  "2026-12-10",
].join("\n");

const VALID_AI = {
  noticeTitle: "关于2026年秋季学期国家助学金申请工作的通知",
  category: "奖学金助学金",
  targetAudience: "全日制在校本科生",
  summary: "请符合条件的学生于12月15日前完成国家助学金申请。",
  actionItems: [
    {
      title: "登录系统填写申请表并提交纸质版",
      deadlineDate: "2026-12-15",
      deadlineTime: "17:00",
      priority: "medium",
      requirements: ["《国家助学金申请表》", "纸质版申请表"],
      evidence: [
        "请于2026年12月15日17:00前登录学生资助系统填写《国家助学金申请表》，并将纸质版申请表提交至学院学生工作办公室。",
      ],
      uncertainFields: [],
    },
    {
      title: "参加资助政策宣讲会",
      deadlineDate: null,
      deadlineTime: null,
      priority: "low",
      requirements: [],
      evidence: ["参加资助政策宣讲会，具体时间另行通知"],
      uncertainFields: ["actionItems[1].deadlineDate: 原文表述为「另行通知」，无法确定具体日期"],
    },
    {
      title: "关注学院后续通知",
      deadlineDate: "2026-12-30",
      deadlineTime: null,
      priority: "high",
      requirements: [],
      evidence: ["关注学院后续通知"],
      uncertainFields: [],
    },
  ],
  generalInformation: ["地点：学院学生工作办公室", "主办：学生工作处", "其他：逾期不再受理"],
  uncertainFields: [],
};

type Mode = "ok" | "auth" | "rate" | "empty" | "truncated" | "bad-json" | "schema" | "error" | "echo-key";
let mode: Mode = "ok";

type MockLog = {
  authOk: boolean;
  model: unknown;
  temperature: unknown;
  maxTokens: unknown;
  responseFormat: unknown;
  ping: boolean;
  userTextLength: number;
};
const mockLogs: MockLog[] = [];

/* ────────────────────────── 浏览器环境垫片 ────────────────────────── */

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  get length(): number {
    return this.map.size;
  }
}

const memoryStorage = new MemoryStorage();
const fakeWindow = {
  localStorage: memoryStorage,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};
Object.defineProperty(globalThis, "window", {
  value: fakeWindow,
  configurable: true,
  writable: true,
});

/* ────────────────────────── 本地 mock 上游 ────────────────────────── */

const server = http.createServer((req, res) => {
  if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
    res.writeHead(404);
    res.end();
    return;
  }

  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const body = JSON.parse(raw) as {
      model?: unknown;
      temperature?: unknown;
      max_tokens?: unknown;
      response_format?: unknown;
      messages?: Array<{ role?: string; content?: string }>;
    };
    const userText = (body.messages ?? [])
      .filter((m) => m.role === "user")
      .map((m) => m.content ?? "")
      .join("\n");
    const auth = String(req.headers.authorization ?? "");
    mockLogs.push({
      authOk: auth === `Bearer ${KEY}`,
      model: body.model,
      temperature: body.temperature,
      maxTokens: body.max_tokens,
      responseFormat: body.response_format,
      ping: userText.trim() === "ping",
      userTextLength: userText.length,
    });

    if (mode === "auth" || auth !== `Bearer ${KEY}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "invalid api key", type: "authentication_error" } }));
      return;
    }
    if (mode === "rate") {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "rate limit", type: "rate_limit_error" } }));
      return;
    }
    if (mode === "error") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "boom", type: "server_error" } }));
      return;
    }

    let content: string;
    let finishReason = "stop";
    if (userText.trim() === "ping") {
      content = "pong";
    } else if (mode === "empty") {
      content = "";
    } else if (mode === "truncated") {
      content = '{"noticeTitle": "截断';
      finishReason = "length";
    } else if (mode === "bad-json") {
      content = "这不是 JSON";
    } else if (mode === "schema") {
      content = JSON.stringify({ noticeTitle: "缺字段" });
    } else if (mode === "echo-key") {
      const leaked = "sk-leaked-abcdefghijklmnop1234";
      content = JSON.stringify({
        ...VALID_AI,
        summary: `模型复述了 apiKey = ${leaked}`,
      });
    } else {
      content = JSON.stringify(VALID_AI);
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "chatcmpl-e2e",
        object: "chat.completion",
        created: 1,
        model: body.model,
        choices: [
          { index: 0, message: { role: "assistant", content }, finish_reason: finishReason },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }),
    );
  });
});

/* ────────────────────────── 工具函数 ────────────────────────── */

const results: Array<{ name: string; ok: boolean }> = [];

async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`  FAIL  ${name}`);
    console.log(`        ${error instanceof Error ? error.message : String(error)}`);
  }
}

function callRoute(
  handler: (request: Request) => Promise<Response>,
  path: string,
  body: unknown,
): Promise<{ status: number; cacheControl: string | null; text: string; json: unknown }> {
  const request = new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return handler(request).then(async (response) => {
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
      text,
      json,
    };
  });
}

const goodAi: AiProviderConfig = { provider: "deepseek", apiKey: KEY, model: "deepseek-flash" };
const validBody = { content: NOTICE, publishDate: "2026-12-10", ai: goodAi };

async function parseOk(body: unknown = validBody): Promise<ParseNoticeData> {
  const res = await callRoute(parseNoticePOST, "/api/parse-notice", body);
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.text}`);
  assert.equal(res.cacheControl, "no-store");
  const parsed = parseNoticeResponseSchema.parse(res.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error("unreachable");
  return parsed.data;
}

/* ────────────────────────── 主流程 ────────────────────────── */

async function main() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  const originalBaseURL = AI_PROVIDER_PRESETS.deepseek.baseURL;
  const originalDefaultKey = process.env.DEEPSEEK_API_KEY;
  AI_PROVIDER_PRESETS.deepseek.baseURL = `http://127.0.0.1:${address.port}`;
  process.env.DEEPSEEK_TIMEOUT_MS = "5000";
  process.env.DEEPSEEK_MAX_RETRIES = "0";
  // 缺 Key 用例不受本机导出的环境变量影响
  delete process.env.DEEPSEEK_API_KEY;

  try {
    memoryStorage.clear();
    setState(emptyState());

    console.log("\n一、API 全流程与归一化（真实 Route Handler + mock 上游）");

    let first: ParseNoticeData | null = null;
    let second: ParseNoticeData | null = null;

    await check("连接测试：正确 Key → 200，响应符合协议且不含 Key", async () => {
      const res = await callRoute(testConnectionPOST, "/api/ai/test-connection", goodAi);
      assert.equal(res.status, 200);
      assert.equal(res.cacheControl, "no-store");
      const parsed = testConnectionResponseSchema.parse(res.json);
      assert.equal(parsed.ok, true);
      if (!parsed.ok) return;
      assert.equal(parsed.data.provider, "deepseek");
      assert.equal(parsed.data.model, "deepseek-flash");
      assert.ok(parsed.data.latencyMs >= 0);
      assert.ok(!res.text.includes(KEY));
      const ping = mockLogs.filter((l) => l.ping).at(-1);
      // 推理模型会先消耗 reasoning token，测试连接上限已从 8 调到 256
      assert.ok(ping && ping.authOk && ping.maxTokens === 256 && ping.temperature === 0);
    });

    await check("解析正常通知：200 + 协议校验 + 多任务/日期/优先级/依据归一化", async () => {
      const data = await parseOk();
      first = data;
      assert.equal(data.notice.title, VALID_AI.noticeTitle);
      assert.equal(data.notice.category, "奖学金助学金");
      assert.equal(data.notice.publishDate, "2026-12-10");
      assert.equal(data.notice.content, NOTICE);
      assert.equal(data.notice.id.length, 36);
      assert.equal(data.targetAudience, "全日制在校本科生");
      assert.deepEqual(data.generalInformation, VALID_AI.generalInformation);
      assert.equal(data.tasks.length, 3);

      const [t0, t1, t2] = data.tasks;
      assert.equal(t0.deadlineDate, "2026-12-15");
      assert.equal(t0.deadlineTime, "17:00");
      assert.equal(t0.priority, "high"); // 12-10 → 12-15 共 5 天
      assert.deepEqual(t0.requirements, ["《国家助学金申请表》", "纸质版申请表"]);
      assert.equal(t0.noticeId, data.notice.id);
      assert.equal(t1.deadlineDate, null);
      assert.equal(t1.priority, "medium"); // 无日期 low，但全文含「逾期不再受理」只升到 medium
      assert.ok(t1.uncertainFields.some((s) => s.includes("deadlineDate")));
      assert.equal(t2.deadlineDate, null); // 模型编造 2026-12-30，无依据被置 null
      assert.ok(t2.uncertainFields.some((s) => s.includes("找不到日期依据")));
      assert.equal(new Set(data.tasks.map((t) => t.id)).size, 3);
      assert.ok(data.tasks.every((t) => t.completed === false && t.createdAt.endsWith("Z")));
      const log = mockLogs.filter((l) => !l.ping).at(-1);
      assert.ok(log);
      assert.equal(log.model, "deepseek-flash");
      assert.equal(log.temperature, 0.2);
      assert.equal(log.maxTokens, 8000);
      assert.deepEqual(log.responseFormat, { type: "json_object" });
      assert.equal(log.authOk, true);
    });

    await check("两次解析：notice.id 与 task.id 均不冲突", async () => {
      second = await parseOk();
      const a = first as ParseNoticeData;
      const b = second as ParseNoticeData;
      assert.notEqual(a.notice.id, b.notice.id);
      const idsA = new Set(a.tasks.map((t) => t.id));
      assert.ok(b.tasks.every((t) => !idsA.has(t.id)));
    });

    await check("空输入 / 超长 / 非法日期 / 缺配置 均返回正确错误码且 no-store", async () => {
      const cases: Array<[unknown, number, string]> = [
        [{ content: "", publishDate: null, ai: goodAi }, 400, "INVALID_REQUEST"],
        [{ content: "  \n ", publishDate: null, ai: goodAi }, 400, "INVALID_REQUEST"],
        [{ content: "字".repeat(20001), publishDate: null, ai: goodAi }, 400, "INVALID_REQUEST"],
        [{ content: "通知", publishDate: "2026-02-30", ai: goodAi }, 400, "INVALID_REQUEST"],
        [{ content: "通知", publishDate: null }, 400, "AI_CONFIG_MISSING"],
        [{ content: "通知", publishDate: null, ai: { ...goodAi, apiKey: "" } }, 400, "AI_CONFIG_MISSING"],
        [{ content: "通知", publishDate: null, ai: { ...goodAi, provider: "openai" } }, 400, "AI_PROVIDER_UNSUPPORTED"],
      ];
      for (const [body, status, code] of cases) {
        const res = await callRoute(parseNoticePOST, "/api/parse-notice", body);
        assert.equal(res.status, status, res.text);
        assert.equal(res.cacheControl, "no-store");
        const err = (res.json as { ok: false; error: { code: string } }).error;
        assert.equal(err.code, code);
        assert.ok(!res.text.includes(KEY));
      }
    });

    await check("正文含疑似凭据：拒绝且不调用模型", async () => {
      const before = mockLogs.length;
      const secret = "sk-abcdefghijklmnop123456";
      const res = await callRoute(parseNoticePOST, "/api/parse-notice", {
        content: `误贴了 apiKey = ${secret}，请删除`,
        publishDate: null,
        ai: goodAi,
      });
      assert.equal(res.status, 400);
      const err = (res.json as { error: { code: string; message: string } }).error;
      assert.equal(err.code, "INVALID_REQUEST");
      assert.ok(err.message.includes("疑似"));
      assert.ok(!res.text.includes(secret));
      assert.equal(mockLogs.length, before);
    });

    await check("上游异常映射：401 / 429 / 500 / 空 / 截断 / 非法 JSON / Schema", async () => {
      const cases: Array<[Mode, number, string]> = [
        ["auth", 401, "AI_AUTH_FAILED"],
        ["rate", 429, "AI_RATE_LIMITED"],
        ["error", 502, "UPSTREAM_ERROR"],
        ["empty", 502, "EMPTY_MODEL_OUTPUT"],
        ["truncated", 502, "MODEL_OUTPUT_TRUNCATED"],
        ["bad-json", 502, "MODEL_OUTPUT_INVALID"],
        ["schema", 502, "MODEL_OUTPUT_INVALID"],
      ];
      for (const [m, status, code] of cases) {
        mode = m;
        const res = await callRoute(parseNoticePOST, "/api/parse-notice", validBody);
        assert.equal(res.status, status, `${m}: ${res.text}`);
        assert.equal(res.cacheControl, "no-store");
        const err = (res.json as { error: { code: string } }).error;
        assert.equal(err.code, code, m);
        assert.ok(!res.text.includes(KEY));
      }
      mode = "ok";
    });

    await check("错误 Key 连接测试 → 401 且响应不含 Key", async () => {
      const res = await callRoute(testConnectionPOST, "/api/ai/test-connection", {
        ...goodAi,
        apiKey: WRONG_KEY,
      });
      assert.equal(res.status, 401);
      assert.equal((res.json as { error: { code: string } }).error.code, "AI_AUTH_FAILED");
      assert.ok(!res.text.includes(WRONG_KEY));
    });

    await check("模型复述凭据 → 200 且已脱敏", async () => {
      mode = "echo-key";
      const res = await callRoute(parseNoticePOST, "/api/parse-notice", validBody);
      mode = "ok";
      assert.equal(res.status, 200);
      assert.ok(!res.text.includes("sk-leaked-abcdefghijklmnop1234"));
      assert.ok(res.text.includes("已脱敏"));
    });

    console.log("\n二、用户编辑 → 入库校验 → 确认保存 → 持久化");

    await check("解析页编辑：改标题/日期/优先级/材料并清理对应 uncertainFields", async () => {
      const data = first as ParseNoticeData;
      const [t0, t1] = data.tasks;

      const edited0: Task = {
        ...t0,
        title: "登录系统填写申请表（已核对）",
        requirements: ["《国家助学金申请表》", "纸质版申请表", "身份证复印件"],
        uncertainFields: removeUncertainEntries(t0.uncertainFields, ["title", "requirements"]),
      };
      const edited1: Task = {
        ...t1,
        deadlineDate: "2026-12-25",
        deadlineTime: "09:30",
        priority: "high",
        requirements: ["携带学生证", "提前 10 分钟到场"],
        uncertainFields: removeUncertainEntries(t1.uncertainFields, ["deadlineDate"]),
      };

      assert.equal(edited1.uncertainFields.length, 0);
      assert.deepEqual(validateTasksForSave([edited0, edited1]), []);

      // 确认：只保存勾选的两条；第 3 条（编造日期）不勾选
      const next = addNotice(getSnapshot(), data.notice, [edited0, edited1]);
      setState(next);

      const raw = memoryStorage.getItem(STORAGE_KEY);
      assert.ok(raw);
      const parsed = storedStateSchema.parse(JSON.parse(raw));
      assert.equal(parsed.notices.length, 1);
      assert.equal(parsed.tasks.length, 2);
      assert.deepEqual(parsed.tasks.map((t) => t.title), [
        "登录系统填写申请表（已核对）",
        "参加资助政策宣讲会",
      ]);
      assert.ok(parsed.tasks.every((t) => t.noticeId === data.notice.id));
      const saved1 = parsed.tasks[1];
      assert.equal(saved1.deadlineDate, "2026-12-25");
      assert.equal(saved1.deadlineTime, "09:30");
      assert.deepEqual(saved1.uncertainFields, []);

      // 模拟刷新：重新解析 localStorage 内容并通过协议校验
      const reloaded = storedStateSchema.safeParse(JSON.parse(raw as string));
      assert.equal(reloaded.success, true);
      assert.ok(!(raw as string).includes(KEY));
    });

    await check("入库校验拦截：空标题 / 有时间无日期 / 非法日期", async () => {
      const base = (first as ParseNoticeData).tasks[0];
      const emptyTitle = validateTasksForSave([{ ...base, title: "   " }]);
      assert.ok(emptyTitle.some((i) => i.field === "title"));

      const timeNoDate = validateTasksForSave([{ ...base, deadlineDate: null, deadlineTime: "17:00" }]);
      assert.ok(timeNoDate.some((i) => i.field === "deadlineDate" && i.message.includes("必须同时选择日期")));

      const badDate = validateTasksForSave([{ ...base, deadlineDate: "2026-02-30" }]);
      assert.ok(badDate.some((i) => i.field === "deadlineDate"));
    });

    await check("uncertainFields 匹配与清理：兼容 actionItems[i]. 前缀与中英文冒号", async () => {
      assert.equal(uncertainEntryMatches("actionItems[0].deadlineDate: 另行通知", ["deadlineDate"]), true);
      assert.equal(uncertainEntryMatches("deadlineTime：原文只写下午", ["deadlineTime"]), true);
      assert.equal(uncertainEntryMatches("deadlineDate 需要人工确认", ["deadlineDate"]), false);
      assert.deepEqual(
        removeUncertainEntries(
          ["actionItems[0].deadlineDate: x", "deadlineTime: y", "actionItems[1].title: z"],
          ["deadlineDate"],
        ),
        ["deadlineTime: y", "actionItems[1].title: z"],
      );
    });

    await check("任务草稿：校验与转换（清空日期时时间一并置空）", async () => {
      const task = (first as ParseNoticeData).tasks[0];
      const draft = toDraft(task);
      assert.equal(validateDraft(draft), null);
      assert.equal(validateDraft({ ...emptyDraft(), title: "  " }), "任务标题不能为空");
      assert.equal(validateDraft({ ...emptyDraft(), title: "a".repeat(101) }), "任务标题不能超过 100 字");
      assert.equal(
        validateDraft({ ...emptyDraft(), title: "t", deadlineDate: "", deadlineTime: "09:00" }),
        "填写截止时间前请先选择日期",
      );
      const patch = draftToPatch({
        title: " 新标题 ",
        category: " ",
        deadlineDate: "",
        deadlineTime: "09:00",
        priority: "high",
        requirements: " 一 \n\n 二 ",
      });
      assert.equal(patch.title, "新标题");
      assert.equal(patch.category, "生活服务");
      assert.equal(patch.deadlineDate, null);
      assert.equal(patch.deadlineTime, null);
      assert.deepEqual(patch.requirements, ["一", "二"]);
    });

    console.log("\n三、待办增删改 / 完成状态 / 通知删除");

    await check("完成状态切换并持久化，可反复切换", async () => {
      const id = (first as ParseNoticeData).tasks[0].id;
      setState(toggleTaskCompleted(getSnapshot(), id));
      let state = storedStateSchema.parse(JSON.parse(memoryStorage.getItem(STORAGE_KEY) as string));
      assert.equal(state.tasks.find((t) => t.id === id)?.completed, true);
      setState(toggleTaskCompleted(getSnapshot(), id));
      state = storedStateSchema.parse(JSON.parse(memoryStorage.getItem(STORAGE_KEY) as string));
      assert.equal(state.tasks.find((t) => t.id === id)?.completed, false);
    });

    await check("编辑任务：补丁生效、id 不可被覆盖、持久化一致", async () => {
      const id = (first as ParseNoticeData).tasks[1].id;
      setState(
        updateTask(getSnapshot(), id, {
          title: "参加资助政策宣讲会（待定）",
          priority: "high",
          deadlineDate: "2026-12-25",
          deadlineTime: "09:30",
          id: "hijack",
        } as Partial<Task>),
      );
      const state = storedStateSchema.parse(JSON.parse(memoryStorage.getItem(STORAGE_KEY) as string));
      const task = state.tasks.find((t) => t.title === "参加资助政策宣讲会（待定）");
      assert.ok(task);
      assert.equal(task.id, id);
      assert.equal(task.priority, "high");
    });

    await check("手动新增任务 + 占位通知；删除任务与删除通知的级联正确", async () => {
      const manualNotice: Notice = {
        id: "manual-notice",
        title: "手动创建的任务",
        content: "用户手动添加",
        publishDate: null,
        category: "生活服务",
        summary: "用户手动创建",
        parsedAt: new Date().toISOString(),
      };
      const manualTask: Task = {
        id: createId(),
        noticeId: manualNotice.id,
        title: "手动任务",
        category: "生活服务",
        deadlineDate: null,
        deadlineTime: null,
        priority: "medium",
        requirements: [],
        evidence: [],
        uncertainFields: [],
        completed: false,
        createdAt: new Date().toISOString(),
      };
      let state = addNotice(getSnapshot(), manualNotice, []);
      state = addTask(state, manualTask);
      setState(state);
      let stored = storedStateSchema.parse(JSON.parse(memoryStorage.getItem(STORAGE_KEY) as string));
      assert.equal(stored.notices.length, 2);
      assert.equal(stored.tasks.length, 3);

      setState(removeTask(getSnapshot(), manualTask.id));
      stored = storedStateSchema.parse(JSON.parse(memoryStorage.getItem(STORAGE_KEY) as string));
      assert.equal(stored.tasks.length, 2);

      // 再挂一个手动任务，然后删除手动通知 → 只删它名下的任务
      setState(addTask(getSnapshot(), manualTask));
      setState(removeNotice(getSnapshot(), manualNotice.id));
      stored = storedStateSchema.parse(JSON.parse(memoryStorage.getItem(STORAGE_KEY) as string));
      assert.equal(stored.notices.length, 1);
      assert.equal(stored.tasks.length, 2);
      assert.ok(stored.tasks.every((t) => t.noticeId !== manualNotice.id));
    });

    console.log("\n四、BYOK 本地存储分离与掩码");

    await check("AI 设置与待办数据分 key 存储；清除待办不影响 Key，清除 Key 不影响待办", async () => {
      memoryStorage.clear();
      setState(emptyState());
      // 清空本地存储后模块缓存里仍是旧状态，这里直接重置为空并落盘
      setState(emptyState());
      memoryStorage.removeItem(STORAGE_KEY);
      memoryStorage.removeItem(AI_SETTINGS_STORAGE_KEY);

      saveAiSettings(goodAi);
      assert.deepEqual(loadAiSettings(), goodAi);
      assert.equal(memoryStorage.getItem(AI_SETTINGS_STORAGE_KEY) !== null, true);
      assert.equal(memoryStorage.getItem(STORAGE_KEY), null);

      const data = first as ParseNoticeData;
      setState(addNotice(getSnapshot(), data.notice, data.tasks.slice(0, 1)));
      assert.equal(memoryStorage.getItem(STORAGE_KEY) !== null, true);
      assert.equal(memoryStorage.getItem(AI_SETTINGS_STORAGE_KEY) !== null, true);

      setState(clearState());
      const state = storedStateSchema.parse(JSON.parse(memoryStorage.getItem(STORAGE_KEY) as string));
      assert.equal(state.notices.length, 0);
      assert.equal(state.tasks.length, 0);
      assert.deepEqual(loadAiSettings(), goodAi);

      clearAiSettings();
      assert.equal(loadAiSettings(), null);
      assert.equal(memoryStorage.getItem(AI_SETTINGS_STORAGE_KEY), null);
      assert.equal(memoryStorage.getItem(STORAGE_KEY) !== null, true);
    });

    await check("保存非法 AI 设置被 schema 拒绝；掩码不泄露原长", async () => {
      assert.throws(() =>
        saveAiSettings({ provider: "deepseek", apiKey: "123", model: "deepseek-flash" }),
      );
      assert.equal(maskApiKey("sk-test-e2e-1234567890"), "sk-****7890");
      assert.equal(maskApiKey("12345678"), "********");
      assert.equal(maskApiKey(""), "");
    });

    await check("本地数据损坏时 schema 校验失败（读取侧回退空状态的前提）", async () => {
      assert.equal(storedStateSchema.safeParse({ version: 2, notices: [], tasks: [] }).success, false);
      assert.equal(storedStateSchema.safeParse({ version: 1, notices: [], tasks: [{ id: 1 }] }).success, false);
      assert.equal(storedStateSchema.safeParse({ version: 1, notices: [], tasks: [] }).success, true);
    });

    console.log("\n五、日期 / 日历 / 统计纯逻辑");

    await check("日期工具：今天、剩余天数、逾期、排序", async () => {
      const now = new Date(2026, 11, 18, 0, 30);
      assert.equal(todayString(now), "2026-12-18");
      assert.equal(daysUntil("2026-12-25", now), 7);
      assert.equal(daysUntil(null, now), null);

      const tasks = (first as ParseNoticeData).tasks;
      const today: Task = { ...tasks[0], id: "today", deadlineDate: "2026-12-18" };
      const overdue: Task = { ...tasks[0], id: "overdue", deadlineDate: "2026-12-17" };
      const done: Task = { ...tasks[0], id: "done", deadlineDate: "2026-12-10", completed: true };
      const undated: Task = { ...tasks[1], id: "undated" };
      assert.equal(isOverdue(today, now), false);
      assert.equal(isOverdue(overdue, now), true);
      assert.equal(isOverdue(done, now), false);
      assert.equal(describeRemaining(today, now), "今天截止");
      assert.equal(describeRemaining(overdue, now), "已逾期 1 天");
      assert.equal(describeRemaining(done, now), "已完成");
      assert.equal(describeRemaining(undated, now), "无截止日期");

      const sorted = [undated, done, today, overdue].sort(compareTasks).map((t) => t.id);
      assert.deepEqual(sorted, ["overdue", "today", "undated", "done"]);
    });

    await check("日历网格：2026-12 周一为首日、补白、今天标记与跨年翻月", async () => {
      const grid = buildMonthGrid(2026, 12, "2026-12-18");
      assert.equal(grid.length % 7, 0);
      assert.equal(grid.length, 35);
      assert.deepEqual(grid[0], { date: "2026-11-30", inMonth: false, isToday: false });
      assert.deepEqual(grid[1], { date: "2026-12-01", inMonth: true, isToday: false });
      assert.equal(grid.filter((c) => c.isToday).length, 1);
      assert.equal(grid.find((c) => c.isToday)?.date, "2026-12-18");
      assert.equal(grid.at(-1)?.date, "2027-01-03");
      assert.equal(grid.at(-1)?.inMonth, false);

      assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
      assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
      assert.equal(daysInMonth(2028, 2), 29);
      assert.equal(daysInMonth(2026, 2), 28);
      assert.match(formatLocalDateTime("2026-12-18T06:10:00.000Z"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      assert.equal(formatLocalDateTime("not-a-date"), "—");
    });

    await check("首页统计与分组：统计数、今日、近期截止、紧迫度分组", async () => {
      const now = new Date(2026, 11, 18);
      const base = (first as ParseNoticeData).tasks[0];
      const mk = (id: string, date: string | null, completed = false, priority: Task["priority"] = "medium"): Task => ({
        ...base,
        id,
        deadlineDate: date,
        completed,
        priority,
      });
      const tasks = [
        mk("overdue", "2026-12-17"),
        mk("today", "2026-12-18"),
        mk("soon", "2026-12-20"),
        mk("later", "2027-02-01"),
        mk("undated", null),
        mk("done", "2026-12-18", true),
      ];
      const stats = computeStats(tasks, now);
      assert.equal(stats.total, 6);
      assert.equal(stats.completed, 1);
      assert.equal(stats.open, 5);
      assert.equal(stats.overdue, 1);
      assert.equal(stats.dueToday, 1);
      assert.equal(stats.completionRate, 17);
      assert.deepEqual(pickTodayTasks(tasks, now).map((t) => t.id), ["today"]);
      assert.deepEqual(pickUpcoming(tasks, now, 2).map((t) => t.id), ["today", "soon"]);
      // 2026-12-20 在三天内；2027-02-01 超过 30 天与无日期同桶；已完成单独一桶
      assert.deepEqual(
        groupByUrgency(tasks, now).map((g) => g.label),
        ["已逾期", "今天截止", "三天内", "更晚 / 无期限", "已完成"],
      );
    });

    await check("createId：生成 200 个 UUID 不重复", async () => {
      const ids = new Set(Array.from({ length: 200 }, () => createId()));
      assert.equal(ids.size, 200);
      for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    });

    console.log("\n六、凭据安全汇总");

    await check("本地存储中的待办数据与各 API 响应均不含 API Key", async () => {
      memoryStorage.clear();
      saveAiSettings(goodAi);
      const data = first as ParseNoticeData;
      setState(addNotice(getSnapshot(), data.notice, data.tasks));
      const rawState = memoryStorage.getItem(STORAGE_KEY) as string;
      assert.ok(!rawState.includes(KEY));
      // AI 设置 key 按 BYOK 设计只保存用户自己的 Key；待办 state 中不含
      assert.deepEqual(
        [memoryStorage.key(0), memoryStorage.key(1)].sort(),
        [AI_SETTINGS_STORAGE_KEY, STORAGE_KEY].sort(),
      );
      assert.equal(memoryStorage.length, 2);
      const res = await callRoute(parseNoticePOST, "/api/parse-notice", validBody);
      assert.ok(!res.text.includes(KEY));
    });

    const passed = results.filter((r) => r.ok).length;
    console.log(`\n汇总: ${passed}/${results.length} 通过`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    AI_PROVIDER_PRESETS.deepseek.baseURL = originalBaseURL;
    if (originalDefaultKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalDefaultKey;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

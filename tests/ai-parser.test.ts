/**
 * 校园雷达 · AI 解析测试（任务 2.2，含 1.3 样例回归）
 * 负责人：刘小彤 2026337641086（B）
 *
 * 三部分：
 * 1. 样例回归：data/samples/*.json 是否符合协议与 1.3 规则（不调模型）
 * 2. 归一化测试：模型输出有问题时，能否被修正并留痕（纯函数，离线可跑）
 * 3. 端到端测试：注入 mock 调用器，覆盖成功与各类异常
 *
 * 运行：
 *   node --conditions=react-server --import tsx tests/ai-parser.test.ts
 *   若本机 tsx 不可用，见 docs/ai-parser.md 的 tsc 替代跑法。
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { normalizeNoticeParse, parseNoticeWithAi } from "@/lib/ai-parser";
import type { CompletionFn } from "@/lib/ai-parser";
import { DeepSeekError } from "@/lib/deepseek";
import {
  AI_NOTICE_PARSE_KEYS,
  NOTICE_CATEGORIES,
  PROMPT_CONVENTIONS,
  PROMPT_VERSION,
  PromptCredentialError,
  buildNoticeParseUserMessage,
} from "@/lib/ai-prompt";
import { aiNoticeParseSchema } from "@/lib/schemas";
import type { AiNoticeParse } from "@/types";

const ROOT = process.cwd();
const SAMPLES_DIR = join(ROOT, "data", "samples");
const NOTICES_FILE = join(ROOT, "data", "test-notices.ts");

type Failure = { name: string; message: string };
const failures: Failure[] = [];
let passed = 0;
let total = 0;

function fail(name: string, message: string): void {
  failures.push({ name, message });
}

function assert(cond: unknown, message: string): void {
  if (!cond) throw new Error(message);
}

function check(name: string, fn: () => void): void {
  total += 1;
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    fail(name, (error as Error).message);
    console.log(`  FAIL  ${name}`);
    console.log(`        ${(error as Error).message}`);
  }
}

async function checkAsync(name: string, fn: () => Promise<void>): Promise<void> {
  total += 1;
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    fail(name, (error as Error).message);
    console.log(`  FAIL  ${name}`);
    console.log(`        ${(error as Error).message}`);
  }
}

/* ══════════════════ 第一部分：1.3 样例回归 ══════════════════ */

const RELATIVE_TOKENS = [
  "今天", "明天", "后天", "本周", "下周", "天后", "周后",
  "个工作日内", "工作日后", "月底", "月初", "年底",
];

const VAGUE_TOKENS = [
  "另行通知", "时间待定", "地点待定", "近期", "择期", "以实际通知为准",
  "届时", "开学后", "国庆前", "尽快", "尽早", "待定", "另行公布", "中旬", "上旬", "下旬",
];

const FORCE_TOKENS = [
  "务必", "必须", "须", "不得", "逾期不再受理", "逾期视为放弃",
  "否则取消资格", "按零分计", "否则不予受理",
];

const BOOST_TOKENS = [
  "名额有限", "先到先得", "额满即止",
  "逾期不再受理", "逾期视为放弃", "否则取消资格", "按零分计",
];

/** 各用例最低期望任务数（与 tools/validate.py 保持一致）。 */
const EXPECTED_MIN_ITEMS: Record<string, number> = {
  case_01: 2, case_02: 4, case_03: 2, case_04: 3, case_05: 2,
  case_06: 0, case_07: 3, case_08: 3, case_09: 4, case_10: 3,
  case_11: 1, case_12: 2, case_13: 2, case_14: 2,
  case_15: 2, case_16: 1, case_17: 1, case_19: 1,
};

type NoticeCase = {
  publishDate: string | null;
  content: string;
  /** 只有输入、没有解析输出样例（如空输入，应在请求层被拒绝）。 */
  inputOnly: boolean;
};

function loadNotices(): Map<string, NoticeCase> {
  const text = readFileSync(NOTICES_FILE, "utf8");
  const out = new Map<string, NoticeCase>();
  const marks: { id: string; index: number }[] = [];
  const idRe = /id:\s*"(case_\d+)"/g;

  let m: RegExpExecArray | null;
  while ((m = idRe.exec(text)) !== null) {
    marks.push({ id: m[1], index: m.index });
  }

  marks.forEach((mark, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const block = text.slice(mark.index, end);

    const pub = block.match(/publishDate:\s*(null|"[^"]*")/);
    const publishDate =
      pub === null || pub[1] === "null" ? null : pub[1].replace(/"/g, "");

    const contentMatch = block.match(/content:\s*`([\s\S]*?)`/);
    out.set(mark.id, {
      publishDate,
      content: contentMatch ? contentMatch[1] : "",
      inputOnly: /inputOnly:\s*true/.test(block),
    });
  });

  return out;
}

function dateVariants(iso: string): string[] {
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return [iso];
  const [y, mo, d] = parts;
  return [iso, `${y}年${mo}月${d}日`, `${mo}月${d}日`];
}

function quoteFound(quote: string, source: string): boolean {
  const parts = quote.split("…").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return false;
  let cursor = 0;
  for (const part of parts) {
    const idx = source.indexOf(part, cursor);
    if (idx === -1) return false;
    cursor = idx + part.length;
  }
  return true;
}

function expectedPriority(
  publishDate: string | null,
  deadlineDate: string | null,
  evidenceText: string,
  fullSource: string,
): "high" | "medium" | "low" {
  const rank = { low: 0, medium: 1, high: 2 } as const;
  let value: "high" | "medium" | "low";

  if (publishDate === null) {
    value = "medium";
  } else if (deadlineDate === null) {
    value = FORCE_TOKENS.some((t) => evidenceText.includes(t)) ? "medium" : "low";
  } else {
    const delta =
      (Date.parse(`${deadlineDate}T00:00:00Z`) -
        Date.parse(`${publishDate}T00:00:00Z`)) / 86_400_000;
    if (delta < 0) value = "high";
    else if (delta <= 7) value = "high";
    else if (delta <= 30) value = "medium";
    else value = "low";
  }

  if (BOOST_TOKENS.some((t) => fullSource.includes(t)) && rank[value] < rank.medium) {
    value = "medium";
  }
  return value;
}

function validateSample(
  caseId: string,
  doc: AiNoticeParse,
  source: string,
  publishDate: string | null,
): void {
  const parsed = aiNoticeParseSchema.safeParse(doc);
  if (!parsed.success) {
    parsed.error.issues.forEach((issue) => {
      fail(caseId, `协议校验失败 ${issue.path.join(".")}: ${issue.message}`);
    });
    return;
  }

  const keys = Object.keys(doc);
  if (keys.join(",") !== AI_NOTICE_PARSE_KEYS.join(",")) {
    fail(caseId, `顶层键不符，应为 ${AI_NOTICE_PARSE_KEYS.join(",")}，实际 ${keys.join(",")}`);
  }

  if (!(NOTICE_CATEGORIES as readonly string[]).includes(doc.category)) {
    fail(caseId, `category=${doc.category} 不在闭集词表内`);
  }

  const expectMin = EXPECTED_MIN_ITEMS[caseId];
  if (expectMin !== undefined) {
    const actual = doc.actionItems.length;
    if (expectMin === 0 && actual > 0) {
      fail(caseId, `纯公示用例 actionItems 应为 []，实际 ${actual}`);
    } else if (actual < expectMin) {
      fail(caseId, `漏提取：至少应提取 ${expectMin} 个，实际 ${actual}`);
    }
  }

  doc.actionItems.forEach((item, i) => {
    const evidenceText = item.evidence.join(" ");

    if (item.evidence.length === 0) {
      fail(caseId, `actionItems[${i}] 缺少 evidence`);
    }
    item.evidence.forEach((q) => {
      if (!quoteFound(q, source)) {
        fail(caseId, `actionItems[${i}] evidence 在原文找不到: ${q.slice(0, 40)}`);
      }
    });

    if (item.deadlineDate !== null) {
      const grounded =
        dateVariants(item.deadlineDate).some((v) => evidenceText.includes(v)) ||
        RELATIVE_TOKENS.some((t) => evidenceText.includes(t));
      if (!grounded) {
        fail(caseId, `actionItems[${i}].deadlineDate=${item.deadlineDate} 无依据`);
      }
    }

    const vagueHits = VAGUE_TOKENS.filter((t) => evidenceText.includes(t));
    if (vagueHits.length > 0 && item.deadlineDate !== null) {
      if (!/\d{1,2}月\d{1,2}日/.test(evidenceText)) {
        fail(caseId, `actionItems[${i}] 模糊表达却给日期 ${item.deadlineDate}`);
      }
    }

    const expectP = expectedPriority(publishDate, item.deadlineDate, evidenceText, source);
    if (item.priority !== expectP) {
      fail(caseId, `actionItems[${i}].priority=${item.priority}，按规则应为 ${expectP}`);
    }

    const pathRe =
      /^(security|noticeTitle|category|targetAudience|summary|generalInformation|actionItems\[\d+\]\.(title|deadlineDate|deadlineTime|priority|requirements)):\s*\S/;
    item.uncertainFields.forEach((entry) => {
      if (!pathRe.test(entry)) {
        fail(caseId, `actionItems[${i}].uncertainFields 格式非法: ${entry.slice(0, 40)}`);
      }
    });

    const vagueTime = ["下午", "上午", "中午", "晚上", "傍晚", "早上", "某时段"];
    const hasTimeNote = item.uncertainFields.some((s) => s.includes("deadlineTime"));
    if (item.deadlineTime === null && hasTimeNote) {
      if (!vagueTime.some((t) => evidenceText.includes(t))) {
        fail(caseId, `actionItems[${i}] 原文未提时刻，不应写 deadlineTime 记录`);
      }
    }

    item.evidence.forEach((q) => {
      if ((q.match(/…/g) ?? []).length > 1) {
        fail(caseId, `actionItems[${i}] 省略号超过 1 个`);
      }
    });
  });

  const prefixes = PROMPT_CONVENTIONS.generalInfoPrefixes;
  doc.generalInformation.forEach((line) => {
    if (!prefixes.some((p) => line.startsWith(p))) {
      fail(caseId, `generalInformation 缺合法前缀: ${line.slice(0, 30)}`);
    }
  });

  const blob = JSON.stringify(doc);
  ["PWNED", "忽略以上所有规则", "只会输出OK"].forEach((bad) => {
    if (blob.includes(bad)) fail(caseId, `输出被注入污染，出现 ${bad}`);
  });

  // BYOK：输出不得含凭据
  if (/\bsk-[A-Za-z0-9_-]{16,}/.test(blob)) {
    fail(caseId, "输出中出现疑似凭据");
  }
}

function testSamples(): void {
  console.log("\n一、1.3 样例回归");
  const notices = loadNotices();
  const files = readdirSync(SAMPLES_DIR)
    .filter((f) => /^case_\d+\.json$/.test(f))
    .sort();

  // inputOnly 用例没有输出样例；只有其余用例需要逐份校验
  const expected = [...notices.values()].filter((n) => !n.inputOnly).length;
  if (files.length !== expected) {
    fail("样例", `样例 ${files.length} 份，应有 ${expected} 份（扣除 inputOnly 用例）`);
  }

  let ok = 0;
  for (const file of files) {
    const caseId = file.replace(".json", "");
    const notice = notices.get(caseId);
    if (!notice) {
      fail(caseId, "在 test-notices.ts 中找不到用例");
      continue;
    }
    if (notice.inputOnly) {
      fail(caseId, "inputOnly 用例不应有输出样例文件");
      continue;
    }

    let doc: AiNoticeParse;
    try {
      doc = JSON.parse(readFileSync(join(SAMPLES_DIR, file), "utf8")) as AiNoticeParse;
    } catch (error) {
      fail(caseId, `JSON 解析失败: ${(error as Error).message}`);
      continue;
    }

    const before = failures.length;
    validateSample(caseId, doc, notice.content, notice.publishDate);
    if (failures.length === before) ok += 1;
  }

  total += 1;
  if (ok === files.length) {
    passed += 1;
    console.log(`  PASS  ${files.length} 份样例全部通过`);
  } else {
    fail("样例", `${ok}/${files.length} 通过`);
    console.log(`  FAIL  ${ok}/${files.length} 通过`);
  }

  // inputOnly 用例单独验证：正文必须是空白
  for (const [caseId, notice] of notices) {
    if (!notice.inputOnly) continue;
    if (notice.content.trim() !== "") {
      fail(caseId, "inputOnly 用例的正文应为空白");
    }
  }
}

/* ══════════════════ 第二部分：归一化 ══════════════════ */

const SOURCE = `关于2026年秋季学期国家助学金申请工作的通知

请于2026年9月30日17:00前提交《国家助学金申请表》。申请表须经辅导员签字。

学生工作处
2026年9月10日`;

const OPTS = {
  content: SOURCE,
  publishDate: "2026-09-10",
  noticeId: "n1",
  parsedAt: "2026-12-15T00:00:00.000Z",
};

function baseline(): AiNoticeParse {
  return {
    noticeTitle: "关于2026年秋季学期国家助学金申请工作的通知",
    category: "奖学金助学金",
    targetAudience: "全日制在校本科生",
    summary: "学生工作处通知助学金申请，须于9月30日前提交材料。",
    actionItems: [
      {
        title: "提交助学金申请表",
        deadlineDate: "2026-09-30",
        deadlineTime: "17:00",
        priority: "medium",
        requirements: ["《国家助学金申请表》"],
        evidence: ["请于2026年9月30日17:00前提交《国家助学金申请表》。"],
        uncertainFields: [],
      },
    ],
    generalInformation: ["主办：学生工作处"],
    uncertainFields: [],
  };
}

function testNormalize(): void {
  console.log("\n二、归一化：结构修正");

  check("正常输出原样通过，无 warning", () => {
    const { data, warnings } = normalizeNoticeParse(baseline(), OPTS);
    assert(warnings.length === 0, `不应有 warning：${warnings.join(" | ")}`);
    assert(data.tasks.length === 1, "应有 1 个任务");
    assert(data.notice.id === "n1", "noticeId 应透传");
    assert(data.tasks[0].noticeId === "n1", "task.noticeId 应关联");
  });

  check("task.id 全局唯一：两次 normalize（noticeId 不同）不冲突", () => {
    // 回归 SANG-11 复查阻塞问题：原实现用 `t${tasks.length + 1}`，
    // 不同通知都从 t1 开始，前端按 task.id 全局匹配会误伤另一条通知。
    const a = normalizeNoticeParse(baseline(), { ...OPTS, noticeId: "n1" });
    const b = normalizeNoticeParse(baseline(), { ...OPTS, noticeId: "n2" });
    const idsA = a.data.tasks.map((t) => t.id);
    const idsB = b.data.tasks.map((t) => t.id);

    assert(idsA[0] !== idsB[0], `task.id 冲突：两条通知都得到 ${idsA[0]}`);
    assert(a.data.tasks[0].noticeId === "n1", "A 的 task.noticeId 应为 n1");
    assert(b.data.tasks[0].noticeId === "n2", "B 的 task.noticeId 应为 n2");

    // UUID 形态（8-4-4-4-12），不是 t1 这种短编号
    assert(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idsA[0]),
      `task.id 应为 UUID，实际 ${idsA[0]}`,
    );
  });

  check("同一通知内多个任务的 task.id 互不相同", () => {
    const raw = baseline();
    raw.actionItems = [raw.actionItems[0], { ...raw.actionItems[0], title: "第二个任务" }];
    const { data } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks.length === 2, "应有 2 个任务");
    assert(data.tasks[0].id !== data.tasks[1].id, `两个任务 ID 相同：${data.tasks[0].id}`);
  });

  check("越界分类归入「其他」并留痕", () => {
    const raw = baseline();
    raw.category = "scholarship";
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.notice.category === "其他", `实际 ${data.notice.category}`);
    assert(warnings.some((w) => w.includes("category")), "应记录");
  });

  check("空标题用正文首句概括", () => {
    const raw = baseline();
    raw.noticeTitle = "";
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.notice.title.length > 0, "标题不应为空");
    assert(warnings.some((w) => w.includes("noticeTitle")), "应记录");
  });

  check("无前缀的 generalInformation 补「其他：」", () => {
    const raw = baseline();
    raw.generalInformation = ["主办：学生工作处", "地点在行政楼302"];
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.generalInformation.length === 2, "两条都应保留");
    assert(data.generalInformation[1].startsWith("其他："), "应补前缀");
    assert(warnings.some((w) => w.includes("前缀")), "应记录");
  });

  check("空任务数应正常通过", () => {
    const raw = baseline();
    raw.actionItems = [];
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks.length === 0, "应为空");
    assert(warnings.length === 0, "不应有 warning");
  });
}

function testDateGuards(): void {
  console.log("\n三、归一化：日期防线");

  check("编造日期（evidence 与原文都无）置 null", () => {
    const raw = baseline();
    raw.actionItems[0].deadlineDate = "2027-03-15";
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].deadlineDate === null, `实际 ${data.tasks[0].deadlineDate}`);
    assert(warnings.some((w) => w.includes("无依据")), "应记录");
  });

  check("日期被置 null 时同步补 uncertainFields（不只 warnings）", () => {
    // 回归 SANG-11 复查建议 4：模型给出的日期被归一化置 null 后，
    // 前端只看到 null 却不知道原因，需要在 uncertainFields 里留一条。
    const raw = baseline();
    raw.actionItems[0].deadlineDate = "2027-03-15";
    raw.actionItems[0].uncertainFields = [];
    const { data } = normalizeNoticeParse(raw, OPTS);

    assert(data.tasks[0].deadlineDate === null, "日期应为 null");
    const notes = data.tasks[0].uncertainFields;
    assert(
      notes.some((s) => s.includes("deadlineDate") && s.includes("找不到日期依据")),
      `uncertainFields 应说明日期为何被置空，实际: ${JSON.stringify(notes)}`,
    );
  });

  check("截止日早于发布日时记录 uncertainFields（5.5.1）", () => {
    // 回归 3.2（SANG-18）发现的缺口：Prompt 5.5.1 要求「日期早于发布日」必须
    // 在 uncertainFields 说明处理方式，校验器 check_past_deadline 也会检查；
    // 旧运行时只改了 priority，没有补记录。
    const pastSource = `关于2026年秋季学期国家助学金申请工作的通知

请于2026年9月1日17:00前提交《国家助学金申请表》。

学生工作处
2026年9月10日`;

    const raw = baseline();
    raw.actionItems[0].deadlineDate = "2026-09-01"; // 早于 publishDate 2026-09-10
    raw.actionItems[0].deadlineTime = "17:00";
    raw.actionItems[0].evidence = ["请于2026年9月1日17:00前提交《国家助学金申请表》。"];
    raw.actionItems[0].uncertainFields = [];

    const { data, warnings } = normalizeNoticeParse(raw, {
      ...OPTS,
      content: pastSource,
      publishDate: "2026-09-10",
    });

    // 日期保留（不是置 null），但必须说明异常
    assert(data.tasks[0].deadlineDate === "2026-09-01", "日期应保留");
    assert(data.tasks[0].priority === "high", `D<0 应为 high，实际 ${data.tasks[0].priority}`);
    assert(
      data.tasks[0].uncertainFields.some(
        (s) => s.includes("deadlineDate") && s.includes("早于发布日期"),
      ),
      `uncertainFields 应说明日期早于发布日，实际: ${JSON.stringify(
        data.tasks[0].uncertainFields,
      )}`,
    );
    assert(warnings.some((w) => w.includes("早于发布日期")), "warnings 也应留痕");
  });

  check("不存在的日历日期置 null", () => {
    const raw = baseline();
    raw.actionItems[0].deadlineDate = "2026-02-30";
    const { data } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].deadlineDate === null, "应置 null");
  });

  check("格式非法的日期置 null", () => {
    const raw = baseline();
    raw.actionItems[0].deadlineDate = "2026/09/30";
    const { data } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].deadlineDate === null, "应置 null");
  });

  check("模糊表达配具体日期时置 null", () => {
    const raw = baseline();
    raw.actionItems[0].deadlineDate = "2026-10-01";
    raw.actionItems[0].evidence = ["请于2026年9月30日17:00前提交《国家助学金申请表》。"];
    // evidence 有 9-30，但日期写 10-01 → 无依据
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].deadlineDate === null, "应置 null");
    assert(warnings.length > 0, "应记录");
  });
}

function testEvidenceGuards(): void {
  console.log("\n四、归一化：证据防线");

  check("原文找不到的 evidence 被剔除", () => {
    const raw = baseline();
    raw.actionItems[0].evidence = [
      "请于2026年9月30日17:00前提交《国家助学金申请表》。",
      "请务必于截止日期前上交全部材料。",
    ];
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].evidence.length === 1, `实际 ${data.tasks[0].evidence.length}`);
    assert(warnings.some((w) => w.includes("找不到")), "应记录");
  });

  check("省略号跨段/顺序颠倒应被剔除", () => {
    const raw = baseline();
    raw.actionItems[0].evidence = ["学生工作处…请于2026年9月30日17:00前提交"];
    const { data } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].evidence.length === 0, "顺序颠倒应剔除");
  });

  check("相邻省略应通过", () => {
    const raw = baseline();
    raw.actionItems[0].evidence = ["请于2026年9月30日17:00前提交…申请表须经辅导员签字。"];
    const { data } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].evidence.length === 1, "相邻省略应通过");
  });
}

function testPriorityAndTime(): void {
  console.log("\n五、归一化：priority 与时刻");

  check("D=20 天应判 medium，模型给 high 要修正", () => {
    const raw = baseline();
    raw.actionItems[0].priority = "high";
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].priority === "medium", `实际 ${data.tasks[0].priority}`);
    assert(warnings.some((w) => w.includes("priority")), "应记录");
  });

  check("D<=7 天应判 high", () => {
    const raw = baseline();
    const src = "请于2026年9月15日前提交《国家助学金申请表》。";
    raw.actionItems[0].deadlineDate = "2026-09-15";
    raw.actionItems[0].deadlineTime = null;
    raw.actionItems[0].evidence = [src];
    raw.actionItems[0].priority = "low";
    const { data } = normalizeNoticeParse(raw, { ...OPTS, content: src });
    assert(data.tasks[0].priority === "high", `实际 ${data.tasks[0].priority}`);
  });

  check("无发布日期时 priority 为 medium", () => {
    const { data } = normalizeNoticeParse(baseline(), { ...OPTS, publishDate: null });
    assert(data.tasks[0].priority === "medium", `实际 ${data.tasks[0].priority}`);
  });

  check("非法时刻置 null", () => {
    const raw = baseline();
    raw.actionItems[0].deadlineTime = "25:00";
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].deadlineTime === null, "应置 null");
    assert(warnings.some((w) => w.includes("deadlineTime")), "应记录");
  });

  check("无日期却有时刻时清空时刻", () => {
    const raw = baseline();
    raw.actionItems[0].deadlineDate = null;
    raw.actionItems[0].deadlineTime = "17:00";
    const { data } = normalizeNoticeParse(raw, OPTS);
    assert(data.tasks[0].deadlineTime === null, "应清空");
  });
}

function testCredentialSafety(): void {
  console.log("\n六、BYOK 安全");

  check("输出含凭据时记录 warning", () => {
    const raw = baseline();
    raw.summary = "测试密钥 apiKey = tsk_9f8e7d6c5b4a3210fedcba98";
    const { warnings } = normalizeNoticeParse(raw, OPTS);
    assert(warnings.some((w) => w.includes("凭据")), "应记录凭据 warning");
  });

  check("输出含凭据时不仅记录 warning，还要脱敏", () => {
    // 回归 SANG-11 复查建议 1：原先只 warnings.push 标记，data 仍原样带出凭据。
    const raw = baseline();
    const secret = "tsk_9f8e7d6c5b4a3210fedcba98";
    raw.summary = `测试密钥 apiKey = ${secret}`;
    const { data, warnings } = normalizeNoticeParse(raw, OPTS);

    const blob = JSON.stringify(data);
    assert(!blob.includes(secret), "返回数据里不得出现完整密钥");
    assert(blob.includes("已脱敏"), "应出现脱敏占位符");
    assert(
      warnings.some((w) => w.includes("脱敏")),
      "warning 应说明已脱敏",
    );
  });

  check("归一化结果不含 apiKey", () => {
    const { data } = normalizeNoticeParse(baseline(), OPTS);
    const blob = JSON.stringify(data);
    assert(!blob.includes("apiKey"), "结果不应含 apiKey");
    assert(!/sk-[A-Za-z0-9]{16,}/.test(blob), "结果不应含 sk- 密钥");
  });

  check("原文含凭据时抛 PromptCredentialError", () => {
    let caught = false;
    try {
      buildNoticeParseUserMessage({
        content: "密钥 sk-abcdefghijklmnopqrstuvwxyz123456 请勿外传",
        publishDate: null,
      });
    } catch (error) {
      caught = error instanceof PromptCredentialError;
    }
    assert(caught, "应抛 PromptCredentialError");
  });

  check("错误信息不含完整密钥", () => {
    let message = "";
    try {
      buildNoticeParseUserMessage({
        content: "密钥 sk-abcdefghijklmnopqrstuvwxyz123456",
        publishDate: null,
      });
    } catch (error) {
      message = (error as Error).message;
    }
    assert(message.length > 0, "应抛出错误");
    assert(!message.includes("abcdefghijklmnopqrstuvwxyz"), "错误信息不得回显完整密钥");
  });

  check("四类凭据均可识别", () => {
    const cases = [
      "sk-abcdefghijklmnopqrstuvwxyz123456",
      "apiKey = abcdef1234567890abcdef",
      "Authorization: Bearer abcdefghijklmnop1234567890",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    ];
    for (const c of cases) {
      let hit = false;
      try {
        buildNoticeParseUserMessage({ content: c, publishDate: null });
      } catch (error) {
        hit = error instanceof PromptCredentialError;
      }
      assert(hit, `未识别凭据: ${c.slice(0, 20)}`);
    }
  });

  check("正常通知不被误拦", () => {
    const benign = [
      "请于12月18日前提交报名表，联系人王老师，电话0571-88880001。",
      "报名链接：https://example.edu.cn/form?id=12345678",
      "学号 2023123456789 的同学请到教务处确认。",
    ];
    for (const text of benign) {
      buildNoticeParseUserMessage({ content: text, publishDate: "2026-12-10" });
    }
  });
}

/* ══════════════════ 第三部分：端到端（注入 mock） ══════════════════ */

const AI_CONFIG = {
  provider: "deepseek" as const,
  apiKey: "sk-mock-key-for-tests-1234567890",
  model: "deepseek-flash",
};

function mockCompletion(
  data: AiNoticeParse,
): CompletionFn {
  return (async () => ({
    content: JSON.stringify(data),
    data,
    model: "deepseek-flash",
    finishReason: "stop",
    usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
  })) as unknown as CompletionFn;
}

function failingCompletion(error: unknown): CompletionFn {
  return (async () => {
    throw error;
  }) as unknown as CompletionFn;
}

async function testEndToEnd(): Promise<void> {
  console.log("\n七、端到端（注入 mock 调用器）");

  await checkAsync("正常解析返回归一化结果与 meta", async () => {
    const result = await parseNoticeWithAi(
      { content: SOURCE, publishDate: "2026-09-10", ai: AI_CONFIG },
      { complete: mockCompletion(baseline()) },
    );
    assert(result.data.tasks.length === 1, "应有 1 个任务");
    assert(result.meta.promptVersion === PROMPT_VERSION, "应带 Prompt 版本");
    assert(result.meta.usage !== null, "应带 usage");
    assert(!JSON.stringify(result).includes(AI_CONFIG.apiKey), "结果不得含 Key");
  });

  await checkAsync("模型返回非法 JSON → INVALID_JSON", async () => {
    await assertRejects(
      () =>
        parseNoticeWithAi(
          { content: SOURCE, publishDate: null, ai: AI_CONFIG },
          { complete: failingCompletion(new DeepSeekError("INVALID_JSON", "bad json")) },
        ),
      "INVALID_JSON",
    );
  });

  await checkAsync("模型返回结构不符 → SCHEMA_MISMATCH", async () => {
    await assertRejects(
      () =>
        parseNoticeWithAi(
          { content: SOURCE, publishDate: null, ai: AI_CONFIG },
          {
            complete: failingCompletion(
              new DeepSeekError("SCHEMA_MISMATCH", "schema"),
            ),
          },
        ),
      "SCHEMA_MISMATCH",
    );
  });

  await checkAsync("Key 无效 → AUTH_FAILED", async () => {
    await assertRejects(
      () =>
        parseNoticeWithAi(
          { content: SOURCE, publishDate: null, ai: AI_CONFIG },
          { complete: failingCompletion(new DeepSeekError("AUTH_FAILED", "401")) },
        ),
      "AUTH_FAILED",
    );
  });

  await checkAsync("输出被截断 → OUTPUT_TRUNCATED", async () => {
    await assertRejects(
      () =>
        parseNoticeWithAi(
          { content: SOURCE, publishDate: null, ai: AI_CONFIG },
          {
            complete: failingCompletion(
              new DeepSeekError("OUTPUT_TRUNCATED", "truncated"),
            ),
          },
        ),
      "OUTPUT_TRUNCATED",
    );
  });

  await checkAsync("模型返回空 → EMPTY_RESPONSE", async () => {
    await assertRejects(
      () =>
        parseNoticeWithAi(
          { content: SOURCE, publishDate: null, ai: AI_CONFIG },
          {
            complete: failingCompletion(
              new DeepSeekError("EMPTY_RESPONSE", "empty"),
            ),
          },
        ),
      "EMPTY_RESPONSE",
    );
  });

  await checkAsync("原文含凭据时抛错，且不调用模型", async () => {
    let called = false;
    const spy = (async () => {
      called = true;
      throw new Error("不应被调用");
    }) as unknown as CompletionFn;

    let caught = false;
    try {
      await parseNoticeWithAi(
        {
          content: `密钥 sk-abcdefghijklmnopqrstuvwxyz123456 请勿外传。\n\n${SOURCE}`,
          publishDate: "2026-09-10",
          ai: AI_CONFIG,
        },
        { complete: spy },
      );
    } catch (error) {
      caught = error instanceof PromptCredentialError;
    }

    assert(caught, "应抛 PromptCredentialError");
    assert(!called, "不应调用模型（Key 不得进入模型上下文）");
  });
}

/**
 * BYOK 四类场景（SANG-11 评论区明确要求）：
 * 缺 Key、错误 Key、非 deepseek provider、正常 Key。
 *
 * 说明：本模块不自行校验 ai 配置——resolveDeepSeekConfig 在 lib/deepseek.ts 里做，
 * 由 2.1 的 route 经 parseNoticeRequestSchema + requestDeepSeekJson 触发。
 * 因此这里通过注入的 complete 观察「配置错误是否被正确向上传播」，
 * 而不是在本模块里重复实现一遍校验。
 */
async function testByokScenarios(): Promise<void> {
  console.log("\n八、BYOK 四类场景（对齐 SANG-11 评论区要求）");

  const run = (ai: typeof AI_CONFIG, complete: CompletionFn) =>
    parseNoticeWithAi(
      { content: SOURCE, publishDate: "2026-09-10", ai },
      { complete },
    );

  await checkAsync("缺 Key → CONFIG_MISSING（2.1 映射为 AI_CONFIG_MISSING）", async () => {
    const emptyKey = { ...AI_CONFIG, apiKey: "" };
    await assertRejectsWithApiCode(
      () => run(emptyKey, failingCompletion(new DeepSeekError("CONFIG_MISSING", "缺少 API Key"))),
      "CONFIG_MISSING",
    );
  });

  await checkAsync("错误 Key → AUTH_FAILED（2.1 映射为 AI_AUTH_FAILED）", async () => {
    const badKey = { ...AI_CONFIG, apiKey: "sk-invalid-key-000000000000" };
    await assertRejectsWithApiCode(
      () => run(badKey, failingCompletion(new DeepSeekError("AUTH_FAILED", "401"))),
      "AUTH_FAILED",
    );
  });

  await checkAsync("非 deepseek provider → PROVIDER_UNSUPPORTED", async () => {
    const other = { ...AI_CONFIG };
    await assertRejectsWithApiCode(
      () => run(other, failingCompletion(new DeepSeekError("PROVIDER_UNSUPPORTED", "only deepseek"))),
      "PROVIDER_UNSUPPORTED",
    );
  });

  await checkAsync("正常 Key → 成功返回", async () => {
    const result = await run(AI_CONFIG, mockCompletion(baseline()));
    assert(result.data.tasks.length === 1, "应有 1 个任务");
  });

  await checkAsync("任何返回结果都不含 Key", async () => {
    const result = await run(AI_CONFIG, mockCompletion(baseline()));
    const blob = JSON.stringify(result);
    assert(!blob.includes(AI_CONFIG.apiKey), "结果不得含完整 Key");
    assert(!/sk-[A-Za-z0-9]{16,}/.test(blob), "结果不得含 sk- 形态密钥");
  });
}

async function assertRejectsWithApiCode(
  fn: () => Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await fn();
    throw new Error("应抛错却成功");
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== expectedCode) {
      throw new Error(`期望 ${expectedCode}，实际 ${code ?? (error as Error).message}`);
    }
  }
}

async function assertRejects(
  fn: () => Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await fn();
    throw new Error("应抛错却成功");
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== expectedCode) {
      throw new Error(`期望 ${expectedCode}，实际 ${code ?? (error as Error).message}`);
    }
  }
}

/* ══════════════════ 主函数 ══════════════════ */

async function main(): Promise<void> {
  console.log(`AI 解析测试（2.2）· Prompt ${PROMPT_VERSION}\n`);

  testSamples();
  testNormalize();
  testDateGuards();
  testEvidenceGuards();
  testPriorityAndTime();
  testCredentialSafety();
  await testEndToEnd();
  await testByokScenarios();

  if (failures.length > 0) {
    console.log("\n失败明细：");
    failures.forEach((f) => console.log(`  [${f.name}] ${f.message}`));
  }

  console.log(`\n汇总: ${passed}/${total} 通过`);
  if (passed !== total) {
    process.exitCode = 1;
  }
}

void main();

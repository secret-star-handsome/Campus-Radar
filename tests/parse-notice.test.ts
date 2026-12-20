import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { POST } from "../app/api/parse-notice/route";
import { AI_PROVIDER_PRESETS } from "../lib/ai-providers";

/**
 * SANG-10 验收测试：用本地 mock OpenAI 兼容服务验证
 * POST /api/parse-notice 的成功转换与错误映射。
 *
 * 运行：npm run test:parse
 */

type Mode =
  | "ok"
  | "auth"
  | "rate"
  | "empty"
  | "truncated"
  | "bad-json"
  | "schema"
  | "error";

type TestBody = {
  ok: boolean;
  data?: {
    notice?: {
      id?: string;
      title?: string;
      content?: string;
      publishDate?: string | null;
      category?: string;
      summary?: string;
      parsedAt?: string;
    };
    targetAudience?: string;
    generalInformation?: string[];
    uncertainFields?: string[];
    tasks?: Array<{
      id?: string;
      noticeId?: string;
      title?: string;
      category?: string;
      deadlineDate?: string | null;
      deadlineTime?: string | null;
      priority?: string;
      requirements?: string[];
      evidence?: string[];
      uncertainFields?: string[];
      completed?: boolean;
      createdAt?: string;
    }>;
  };
  error?: { code?: string; message?: string };
};

let mode: Mode = "ok";
let lastBody: Record<string, unknown> | null = null;
let lastAuth = "";

const validAi = {
  noticeTitle: "大学生创新创业竞赛报名通知",
  category: "竞赛活动",
  targetAudience: "全日制在校本科生",
  summary: "请有意参赛的同学在规定时间内提交报名材料。",
  actionItems: [
    {
      title: "提交报名表",
      deadlineDate: "2026-12-18",
      deadlineTime: "17:00",
      priority: "medium",
      requirements: ["填写报名表"],
      evidence: ["请于2026年12月18日17:00前提交报名表"],
      uncertainFields: [],
    },
    {
      title: "填写问卷",
      deadlineDate: null,
      deadlineTime: null,
      priority: "low",
      requirements: [],
      evidence: ["并填写问卷"],
      uncertainFields: [
        "actionItems[1].deadlineDate: 原文未指定截止日期",
      ],
    },
  ],
  generalInformation: ["地点：大学生活动中心301"],
  uncertainFields: [],
};

const server = http.createServer((req, res) => {
  if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
    res.writeHead(404);
    res.end();
    return;
  }

  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    lastBody = JSON.parse(body) as Record<string, unknown>;
    lastAuth = String(req.headers.authorization ?? "");

    if (mode === "auth" || lastAuth !== "Bearer test-key") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: { message: "invalid api key", type: "authentication_error" },
        }),
      );
      return;
    }

    if (mode === "error") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: { message: "server exploded", type: "server_error" },
        }),
      );
      return;
    }

    if (mode === "rate") {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: { message: "rate limit exceeded", type: "rate_limit_error" },
        }),
      );
      return;
    }

    const content =
      mode === "empty"
        ? ""
        : mode === "bad-json"
          ? "not-json"
          : mode === "schema"
            ? '{"noticeTitle":"x"}'
            : JSON.stringify(validAi);

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion",
        created: 1,
        model: "mock-model",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content },
            finish_reason: mode === "truncated" ? "length" : "stop",
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }),
    );
  });
});

async function call(body: unknown) {
  const request = new Request("http://localhost/api/parse-notice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await POST(request);

  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    body: (await response.json()) as TestBody,
  };
}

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

  const ai = {
    provider: "deepseek",
    apiKey: "test-key",
    model: "mock-model",
  };

  const validRequest = {
    content:
      "关于举办大学生创新创业竞赛的通知：请于2026年12月18日17:00前提交报名表，并填写问卷。",
    publishDate: "2026-12-10",
    ai,
  };

  try {
    const ok = await call(validRequest);
    assert.equal(ok.status, 200);
    assert.equal(ok.cacheControl, "no-store");
    assert.equal(ok.body.ok, true);
    assert.equal(ok.body.data?.notice?.title, validAi.noticeTitle);
    assert.equal(ok.body.data?.notice?.publishDate, "2026-12-10");
    assert.equal(ok.body.data?.targetAudience, validAi.targetAudience);
    assert.deepEqual(ok.body.data?.generalInformation, validAi.generalInformation);
    assert.equal(ok.body.data?.tasks?.length, 2);
    assert.equal(ok.body.data?.tasks?.[0].title, "提交报名表");
    assert.equal(ok.body.data?.tasks?.[0].deadlineDate, "2026-12-18");
    assert.equal(ok.body.data?.tasks?.[0].priority, "medium");
    assert.equal(ok.body.data?.tasks?.[1].deadlineDate, null);
    assert.equal(ok.body.data?.tasks?.[1].priority, "low");
    assert.equal(
      ok.body.data?.tasks?.[0].noticeId,
      ok.body.data?.notice?.id,
    );
    assert.ok(!JSON.stringify(ok.body).includes("test-key"));
    assert.equal(lastAuth, "Bearer test-key");
    assert.deepEqual(lastBody?.response_format, { type: "json_object" });
    assert.equal(lastBody?.model, "mock-model");
    assert.ok(Array.isArray(lastBody?.messages));
    assert.equal((lastBody?.messages as unknown[]).length, 2);
    console.log("✓ 成功解析：Notice/Task 转换正确，多任务、null 日期、无 Key 泄漏");

    const missingKey = await call({
      ...validRequest,
      ai: { ...ai, apiKey: "" },
    });
    assert.equal(missingKey.status, 400);
    assert.equal(missingKey.body.error?.code, "AI_CONFIG_MISSING");
    console.log("✓ 缺少 Key：AI_CONFIG_MISSING");

    // 服务端默认 Key 兜底：请求 apiKey/model 为空时用 DEEPSEEK_API_KEY 与预设默认模型
    process.env.DEEPSEEK_API_KEY = "test-key";
    const viaDefault = await call({
      ...validRequest,
      ai: { provider: "deepseek", apiKey: "", model: "" },
    });
    assert.equal(viaDefault.status, 200);
    assert.equal(viaDefault.body.ok, true);
    assert.equal(lastAuth, "Bearer test-key");
    assert.equal(lastBody?.model, AI_PROVIDER_PRESETS.deepseek.defaultModel);
    assert.ok(!JSON.stringify(viaDefault.body).includes("test-key"));
    delete process.env.DEEPSEEK_API_KEY;
    console.log("✓ 空 Key：回退服务端默认 Key 与默认模型，响应无 Key");

    const missingAi = await call({
      content: validRequest.content,
      publishDate: "2026-12-10",
    });
    assert.equal(missingAi.status, 400);
    assert.equal(missingAi.body.error?.code, "AI_CONFIG_MISSING");
    console.log("✓ 缺少 ai 配置：AI_CONFIG_MISSING");

    const unsupported = await call({
      ...validRequest,
      ai: { ...ai, provider: "openai" },
    });
    assert.equal(unsupported.status, 400);
    assert.equal(unsupported.body.error?.code, "AI_PROVIDER_UNSUPPORTED");
    console.log("✓ 非 deepseek：AI_PROVIDER_UNSUPPORTED");

    mode = "auth";
    const auth = await call(validRequest);
    assert.equal(auth.status, 401);
    assert.equal(auth.body.error?.code, "AI_AUTH_FAILED");
    console.log("✓ 上游 401：AI_AUTH_FAILED");

    // SANG-18 / O5：解析接口侧补 429 限流断言（此前只有 test-connection 覆盖）。
    mode = "rate";
    const rate = await call(validRequest);
    assert.equal(rate.status, 429);
    assert.equal(rate.body.error?.code, "AI_RATE_LIMITED");
    assert.ok(!JSON.stringify(rate.body).includes("test-key"));
    console.log("✓ 上游 429：AI_RATE_LIMITED（解析接口侧）");

    mode = "empty";
    const empty = await call(validRequest);
    assert.equal(empty.status, 502);
    assert.equal(empty.body.error?.code, "EMPTY_MODEL_OUTPUT");
    console.log("✓ 空输出：EMPTY_MODEL_OUTPUT");

    mode = "truncated";
    const truncated = await call(validRequest);
    assert.equal(truncated.status, 502);
    assert.equal(truncated.body.error?.code, "MODEL_OUTPUT_TRUNCATED");
    console.log("✓ finish_reason=length：MODEL_OUTPUT_TRUNCATED");

    mode = "bad-json";
    const badJson = await call(validRequest);
    assert.equal(badJson.status, 502);
    assert.equal(badJson.body.error?.code, "MODEL_OUTPUT_INVALID");
    console.log("✓ 非法 JSON：MODEL_OUTPUT_INVALID");

    mode = "schema";
    const schema = await call(validRequest);
    assert.equal(schema.status, 502);
    assert.equal(schema.body.error?.code, "MODEL_OUTPUT_INVALID");
    console.log("✓ Schema 不匹配：MODEL_OUTPUT_INVALID");

    mode = "error";
    const upstream = await call(validRequest);
    assert.equal(upstream.status, 502);
    assert.equal(upstream.body.error?.code, "UPSTREAM_ERROR");
    console.log("✓ 上游 500：UPSTREAM_ERROR");

    const credentialText = "请勿泄露 sk-abcdefghijklmnopqrstuvwx 这条密钥";
    const credential = await call({
      ...validRequest,
      content: credentialText,
    });
    assert.equal(credential.status, 400);
    assert.equal(credential.body.error?.code, "INVALID_REQUEST");
    assert.ok(!JSON.stringify(credential.body).includes(credentialText));
    console.log("✓ 原文含疑似 Key：INVALID_REQUEST，响应不回显");

    console.log("SANG-10 解析接口测试全部通过");
  } finally {
    AI_PROVIDER_PRESETS.deepseek.baseURL = originalBaseURL;
    if (originalDefaultKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalDefaultKey;
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { POST } from "../app/api/ai/test-connection/route";
import { AI_PROVIDER_PRESETS } from "../lib/ai-providers";

/**
 * SANG-29 验收测试：用本地 mock OpenAI 兼容服务验证
 * POST /api/ai/test-connection 的成功与错误映射。
 *
 * 运行：npm run test:byok
 */

type Mode = "ok" | "auth" | "rate" | "error";

type TestBody = {
  ok: boolean;
  data?: {
    provider?: string;
    model?: string;
    latencyMs?: number;
  };
  error?: {
    code?: string;
    message?: string;
  };
};

let mode: Mode = "ok";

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
    const parsed = JSON.parse(body) as { model?: string };
    const auth = String(req.headers.authorization ?? "");

    if (mode === "auth" || auth !== "Bearer test-key") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: { message: "invalid api key", type: "authentication_error" },
        }),
      );
      return;
    }

    if (mode === "rate") {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: { message: "rate limited", type: "rate_limit_error" },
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

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion",
        created: 1,
        model: parsed.model ?? "mock-model",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "pong" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      }),
    );
  });
});

async function call(body: unknown) {
  const request = new Request("http://localhost/api/ai/test-connection", {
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

  const valid = {
    provider: "deepseek",
    apiKey: "test-key",
    model: "mock-model",
  };

  try {
    const ok = await call(valid);
    assert.equal(ok.status, 200);
    assert.equal(ok.cacheControl, "no-store");
    assert.equal(ok.body.ok, true);
    assert.equal(ok.body.data?.provider, "deepseek");
    assert.equal(ok.body.data?.model, "mock-model");
    assert.ok(typeof ok.body.data?.latencyMs === "number");
    assert.ok(!JSON.stringify(ok.body).includes("test-key"));
    console.log("✓ 有效 Key：成功返回 provider/model/latencyMs，响应无 Key");

    const missing = await call({ ...valid, apiKey: "" });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error?.code, "AI_CONFIG_MISSING");
    console.log("✓ 缺少 Key：AI_CONFIG_MISSING");

    // 服务端默认 Key 兜底：请求 apiKey/model 为空时用 DEEPSEEK_API_KEY 与预设默认模型
    process.env.DEEPSEEK_API_KEY = "test-key";
    const viaDefault = await call({ provider: "deepseek", apiKey: "", model: "" });
    assert.equal(viaDefault.status, 200);
    assert.equal(viaDefault.body.ok, true);
    assert.equal(viaDefault.body.data?.model, AI_PROVIDER_PRESETS.deepseek.defaultModel);
    assert.ok(!JSON.stringify(viaDefault.body).includes("test-key"));
    delete process.env.DEEPSEEK_API_KEY;
    console.log("✓ 空 Key：回退服务端默认 Key 与默认模型，响应无 Key");

    const unsupported = await call({ ...valid, provider: "openai" });
    assert.equal(unsupported.status, 400);
    assert.equal(unsupported.body.error?.code, "AI_PROVIDER_UNSUPPORTED");
    console.log("✓ 非 deepseek：AI_PROVIDER_UNSUPPORTED");

    mode = "auth";
    const auth = await call(valid);
    assert.equal(auth.status, 401);
    assert.equal(auth.body.error?.code, "AI_AUTH_FAILED");
    assert.ok(!JSON.stringify(auth.body).includes("test-key"));
    console.log("✓ 上游 401：AI_AUTH_FAILED，响应无 Key");

    mode = "rate";
    const rate = await call(valid);
    assert.equal(rate.status, 429);
    assert.equal(rate.body.error?.code, "AI_RATE_LIMITED");
    console.log("✓ 上游 429：AI_RATE_LIMITED");

    mode = "error";
    const upstream = await call(valid);
    assert.equal(upstream.status, 502);
    assert.equal(upstream.body.error?.code, "UPSTREAM_ERROR");
    console.log("✓ 上游 500：UPSTREAM_ERROR");

    console.log("SANG-29 连接测试全部通过");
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

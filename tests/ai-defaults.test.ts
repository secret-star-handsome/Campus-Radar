import assert from "node:assert/strict";

import { GET } from "../app/api/ai/defaults/route";
import { AI_PROVIDER_PRESETS } from "../lib/ai-providers";

/**
 * GET /api/ai/defaults 测试：
 * - 只暴露 hasDefaultKey 布尔值与预设，不返回 Key 本身
 * - 随 DEEPSEEK_API_KEY 是否存在切换
 *
 * 运行：npm run test:defaults
 */

async function main() {
  const originalDefaultKey = process.env.DEEPSEEK_API_KEY;

  try {
    delete process.env.DEEPSEEK_API_KEY;
    const off = await GET();
    assert.equal(off.status, 200);
    assert.equal(off.headers.get("cache-control"), "no-store");
    const offText = await off.text();
    const offBody = JSON.parse(offText) as {
      provider: string;
      baseURL: string;
      defaultModel: string;
      hasDefaultKey: boolean;
    };
    assert.equal(offBody.provider, "deepseek");
    assert.equal(offBody.baseURL, AI_PROVIDER_PRESETS.deepseek.baseURL);
    assert.equal(offBody.defaultModel, AI_PROVIDER_PRESETS.deepseek.defaultModel);
    assert.equal(offBody.hasDefaultKey, false);
    assert.ok(!/sk-[a-zA-Z0-9]{8,}/.test(offText));
    console.log("✓ 无默认 Key：hasDefaultKey=false，返回预设信息");

    const secret = "sk-test-default-key-1234567890";
    process.env.DEEPSEEK_API_KEY = secret;
    const on = await GET();
    assert.equal(on.status, 200);
    const onText = await on.text();
    const onBody = JSON.parse(onText) as { hasDefaultKey: boolean };
    assert.equal(onBody.hasDefaultKey, true);
    assert.ok(!onText.includes(secret));
    assert.ok(!onText.includes("sk-test"));
    console.log("✓ 有默认 Key：hasDefaultKey=true，响应不含 Key");
  } finally {
    if (originalDefaultKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalDefaultKey;
  }

  console.log("GET /api/ai/defaults 测试全部通过");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

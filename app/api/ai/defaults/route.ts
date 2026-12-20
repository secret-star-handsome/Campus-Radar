import { connection, NextResponse } from "next/server";

import { getAiProviderPreset } from "@/lib/ai-providers";
import type { AiDefaultsData, AiProvider } from "@/types";

/**
 * GET /api/ai/defaults
 *
 * 前端用来判断「不填本地 Key 时能否走服务端默认 Key」。
 * 只返回预设信息与 hasDefaultKey 布尔值，绝不返回 Key 本身。
 */
function json(body: AiDefaultsData) {
  return NextResponse.json(body, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET() {
  // 标记为动态渲染：每次请求运行时读取 DEEPSEEK_API_KEY，不被静态化到构建产物里。
  // 单元测试直接调用 Route Handler 时没有 Next 请求作用域，connection() 会抛错，忽略即可。
  try {
    await connection();
  } catch {
    // outside request scope (unit tests)
  }

  const provider: AiProvider = "deepseek";
  const preset = getAiProviderPreset(provider);
  const hasDefaultKey = Boolean(process.env.DEEPSEEK_API_KEY?.trim());

  return json({
    provider,
    baseURL: preset.baseURL,
    defaultModel: preset.defaultModel,
    models: preset.models,
    hasDefaultKey,
  });
}

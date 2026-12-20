import {
  AI_PROVIDERS,
  type AiProvider,
  type AiProviderConfig,
} from "@/types";

/**
 * AI 供应商预设。
 *
 * 本期只开放 DeepSeek；新增供应商时在这里补充预设，并同步后端 allowlist。
 * Base URL 固定写死，前端不能传任意地址，避免服务端被当作 SSRF 代理。
 */
export type AiProviderPreset = {
  id: AiProvider;
  label: string;
  baseURL: string;
  defaultModel: string;
  models: string[];
};

export const AI_PROVIDER_PRESETS: Record<AiProvider, AiProviderPreset> = {
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    // AI Store 网关（OpenAI 兼容），与 claude-race 命令使用同一接口地址与 Key
    baseURL: "https://aistore.hztele.com.cn/v1",
    defaultModel: "Deepseek-v4.1-flash-1214",
    models: ["Deepseek-v4.1-flash-1214"],
  },
};

export function isSupportedAiProvider(value: string): value is AiProvider {
  return (AI_PROVIDERS as readonly string[]).includes(value);
}

export function getAiProviderPreset(provider: AiProvider): AiProviderPreset {
  return AI_PROVIDER_PRESETS[provider];
}

/** 去掉用户输入两侧空白；空模型回退到供应商默认模型。 */
export function normalizeAiProviderConfig(
  input: AiProviderConfig,
): AiProviderConfig {
  const preset = getAiProviderPreset(input.provider);
  return {
    provider: input.provider,
    apiKey: input.apiKey.trim(),
    model: input.model.trim() || preset.defaultModel,
  };
}

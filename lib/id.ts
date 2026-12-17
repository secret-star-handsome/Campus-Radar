/**
 * 生成唯一 ID（2.6）。
 *
 * `crypto.randomUUID()` 需要安全上下文（HTTPS 或 localhost）且浏览器较新。
 * 在 HTTP 局域网访问、旧浏览器或某些嵌入式 WebView 中可能不存在，
 * 直接调用会抛错导致「新增任务」按钮失效。
 *
 * 因此按优先级降级：
 *   1. crypto.randomUUID()
 *   2. crypto.getRandomValues() 拼装 UUID v4
 *   3. 时间戳 + Math.random（最后兜底，唯一性足够用于本地单机数据）
 */

/** 用 getRandomValues 拼一个 UUID v4 字符串。 */
function uuidFromRandomValues(): string | null {
  const c = globalThis.crypto;

  if (typeof c?.getRandomValues !== "function") return null;

  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);

  // 按 RFC 4122 设置版本号与变体位
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** 时间戳 + 随机数兜底。 */
function fallbackId(): string {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);

  return `id-${time}-${rand}`;
}

/** 生成一个唯一 ID，尽量使用标准 UUID。 */
export function createId(): string {
  const c = globalThis.crypto;

  if (typeof c?.randomUUID === "function") {
    try {
      return c.randomUUID();
    } catch {
      // 某些环境下存在但会抛错，继续降级
    }
  }

  return uuidFromRandomValues() ?? fallbackId();
}

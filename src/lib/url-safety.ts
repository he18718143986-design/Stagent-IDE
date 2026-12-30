/**
 * 前端 URL 安全校验（FE-007）。
 * 防止 javascript: / data: / vbscript: 等非预期协议进入 href、iframe src 或整页导航。
 */

const ALLOWED_HTTP_PROTOCOLS = new Set(["http:", "https:"]);
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function parseSafeHttpUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (!ALLOWED_HTTP_PROTOCOLS.has(url.protocol)) return null;
    return url;
  } catch {
    return null;
  }
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  const parsed = parseSafeHttpUrl(raw);
  return parsed ? parsed.toString() : null;
}

/**
 * 校验工作区切换导航（launchUrl）：仅允许同源或本机回环 http(s) 地址。
 */
export function isSafeLaunchUrl(
  raw: string | null | undefined,
  currentOrigin?: string,
): boolean {
  const parsed = parseSafeHttpUrl(raw);
  if (!parsed) return false;
  if (currentOrigin) {
    try {
      const originUrl = new URL(currentOrigin);
      if (parsed.origin === originUrl.origin) return true;
    } catch {
      // ignore invalid currentOrigin
    }
  }
  return LOOPBACK_HOSTNAMES.has(parsed.hostname);
}

/**
 * 校验图片预览地址：允许安全的 http(s) URL、相对路径或常见图片 data URL（排除 SVG 脚本载体）。
 */
export function sanitizeImageUrl(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return sanitizeHttpUrl(trimmed);
}

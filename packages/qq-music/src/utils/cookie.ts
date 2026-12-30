export function cookieToJson(
  cookie: string | Record<string, string> | undefined | null
): Record<string, string> {
  if (!cookie) return {};
  if (typeof cookie === "object") return { ...cookie };

  const cookieObj: Record<string, string> = {};
  cookie
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean)
    .forEach((item) => {
      const idx = item.indexOf("=");
      if (idx > -1) {
        const key = item.substring(0, idx).trim();
        const value = item.substring(idx + 1).trim();
        if (key) {
          cookieObj[key] = value;
        }
      }
    });

  return cookieObj;
}

export function cookieToString(
  cookieObj: Record<string, string> | undefined | null
): string {
  if (!cookieObj) return "";
  return Object.entries(cookieObj)
    .map(([key, val]) => `${key}=${val}`)
    .join("; ");
}

export function parseSetCookie(
  setCookieHeaders: string[] | string | null | undefined
): Record<string, string> {
    if (!setCookieHeaders) return {}
    const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders]
    const cookies: Record<string, string> = {}

    for (const item of list) {
        if (!item) continue
        const first = item.split(';')[0]?.trim()
        if (!first) continue
        const idx = first.indexOf('=')
        if (idx <= 0) continue

        const key = first.slice(0, idx).trim()
        const value = first.slice(idx + 1).trim()
        if (!key) continue

        const existing = cookies[key]
        if (existing === undefined) {
            cookies[key] = value
        } else if (existing === '' && value !== '') {
            cookies[key] = value
        }
        // 已有非空值，后续（包含清空用）一律忽略
    }

    return cookies
}

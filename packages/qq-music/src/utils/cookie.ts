/**
 * 将 Cookie 字符串解析为键值对对象.
 *
 * @param cookie Cookie 字符串或对象
 * @returns 解析后的键值对对象
 */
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

/**
 * 将 Cookie 键值对对象序列化为 Header 字符串.
 *
 * @param cookieObj Cookie 键值对对象
 * @returns Cookie 头部字符串
 */
export function cookieToString(
  cookieObj: Record<string, string> | undefined | null
): string {
  if (!cookieObj) return "";
  return Object.entries(cookieObj)
    .map(([key, val]) => `${key}=${val}`)
    .join("; ");
}

/**
 * 从 HTTP 响应头解析 Set-Cookie 数组。
 *
 * ⚠️ 同一个 key 可能出现多次**且其中一条是空值**：ptlogin 在 check_sig 的 302 里
 * 会先下发有值的 `p_skey=xxxx`，再补一条 `p_skey=`（给别的 domain 清值）。
 * 简单「后者覆盖前者」会把有值的覆盖成空 —— 之后拿不到 p_skey、authorize 就会
 * 跳到 `oauth2.0/show?which=Login`（表现为「OAuth 授权换码失败」）。
 * 旧移植里那句「同 key 多次出现优先保留第一次」就是在绕这个坑。
 *
 * 这里的规则：**保留第一个非空值**；只有当全部出现都是空值时，结果才是空。
 */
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
            // 之前是空值，这次有值 → 采用有值的
            cookies[key] = value
        }
        // 已有非空值，后续（包含清空用）一律忽略
    }

    return cookies
}

/** 验证 asset 协议下 sdk.js 绝对 URL 的推导逻辑（模拟 page.html 里的 sdkSrc） */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
const html = await readFile(join(pluginDir, 'page.html'), 'utf8')

const assert = (cond, msg) => { if (!cond) throw new Error(msg) }

// 1. 不能有静态 <script src="./sdk.js">（asset 协议下会 403）
assert(!/<script\s+src\s*=\s*["']\.\/sdk\.js["']/i.test(html), '不应有静态相对 script src')

// 2. 必须有动态加载器：从 location.pathname 反推
assert(/decodeURIComponent\(location\.pathname/.test(html), '缺少 pathname 解码')
assert(/encodeURIComponent\(dir \+ 'sdk\.js'\)/.test(html), '缺少 sdk.js URL 重编码')
assert(/tag\.onload\s*=\s*function|tag\.addEventListener\(['"]load/.test(html), '应在 sdk 加载完成后启动主逻辑')
assert(/location\.protocol === 'file:'/.test(html), '应兼容 file:// 源')

// 3. 复现推导逻辑，核对真实路径下的 URL
const realPath = 'C:/Users/kun/AppData/Roaming/leafy/plugins/netease-cloud-music@0.1.6/page.html'
const origin = 'http://asset.localhost'
const pathname = '/' + encodeURIComponent(realPath) // asset.localhost 的实际形态
const raw = decodeURIComponent(pathname.replace(/^\//, ''))
const slash = raw.lastIndexOf('/')
const dir = slash >= 0 ? raw.slice(0, slash + 1) : ''
const sdkUrl = origin + '/' + encodeURIComponent(dir + 'sdk.js')

assert(sdkUrl === 'http://asset.localhost/C%3A%2FUsers%2Fkun%2FAppData%2FRoaming%2Fleafy%2Fplugins%2Fnetease-cloud-music%400.1.6%2Fsdk.js', `URL 推导错误：${sdkUrl}`)
// 反解回去必须是 sdk.js 的真实路径
assert(decodeURIComponent(sdkUrl.slice(origin.length + 1)) === 'C:/Users/kun/AppData/Roaming/leafy/plugins/netease-cloud-music@0.1.6/sdk.js', '反解路径不对')

console.log('PASS sdk-url: 无静态相对 src / 动态推导 URL 正确 / file:// 兼容 / onload 启动')

import { call } from '../ncm.ts'
import { load, assert } from './harness.mjs'

export const name = 'getSongLink'

/** 固定用一首有版权的歌；未登录时 url 允许为 null，规则见下 */
const SONG_ID = '167882'

export async function run(cookie) {
    const commands = await load(cookie)

    // 底层真网硬断言：song_url_v1 必须返回 code 200（xeapi 公钥初始化是否生效就看这里）
    const res = await call('song_url_v1', { id: SONG_ID, level: 'standard' })
    assert(res?.status === 200 && res.body?.code === 200, `song_url_v1 失败：${JSON.stringify(res?.body).slice(0, 120)}`)
    assert(Array.isArray(res.body.data), 'data 不是数组')
    const direct = res.body.data?.[0]?.url ?? null

    // 命令层必须与「直接调接口」同进退 —— 只断言「类型是 string 或 null」测不出
    // 「参数名画错导致恒返回 null」这类静默失败（曾经原样发生过）。
    // ⚠️ 不能比字符串相等：链接里有 CDN 节点（m702/m802…）与时效 token，两次调用必然不同。
    const actual = await commands.get('getSongLink')({ pluginSongId: SONG_ID, quality: 'Standard' })
    assert(
        (actual === null) === (direct === null),
        `命令与直连的「有无链接」不一致：command=${actual ? '有' : 'null'} direct=${direct ? '有' : 'null'}`,
    )
    if (actual && direct) {
        const path = (u) => new URL(u).pathname
        assert(path(actual) === path(direct), '命令与直连拿到的是不同文件')
    }

    // 缺 pluginSongId 时必须明确返回 null，而不是发一次无 id 的请求
    const noArg = await commands.get('getSongLink')({ quality: 'Standard' })
    assert(noArg === null, '缺 pluginSongId 时应返回 null')

    return `code=200 data=${res.body.data.length} url=${actual ? '有' : 'null（未登录/版权限制）'}`
}

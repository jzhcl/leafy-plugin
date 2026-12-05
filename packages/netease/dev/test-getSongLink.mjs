import { call } from '../ncm.mjs'
import { load, assert } from './harness.mjs'

export const name = 'getSongLink'

export async function run(cookie) {
    const commands = await load(cookie)
    // 底层真网硬断言：song_url_v1 必须返回 code 200（xeapi 公钥初始化是否生效就看这里）
    const res = await call('song_url_v1', { id: '167882', level: 'standard' })
    assert(res?.status === 200 && res.body?.code === 200, `song_url_v1 失败：${JSON.stringify(res?.body).slice(0, 120)}`)
    assert(Array.isArray(res.body.data), 'data 不是数组')
    // 未登录 / 版权限制时 url 可能为 null，这是合法结果，不伪断言一定有链接
    const link = await commands.get('getSongLink')({ meta: { id: '167882' }, quality: 'Standard' })
    assert(link === null || typeof link === 'string', 'getSongLink 返回值类型错误')
    return `code=200 data=${res.body.data.length} url=${link ? '有' : 'null（未登录/版权限制）'}`
}

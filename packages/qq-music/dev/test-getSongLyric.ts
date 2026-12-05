// @ts-nocheck — 验证脚本由 Node 直接运行，不纳入插件严格类型检查
import { load, assert } from './harness.ts'

export const name = 'getSongLyric'

export async function run(credential) {
    const { commands, dispose } = await load(credential)
    try {
        const found = await commands.get('search')({ keyword: '海阔天空', page: 1, pageSize: 1 })
        assert(found.songs?.length > 0, '搜索无结果，无法取歌词')
        const res = await commands.get('getSongLyric')({ meta: found.songs[0] })
        assert(typeof res.lyric === 'string' && res.lyric.length > 0, 'lyric 为空')
        return `lyric=${res.lyric.length}字符 klyric=${res.klyric ? '有' : '无'}`
    } finally { await dispose() }
}

// @ts-nocheck — 验证脚本由 Node 直接运行，不纳入插件严格类型检查
import { load, assert } from './harness.ts'

export const name = 'search'

export async function run(credential) {
    const { commands, dispose } = await load(credential)
    try {
        const res = await commands.get('search')({ keyword: '海阔天空', page: 1, pageSize: 3 })
        assert(Array.isArray(res.songs) && res.songs.length > 0, 'songs 为空')
        assert(Number.isFinite(res.total) && res.total > 0, 'total 无效')
        assert(typeof res.isEnd === 'boolean', 'isEnd 缺失')
        const song = res.songs[0]
        assert(typeof song.id === 'string' && song.id.length > 0, 'id 不是非空字符串')
        assert(typeof song.name === 'string' && song.name.length > 0, 'name 为空')
        assert(Array.isArray(song.singer) && song.singer.length > 0, 'singer 为空')
        assert(typeof song.duration === 'number' && song.duration > 0, 'duration 无效')
        assert(Array.isArray(song.supportQualities), 'supportQualities 缺失')
        return `songs=${res.songs.length} total=${res.total} first=${song.name}/${song.duration}s`
    } finally { await dispose() }
}

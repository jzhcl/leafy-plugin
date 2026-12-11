import { load, assert } from './harness.mjs'

export const name = 'search'

export async function run(cookie) {
    const commands = await load(cookie)
    const res = await commands.get('search')({ keyword: '海阔天空', page: 1, pageSize: 3 })

    // 字段名是 `items`（与宿主响应对齐）；`songs` 是旧名，已废弃
    assert(Array.isArray(res.items) && res.items.length > 0, 'items 为空')
    assert(Number.isFinite(res.total) && res.total > 0, 'total 无效')
    assert(typeof res.isEnd === 'boolean', 'isEnd 缺失')

    const song = res.items[0]
    // 插件侧主键必须在 pluginSongId —— 宿主取链接/歌词都从这拿，缺了整条链路断
    assert(typeof song.pluginSongId === 'string' && song.pluginSongId.length > 0, 'pluginSongId 不是非空字符串')
    assert(typeof song.name === 'string' && song.name.length > 0, 'name 为空')
    assert(typeof song.album === 'string', 'album 不是字符串（应为纯专辑名）')
    assert(typeof song.singer === 'string' && song.singer.length > 0, 'singer 不是字符串')
    assert(typeof song.duration === 'number' && song.duration > 0, 'duration（dt/1000）无效')
    assert(typeof song.pic === 'string' && song.pic.startsWith('http'), '封面 pic 无效')

    // meta：歌手列表与数值音质是宿主 UI 的唯一依赖，必须给
    assert(Array.isArray(song.meta?.singers) && song.meta.singers.length > 0, 'meta.singers 为空')
    assert(
        Array.isArray(song.meta?.qualityInfo) && song.meta.qualityInfo.length > 0,
        'meta.qualityInfo 为空（宿主据此派生音质标签）',
    )
    assert(
        song.meta.qualityInfo.every((q) => typeof q.bytes === 'number' && q.bytes > 0),
        'qualityInfo 含 bytes<=0 的档',
    )

    return `items=${res.items.length} total=${res.total} first=${song.name} / ${song.singer} ${song.duration}s 音质${song.meta.qualityInfo.length}档`
}

import { load, assert } from './harness.mjs'

export const name = 'search'

export async function run(credential) {
    const commands = await load(credential)
    const res = await commands.get('search')({ keyword: '晴天 周杰伦', page: 1, pageSize: 3 })

    assert(Array.isArray(res.items) && res.items.length > 0, 'items 为空')
    assert(Number.isFinite(res.total) && res.total > 0, 'total 无效')
    assert(typeof res.isEnd === 'boolean', 'isEnd 缺失')
    assert(res.total > res.items.length, `total 未反映源站总数：${res.total}`)
    assert(res.isEnd === false, '首屏还有更多结果时 isEnd 不应为 true')

    const page2 = await commands.get('search')({ keyword: '晴天 周杰伦', page: 2, pageSize: 3 })
    assert(page2.items.length > 0, '第 2 页为空')
    assert(page2.total === res.total, `第 2 页 total 不一致：${page2.total} != ${res.total}`)
    assert(page2.isEnd === false, '第 2 页 isEnd 不应为 true')
    assert(page2.items[0].pluginSongId !== res.items[0].pluginSongId, '第 2 页与第 1 页返回相同结果')

    const song = res.items[0]
    assert(typeof song.pluginSongId === 'string' && song.pluginSongId.length > 0, 'pluginSongId 不是非空字符串')
    assert(song.pluginId === undefined, 'SearchItem 不应带 pluginId（宿主回填）')
    assert(typeof song.name === 'string' && song.name.length > 0, 'name 为空')
    assert(typeof song.album === 'string', 'album 不是字符串')
    assert(typeof song.singer === 'string' && song.singer.length > 0, 'singer 不是字符串')
    assert(typeof song.duration === 'number' && song.duration > 0, 'duration 无效')
    assert(typeof song.pic === 'string' && song.pic.startsWith('https://'), `封面 pic 无效：${song.pic}`)
    assert(!/\{size\}/.test(song.pic), '封面地址未替换 {size} 占位')

    assert(Array.isArray(song.meta?.singers) && song.meta.singers.length > 0, 'meta.singers 为空')
    assert(Array.isArray(song.meta?.qualityInfo) && song.meta.qualityInfo.length > 0, 'meta.qualityInfo 为空')
    for (const q of song.meta.qualityInfo) {
        assert(typeof q.type === 'string' && typeof q.bytes === 'number' && q.bytes > 0, `qualityInfo 项非法：${JSON.stringify(q)}`)
    }

    // 取链私有数据：hash / mixSongId 必须随 Song 快照保留
    const priv = song.meta?.plugin?.['kugou-music']
    assert(priv && typeof priv.hash === 'string' && priv.hash.length > 0, 'meta.plugin[kugou-music].hash 缺失')
    assert(typeof priv.mixSongId === 'string' && priv.mixSongId.length > 0, 'meta.plugin[kugou-music].mixSongId 缺失')
    assert(typeof priv.albumId === 'string', 'meta.plugin[kugou-music].albumId 不是字符串')

    assert(song.meta.access?.paidOnly === true, `VIP 曲应标 meta.access.paidOnly：${JSON.stringify(song.meta.access)}`)
    assert(song.meta.originalArtist === true, '原唱曲应标 meta.originalArtist')
    assert(song.meta.language === '国语', `meta.language 应从 trans_param.language 读取：${song.meta.language}`)

    const lyricRes = await commands.get('search')({ keyword: '故事的小黄花', page: 1, pageSize: 5 })
    const lyricHit = lyricRes.items.find((it) => it.name === '晴天' && it.singer === '周杰伦') ?? lyricRes.items[0]
    assert(Array.isArray(lyricHit?.lyricSnippet) && lyricHit.lyricSnippet.length > 0, '歌词检索应返回 lyricSnippet')
    const lyricText = lyricHit.lyricSnippet.join(' ')
    assert(lyricText.includes('故事的小黄花'), `歌词片段应包含命中句：${lyricText}`)
    assert(lyricText.includes('<b>故事的小黄花</b>'), `歌词片段应带 <b> 高亮：${lyricText}`)

    const empty = await commands.get('search')({ keyword: '   ' })
    assert(Array.isArray(empty.items) && empty.items.length === 0 && empty.total === 0 && empty.isEnd === true, '空关键词应返回空页')

    return `items=${res.items.length} total=${res.total} first=${song.name} / ${song.singer} ${song.duration}s 音质${song.meta.qualityInfo.length}档`
}

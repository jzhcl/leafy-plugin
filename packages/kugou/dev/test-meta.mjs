import { assert } from './harness.mjs'
import { toSong, readKugouMeta, PLUGIN_ID } from '../src/mapper.ts'
import { parseKrc } from '../src/krc.ts'

export const name = 'meta'

function checkMapper() {
    const search = toSong({
        SongName: '晴天 (Live)',
        Singers: [{ id: 123, name: '周杰伦' }],
        SingerName: '周杰伦',
        AlbumName: '叶惠美',
        AlbumID: '966846',
        FileHash: 'B3A52A7A958BF0AED0EBFBA2E9A818B7',
        FileSize: 4317311,
        HQFileHash: 'HQHASH',
        HQFileSize: 10792943,
        SQFileSize: 31529675,
        SuperFileSize: 0,
        ResFileSize: 55397039,
        Duration: 269,
        Image: 'http://imge.kugou.com/stdmusic/{size}/cover.jpg',
        PublishDate: '2003-07-31',
        Language: '国语',
        Privilege: 10,
        PayType: 3,
        MixSongID: '32100650',
        Audioid: 20505418,
    })
    assert(search !== null, '搜索条目应能映射')
    assert(search.pluginSongId === 'B3A52A7A958BF0AED0EBFBA2E9A818B7', `hash 错：${search.pluginSongId}`)
    assert(search.name === '晴天 (Live)', `name 错：${search.name}`)
    assert(search.singer === '周杰伦', `singer 错：${search.singer}`)
    assert(search.album === '叶惠美', `album 错：${search.album}`)
    assert(search.duration === 269, `duration 错：${search.duration}`)
    assert(search.pic === 'https://imge.kugou.com/stdmusic/400/cover.jpg', `pic 错：${search.pic}`)
    assert(search.meta.version?.kind === 'live' && search.meta.version?.label === 'Live', `Live 版本未识别：${JSON.stringify(search.meta.version)}`)
    assert(search.meta.language === '国语', `language 错：${search.meta.language}`)
    assert(search.meta.releaseDate === '2003-07-31', `releaseDate 错：${search.meta.releaseDate}`)
    assert(search.meta.singers?.[0]?.id === '123' && search.meta.singers?.[0]?.name === '周杰伦', 'singers 错')
    const qi = search.meta.qualityInfo ?? []
    assert(qi.length === 4, `qualityInfo 应有 4 档（含 ResFileSize 的 Hi-Res），实际 ${qi.length}`)
    assert(qi[0].type === 'Standard' && qi[0].bytes === 4317311, 'Standard 档错')
    assert(qi[1].type === 'HQ' && qi[1].bytes === 10792943, 'HQ 档错')
    assert(qi[2].type === 'SQ' && qi[2].bytes === 31529675, 'SQ 档错')
    assert(qi[3].type === 'Hi-Res' && qi[3].bytes === 55397039, `Hi-Res 档应由 ResFileSize 得出：${JSON.stringify(qi[3])}`)
    const priv = search.meta.plugin?.[PLUGIN_ID]
    assert(priv?.hash === 'B3A52A7A958BF0AED0EBFBA2E9A818B7' && priv?.mixSongId === '32100650' && priv?.albumId === '966846', `plugin meta 错：${JSON.stringify(priv)}`)

    const paid = toSong({
        SongName: '起风了',
        Singers: [{ id: 720936, name: '买辣椒也用券' }],
        SingerName: '买辣椒也用券',
        AlbumName: '起风了 (旧版)',
        AlbumID: '53303903',
        FileHash: '1B742D449F9FC81C029B676814147C49',
        FileSize: 5007779,
        HQFileSize: 12519132,
        SQFileSize: 27578532,
        Duration: 312,
        Privilege: 10,
        PayType: 3,
        IsOriginal: 1,
        Suffix: '(旧版)',
        MixSongID: '373302701',
        trans_param: { language: '国语', is_original: 1, songname_suffix: '(旧版)' },
    })
    assert(paid?.meta.access?.paidOnly === true, 'VIP 曲应标 meta.access.paidOnly')
    assert(paid?.meta.originalArtist === true, '原唱曲应标 meta.originalArtist')
    assert(paid?.meta.language === '国语', `语种应回退 trans_param.language：${paid?.meta.language}`)
    assert(
        paid?.meta.version?.kind === 'unknown' && paid?.meta.version?.label === '旧版',
        `Suffix 版本未识别：${JSON.stringify(paid?.meta.version)}`,
    )

    const free = toSong({
        SongName: '起风了 (Live)',
        SingerName: '林俊杰',
        AlbumName: 'x',
        AlbumID: '1',
        FileHash: 'FREEHASH',
        FileSize: 4000000,
        Duration: 200,
        Privilege: 0,
        PayType: 0,
        IsOriginal: 0,
        trans_param: { language: '国语', is_original: 2 },
    })
    assert(free?.meta.access === undefined, `免费曲不应标 paidOnly：${JSON.stringify(free?.meta.access)}`)
    assert(free?.meta.originalArtist === undefined, `非原唱不应标 originalArtist：${free?.meta.originalArtist}`)
    assert(free?.meta.version?.kind === 'live' && free?.meta.version?.label === 'Live', '歌名括号的 Live 版本识别错')

    const rank = toSong({
        songname: '借漫天的雪',
        authors: [{ author_id: 24210294, author_name: '张太保' }],
        album_audio_id: 1005141407,
        album_id: 219599853,
        album_info: { album_name: '借漫天的雪', sizable_cover: 'http://imge.kugou.com/stdmusic/{size}/x.png' },
        audio_info: {
            hash_128: 'D4AA6A9D0B8C311EB5734DB60EE2C9ED',
            filesize_128: 3796107,
            filesize_320: 9000000,
            filesize_flac: 28097979,
            duration_128: 237000,
        },
    })
    assert(rank !== null, '榜单歌曲应能映射')
    assert(rank.pluginSongId === 'D4AA6A9D0B8C311EB5734DB60EE2C9ED', `榜单歌曲 hash 错：${rank.pluginSongId}`)
    assert(rank.singer === '张太保', `榜单歌曲 singer 错：${rank.singer}`)
    assert(rank.duration === 237, `榜单歌曲 duration 应把毫秒换算成秒：${rank.duration}`)
    assert(rank.pic === 'https://imge.kugou.com/stdmusic/400/x.png', `榜单歌曲 pic 错：${rank.pic}`)
    assert(rank.meta.plugin?.[PLUGIN_ID]?.mixSongId === '1005141407', '榜单歌曲 mixSongId 错')
    assert((rank.meta.qualityInfo ?? []).length === 3, '榜单歌曲 qualityInfo 档数错')

    const pl = toSong({
        hash: '22BDFDDAF02E14B50DF6212CFE2254F2',
        name: '新地、卢克 - 我不是刘德华',
        remark: '我不是刘德华',
        album_id: '49884478',
        albuminfo: { id: 49884478, name: '我不是刘德华' },
        singerinfo: [{ name: '新地' }, { name: '卢克' }],
        timelen: 291578,
        cover: 'http://imge.kugou.com/stdmusic/{size}/c.jpg',
        relate_goods: [
            { hash: '22BDFDDAF02E14B50DF6212CFE2254F2', size: 4665894, bitrate: 128 },
            { hash: 'x2', size: 11664412, bitrate: 320 },
            { hash: 'x3', size: 30463986, bitrate: 835 },
        ],
    })
    assert(pl !== null, '歌单曲目应能映射')
    assert(pl.name === '我不是刘德华', `歌单曲目 name 错：${pl.name}`)
    assert(pl.singer === '新地 & 卢克', `歌单曲目 singer 错：${pl.singer}`)
    assert(pl.duration === 292, `歌单曲目 duration 错：${pl.duration}`)
    assert(pl.meta.plugin?.[PLUGIN_ID]?.mixSongId === '', '歌单曲目无 mixsongid 时应为空串')
    assert((pl.meta.qualityInfo ?? []).length === 3, '歌单曲目 relate_goods 应折出 3 档')

    assert(toSong({ songname: 'x' }) === null, '缺 hash 应返回 null')
    assert(toSong(null) === null, 'null 输入应返回 null')

    assert(readKugouMeta(undefined) === undefined, 'undefined meta 应返回 undefined')
    assert(readKugouMeta({ plugin: { [PLUGIN_ID]: { hash: 'H', mixSongId: '1', albumId: '2' } } })?.hash === 'H', 'readKugouMeta 取值错')
}

function checkKrc() {
    const krc = [
        '[ti:测试]',
        '[ar:歌手]',
        '[offset:0]',
        '[0,1000]<0,250,0>你<250,250,0>好<500,500,0>呀',
        '[1000,2000]<0,1000,0>世<1000,1000,0>界',
        '[language:abc]',
    ].join('\n')
    const parsed = parseKrc(krc)
    assert(parsed.klyric.length === 2, `klyric 行数错：${parsed.klyric.length}`)
    assert(parsed.klyric[0].start === 0 && parsed.klyric[0].duration === 1000, '首行时间错')
    assert(parsed.klyric[0].words.length === 3, '首行字数错')
    assert(parsed.klyric[0].words[1].word === '好' && parsed.klyric[0].words[1].start === 250, '首行逐字时间应相对行首换算')
    assert(parsed.klyric[1].words[0].start === 1000, `次行首字 start 应为 1000（绝对时间），实际 ${parsed.klyric[1].words[0].start}`)
    assert(parsed.klyric[1].words[1].start === 2000, '次行次字 start 错')
    assert(parsed.lyric.includes('[00:00.000]你好呀') && parsed.lyric.includes('[00:01.000]世界'), `合成 LRC 错：${parsed.lyric}`)
    assert(!parsed.lyric.includes('[language:'), 'language 行不应进 LRC')
    assert(parseKrc('').lyric === '' && parseKrc('').klyric.length === 0, '空输入应返回空结果')
}

export async function run() {
    checkMapper()
    checkKrc()
    return 'mapper(kugou 4 来源形状) ok / krc(绝对时间+合成LRC) ok'
}

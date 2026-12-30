import { load, assert } from './harness.mjs'
import { toSong, TRIAL_MS } from '../src/mapper.ts'

export const name = 'meta'

const near = (a, b, eps = 0.01) => Math.abs(Number(a) - Number(b)) <= eps

function checkMapper() {
    const full = toSong({
        id: 123,
        mid: 'testMid',
        name: '测试歌',
        title: '测试歌 (Live)',
        subtitle: '《甲》电影主题曲|《乙》电视剧片尾曲',
        tag: 11,
        version: 3,
        language: 1,
        genre: 36,
        time_public: '2020-01-02',
        index_cd: 2,
        index_album: 5,
        bpm: 128,
        volume: { gain: -5.5, lra: 4.2, peak: 0.9 },
        pay: { pay_play: 1, pay_down: 1, pay_month: 1 },
        file: { media_mid: 'mm', size_128mp3: 100, size_320mp3: 200, size_flac: 300, size_new: [400], size_try: 500 },
    })
    assert(full.meta.version?.kind === 'live' && full.meta.version?.label === 'Live', `Live 版本未识别：${JSON.stringify(full.meta.version)}`)
    assert(full.meta.originalArtist === true, 'tag=11 应标 originalArtist')
    assert(full.meta.access?.paidOnly === true, 'pay_play=1 应标 paidOnly')
    assert(full.meta.access?.trial?.startMs === 0 && full.meta.access?.trial?.endMs === TRIAL_MS, 'access.trial 应为曲首 60s')
    assert(Array.isArray(full.meta.works) && full.meta.works.length === 2, `作品应解析 2 条：${JSON.stringify(full.meta.works)}`)
    assert(full.meta.works[0].title === '甲' && full.meta.works[0].kind === 'movie' && full.meta.works[0].usage === 'theme', '首条作品归类错')
    assert(full.meta.works[1].title === '乙' && full.meta.works[1].kind === 'tv' && full.meta.works[1].usage === 'ending', '次条作品归类错')
    assert(full.meta.subtitle === undefined, '作品解析成功后不应再写 subtitle')
    assert(full.meta.releaseDate === '2020-01-02', `releaseDate 错：${full.meta.releaseDate}`)
    assert(full.meta.albumTrack?.disc === 2 && full.meta.albumTrack?.track === 5, `albumTrack 错：${JSON.stringify(full.meta.albumTrack)}`)
    assert(full.meta.bpm === 128, `bpm 错：${full.meta.bpm}`)
    assert(full.meta.loudness?.gain === -5.5 && full.meta.loudness?.lra === 4.2 && full.meta.loudness?.peak === 0.9, `loudness 错：${JSON.stringify(full.meta.loudness)}`)
    assert(full.meta.language === '粤语', `language 错：${full.meta.language}`)
    assert(full.meta.genre === 'Rock', `genre 错：${full.meta.genre}`)

    const unknown = toSong({
        mid: 'x', name: 'X (Explicit)', title: 'X (Explicit)', ov: 1,
        language: 99, genre: 99, pay: { pay_play: 0, pay_month: 1 },
        vf: [-6, 0.8, 3.5],
    })
    assert(unknown.meta.explicit === true, 'Explicit 标签未识别')
    assert(unknown.meta.originalArtist === undefined, '无 search tag（只有 ov=1）不应标 originalArtist')
    assert(unknown.meta.access === undefined, 'pay_play=0 不应标 paidOnly')
    assert(unknown.meta.language === undefined && unknown.meta.genre === undefined, '未知分类码应省略')
    assert(near(unknown.meta.loudness?.gain, -6) && near(unknown.meta.loudness?.lra, 3.5) && near(unknown.meta.loudness?.peak, 0.8), `vf 兜底 loudness 错：${JSON.stringify(unknown.meta.loudness)}`)

    const plain = toSong({ mid: 'p', name: '纯字幕', subtitle: '某剧原声带', pay: { pay_play: 0 } })
    assert(plain.meta.subtitle === '某剧原声带' && plain.meta.works === undefined, 'subtitle 解析不出作品时应保留原文')

    const hinted = toSong({ mid: 'h', name: '小美满', title: '小美满 (童声版)' })
    assert(hinted.meta.version?.kind === 'unknown' && hinted.meta.version?.label === '童声版', `版本痕迹应落 unknown+label：${JSON.stringify(hinted.meta.version)}`)
}

export async function run(credential) {
    checkMapper()

    const commands = await load(credential)
    let found = null
    for (let attempt = 0; attempt < 3 && !found; attempt++) {
        const res = await commands.get('search')({ keyword: '你我 陈妍希', page: 1, pageSize: 10 })
        found = res.items?.find((s) => s.pluginSongId === '002RObAR33JylL') ?? null
        if (!found) await new Promise((r) => setTimeout(r, 400))
    }
    assert(found, '搜索未返回 002RObAR33JylL')
    const m = found.meta
    assert(m.works?.[0]?.title === '神雕侠侣' && m.works[0].kind === 'tv' && m.works[0].usage === 'ending', `works 错：${JSON.stringify(m.works)}`)
    assert(m.subtitle === undefined, 'works 已解析不应再带 subtitle')
    assert(m.releaseDate === '2014-12-02', `releaseDate 错：${m.releaseDate}`)
    assert(m.albumTrack?.track === 3 && m.albumTrack?.disc === undefined, `albumTrack 错：${JSON.stringify(m.albumTrack)}`)
    assert(m.bpm === 64, `bpm 错：${m.bpm}`)
    assert(near(m.loudness?.gain, -7.366) && near(m.loudness?.lra, 9.306) && near(m.loudness?.peak, 1), `loudness 错：${JSON.stringify(m.loudness)}`)
    assert(m.genre === 'Pop' && m.language === '国语', `genre/language 错：${m.genre}/${m.language}`)
    assert(m.access?.paidOnly === true && m.access?.trial?.startMs === 0 && m.access?.trial?.endMs === TRIAL_MS, `access 错：${JSON.stringify(m.access)}`)
    assert(m.originalArtist === true, 'search tag=11 的 002RObAR33JylL 应标 originalArtist')

    const qingtian = await commands.get('search')({ keyword: '晴天 周杰伦', page: 1, pageSize: 10 })
    const studio = qingtian.items?.find((s) => s.meta?.originalArtist === true)
    const other = qingtian.items?.find((s) => s.pluginSongId !== studio?.pluginSongId && s.meta?.originalArtist === undefined)
    assert(studio && other, '晴天 搜索结果应按 tag=11 区分原唱与非原唱')

    return `002RObAR33JylL works=${m.works.length}(${m.works[0].kind}/${m.works[0].usage}) release=${m.releaseDate} track#${m.albumTrack.track} bpm=${m.bpm} loudness=${m.loudness.gain}/${m.loudness.lra}/${m.loudness.peak} ${m.genre}/${m.language} paidOnly=${m.access.paidOnly} original=${m.originalArtist} trial=${m.access.trial.startMs}~${m.access.trial.endMs}`
}

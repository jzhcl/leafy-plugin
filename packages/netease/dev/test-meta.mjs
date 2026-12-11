/**
 * meta 解析规则的离线测试 —— 不连网，直接喂原始字段。
 *
 * 运行：`node dev/test-meta.mjs`
 * 为什么不进 `run.mjs`：那边是**真网套件**（两段式 cookie），这里是纯函数断言，
 * 混在一起会让「没网」看起来像「规则错」。
 */
import { parseSongMeta } from '../meta.ts'
import { toSong } from '../mapper.ts'

let pass = 0
let fail = 0

const norm = (v) => JSON.stringify(v ?? null)

const eq = (label, actual, expected) => {
    const ok = norm(actual) === norm(expected)
    ok ? pass++ : fail++
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}`)
    if (!ok) console.log(`        实际 ${norm(actual)}\n        期望 ${norm(expected)}`)
}

const truthy = (label, cond, detail = '') => {
    cond ? pass++ : fail++
    console.log(`[${cond ? 'PASS' : 'FAIL'}] ${label}${detail ? ` ${detail}` : ''}`)
}

// ==================== 标题拆分与版本 ====================

{
    const p = parseSongMeta({ name: '海阔天空(Live)', mainTitle: '海阔天空', additionalTitle: '(Live)' })
    eq('L0 官方拆分 (Live)：歌名', p.name, '海阔天空')
    eq('L0 官方拆分 (Live)：版本', p.meta.version, { kind: 'live', label: 'Live' })
}

{
    const p = parseSongMeta({ name: '无羁竹笛版' })
    eq('L2 无括号后缀：歌名', p.name, '无羁')
    eq('L2 无括号后缀：版本归不了类但保留 label', p.meta.version, { kind: 'unknown', label: '竹笛版' })
}

{
    const p = parseSongMeta({ name: '漠河舞厅live' })
    eq('L2 小写无括号 live：歌名', p.name, '漠河舞厅')
    eq('L2 小写无括号 live：kind', p.meta.version?.kind, 'live')
}

{
    const p = parseSongMeta({ name: '过火(DJ版）' })
    eq('L1 半角左括号 + 全角右括号：歌名', p.name, '过火')
    eq('L1 括号混用：DJ 版', p.meta.version?.kind, 'dj')
}

{
    const p = parseSongMeta({ name: '晴天 (女声版))' })
    eq('L1 重复右括号：歌名', p.name, '晴天')
    eq('L1 重复右括号：版本', p.meta.version, { kind: 'unknown', label: '女声版' })
}

{
    const p = parseSongMeta({ name: '光年之外 (0.9x)' })
    eq('L1 变速版：版本', p.meta.version, { kind: 'unknown', label: '0.9x' })
}

{
    const p = parseSongMeta({ name: '起风了 (伴奏)' })
    eq('伴奏 → instrumental', p.meta.version, { kind: 'instrumental', label: '伴奏' })
}

{
    const p = parseSongMeta({ name: '起风了(纯钢琴版)' })
    eq('纯钢琴版 → unknown（器乐改编，不是伴奏）', p.meta.version?.kind, 'unknown')
}

{
    const p = parseSongMeta({ name: '童话镇Plus（Live）' })
    eq('Plus 不算版本词：歌名', p.name, '童话镇Plus')
    eq('全角括号 Live', p.meta.version?.kind, 'live')
}

{
    const p = parseSongMeta({ name: '漠河舞厅·2022' })
    eq('·2022 不产生版本（属曲名一部分）', p.meta.version, undefined)
    eq('·2022 歌名不动', p.name, '漠河舞厅·2022')
}

{
    const p = parseSongMeta({ name: '无羁. ' })
    eq('尾部脏点被清掉', p.name, '无羁')
}

// ==================== 翻唱溯源 ====================

{
    const p = parseSongMeta({ name: '晴天 (原唱 周杰伦)' })
    eq('原唱 → 歌名仍为本曲', p.name, '晴天')
    eq('原唱 → coverOf（曲名=本曲、人=原作者）', p.meta.coverOf, { name: '晴天', artists: [{ name: '周杰伦' }] })
    eq('原唱不产生 version', p.meta.version, undefined)
}

{
    const p = parseSongMeta({ name: '起风了', alia: ['原曲：《ヤキモチ》—高桥优'] })
    eq('原曲 → 拆出原曲名与原作者', p.meta.coverOf, { name: 'ヤキモチ', artists: [{ name: '高桥优' }] })
}

{
    const p = parseSongMeta({
        name: '无羁cover肖战（竹笛版)',
        mainTitle: '无羁cover肖战',
        additionalTitle: '（竹笛版)',
    })
    eq('mainTitle 里残留 cover：歌名切干净', p.name, '无羁')
    eq('mainTitle 里残留 cover：溯源', p.meta.coverOf, { name: '无羁', artists: [{ name: '肖战' }] })
    eq('mainTitle 里残留 cover：版本仍在', p.meta.version, { kind: 'unknown', label: '竹笛版' })
}

// ==================== 作品标注 ====================

{
    const p = parseSongMeta({
        name: '无羁（Cover. 肖战&王一博）',
        mainTitle: '无羁',
        additionalTitle: '（Cover. 肖战&王一博）',
    })
    // `Cover.` 里的点不能当歌手名的一部分，`&` 在署名里是分隔符
    eq('Cover. 多点号 + & 分隔', p.meta.coverOf, {
        name: '无羁',
        artists: [{ name: '肖战' }, { name: '王一博' }],
    })
}


{
    const p = parseSongMeta({ name: '无羁（《陈情令》主题曲)' })
    eq('作品：全角括号 + 书名号', p.meta.works, [
        { title: '陈情令', kind: 'other', usage: 'theme', sourceText: '《陈情令》主题曲' },
    ])
    eq('作品解析成功 → 不写 subtitle', p.meta.subtitle, undefined)
}

{
    const p = parseSongMeta({ name: '孤勇者', alia: ['动画剧集《英雄联盟：双城之战》中文主题曲'] })
    eq('alia 作品：类型词在书名号前', p.meta.works, [
        {
            title: '英雄联盟：双城之战',
            kind: 'anime',
            usage: 'theme',
            sourceText: '动画剧集《英雄联盟：双城之战》中文主题曲',
        },
    ])
}

{
    const p = parseSongMeta({ name: '慌啥子嘛 (赵本山DJ阿卓版/网剧《走马上任》推广曲)' })
    eq('同段既有作品又有版本：作品', p.meta.works, [
        { title: '走马上任', kind: 'web', usage: 'promo', sourceText: '网剧《走马上任》推广曲' },
    ])
    eq('同段既有作品又有版本：版本不丢', p.meta.version, { kind: 'dj', label: '赵本山DJ阿卓版' })
}

{
    const p = parseSongMeta({ name: '如愿', alia: ['电影《我和我的父辈》主题推广曲'] })
    eq('「主题推广曲」归 theme（theme 优先于 promo）', p.meta.works?.[0]?.usage, 'theme')
    eq('电影 → movie', p.meta.works?.[0]?.kind, 'movie')
}

// ==================== 作品标注要保住源站原文 ====================
// 结构化字段（kind/usage）归不了类的细节，只有原文能留住，UI 显示用的也是原文

{
    const p = parseSongMeta({ name: '最熟悉的陌生人', alia: ['中视剧场《红颜花》主题曲'] })
    eq('「中视剧场」不在类型词表 → kind=other', p.meta.works?.[0]?.kind, 'other')
    eq('但原文完整保留', p.meta.works?.[0]?.sourceText, '中视剧场《红颜花》主题曲')
}

{
    const p = parseSongMeta({ name: '我不难过', alia: ['电视剧《起飞》原生歌曲'] })
    eq('「原生歌曲」不在用途词表 → usage=other', p.meta.works?.[0]?.usage, 'other')
    eq('原文完整保留（否则 UI 只剩《起飞》）', p.meta.works?.[0]?.sourceText, '电视剧《起飞》原生歌曲')
}

{
    const p = parseSongMeta({ name: 'x', alia: ['TV动画《Angel Beats!》片头曲'] })
    eq('TV动画 → anime', p.meta.works?.[0]?.kind, 'anime')
    eq('片头曲 → opening', p.meta.works?.[0]?.usage, 'opening')
    eq('原文保留「TV动画」前缀', p.meta.works?.[0]?.sourceText, 'TV动画《Angel Beats!》片头曲')
}

{
    // 歌名括号里的作品标注同样要留原文（此时原文就是剥掉外层括号后的整段）
    const p = parseSongMeta({ name: '无羁（《陈情令》主题曲)' })
    eq('name 括号里的作品也带原文', p.meta.works?.[0]?.sourceText, '《陈情令》主题曲')
}

// ==================== alia 分类 ====================

{
    const p = parseSongMeta({ name: '晴天', alia: ['故事的小黄花'] })
    eq('alia 认不出 → 又名（不是 subtitle）', p.meta.alias, ['故事的小黄花'])
    eq('alia 认不出 → 不占 subtitle', p.meta.subtitle, undefined)
}

{
    const p = parseSongMeta({ name: '起风了', alia: ['BILIBILI 11周年演讲'] })
    // alia 里认不出的自由文本按「附加标题 / 出处」收进 alias —— SongMeta 没有「出处」字段，
    // 硬造一个比塞进 alias 更糟。详情页展示层面再区分也没意义，观众只当是补充说明。
    eq('alia 里的出处型自由文本 → alias', p.meta.alias, ['BILIBILI 11周年演讲'])
    eq('标题括号里没有自由文本 → 不写 subtitle', p.meta.subtitle, undefined)
}

{
    const p = parseSongMeta({ name: '无羁 (真的是副标题)' })
    eq('标题括号里认不出 → subtitle 兜底', p.meta.subtitle, '真的是副标题')
}

{
    const p = parseSongMeta({ name: '雨爱', alia: ['司凤版'] })
    eq('alia 里的版本词', p.meta.version, { kind: 'unknown', label: '司凤版' })
}

// ==================== 歌手 ====================

{
    const p = parseSongMeta({
        name: '无羁',
        ar: [
            { id: 0, name: '晴子misu' },
            { id: 11127, name: 'Beyond', tns: ['超越'] },
        ],
    })
    eq('singer 是 & 连接的字符串', p.singer, '晴子misu & Beyond')
    eq('id=0 必须省略', p.musicians[0].id, undefined)
    eq('tns 作为 alias', p.musicians[1].alias, ['超越'])
}

{
    const p = parseSongMeta({ name: 'Enemy', ar: [{ id: 94779, name: 'Imagine Dragons', tns: ['梦龙乐队、梦想之龙乐队、谜团乐队'] }] })
    eq('tns 单元素内的多个译名要再拆', p.musicians[0].alias, ['梦龙乐队', '梦想之龙乐队', '谜团乐队'])
}

{
    const p = parseSongMeta({ name: 'x', ar: [{ id: 1047337, name: '英雄联盟', alias: ['英雄联盟'], tns: ['League Of Legends'] }] })
    eq('与自身同名的 alias 要剔除', p.musicians[0].alias, ['League Of Legends'])
}

{
    const p = parseSongMeta({ name: 'Song (feat. 张三 & 李四)', ar: [{ id: 1, name: '王五' }] })
    eq('feat → featuring', p.meta.featuring, [{ name: '张三' }, { name: '李四' }])
    eq('feat 合作者追加进 singers', p.singer, '王五 & 张三 & 李四')
}

// ==================== 音质 / 时间 / 权限 ====================

{
    const p = parseSongMeta({
        name: 'x',
        l: { br: 128000, size: 100, sr: 44100 },
        m: { br: 192000, size: 200 },
        h: { br: 320000, size: 300 },
        sq: { br: 1500000, size: 900 },
    })
    eq('音质档映射（192k 的 m 无对应档，跳过）', p.qualityInfo.map((q) => q.type), ['Standard', 'HQ', 'SQ'])
    eq('音质带原始数值', p.qualityInfo[0], { type: 'Standard', br: 128000, bytes: 100, sr: 44100 })
}

{
    const p = parseSongMeta({ name: 'x', l: { br: 128000, size: 0 } })
    eq('bytes=0 的档整条省略', p.qualityInfo, [])
}

{
    const p = parseSongMeta({ name: 'x', publishTime: 1059580800000 })
    eq('publishTime → +08:00 日期', p.meta.releaseDate, '2003-07-31')
}

{
    const single = parseSongMeta({ name: 'x', cd: '01', no: 3 })
    eq('单碟省略 disc', single.meta.albumTrack, { track: 3 })
    const multi = parseSongMeta({ name: 'x', cd: '02', no: 5 })
    eq('多碟带 disc', multi.meta.albumTrack, { disc: 2, track: 5 })
}

{
    eq('fee=1 → paidOnly', parseSongMeta({ name: 'x', fee: 1 }).meta.access, { paidOnly: true })
    eq('fee=8 → 不算 paidOnly', parseSongMeta({ name: 'x', fee: 8 }).meta.access, undefined)
    eq('fee=0 → 免费', parseSongMeta({ name: 'x', fee: 0 }).meta.access, undefined)
}

truthy('explicit 永不产生（网易云无此字段）', parseSongMeta({ name: 'x', fee: 1 }).meta.explicit === undefined)
truthy('永不产生 version=original', parseSongMeta({ name: 'x' }).meta.version === undefined)

// ==================== 原唱 / 歌词片段 ====================

{
    // 1=原唱 2=翻唱 0=未标注（Live 版常见）
    eq('originCoverType=1 → 原唱', parseSongMeta({ name: 'x', originCoverType: 1 }).meta.originalArtist, true)
    eq('originCoverType=2 → 不写（翻唱不是 false）', parseSongMeta({ name: 'x', originCoverType: 2 }).meta.originalArtist, undefined)
    eq('originCoverType=0 → 不写（未标注）', parseSongMeta({ name: 'x', originCoverType: 0 }).meta.originalArtist, undefined)
    eq('缺 originCoverType → 不写', parseSongMeta({ name: 'x' }).meta.originalArtist, undefined)
}

{
    const withLyric = toSong({
        id: 3349951057,
        name: '卓玛',
        dt: 297917,
        ar: [{ id: 6092, name: '亚东' }],
        lyrics: ['<b>你有一个花的名字</b>', '美丽姑娘卓玛拉'],
        originCoverType: 1,
    })
    eq('toSong 原样带出歌词片段（含 <b>）', withLyric.lyricSnippet, ['<b>你有一个花的名字</b>', '美丽姑娘卓玛拉'])
    eq('toSong 同时映射原唱', withLyric.meta?.originalArtist, true)
    // pluginSongId 是宿主取链接/歌词的唯一入口，不能落到 id 上
    eq('toSong 主键落 pluginSongId', withLyric.pluginSongId, '3349951057')

    const plain = toSong({ id: 1, name: 'x', dt: 1000, ar: [{ id: 1, name: 'y' }], lyrics: null })
    eq('普通搜索（lyrics=null）不写该字段', plain.lyricSnippet, undefined)
}

console.log(`SUMMARY PASS=${pass} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)

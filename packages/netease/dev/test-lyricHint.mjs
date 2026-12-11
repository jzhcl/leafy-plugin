/**
 * 歌词补全/对齐的离线测试 —— 不连网。
 *
 * 运行：`node dev/test-lyricHint.mjs`
 */
import { matchLyricLine, shouldComplete } from '../lyricHint.ts'

let pass = 0
let fail = 0

const eq = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected)
    ok ? pass++ : fail++
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}`)
    if (!ok) console.log(`        实际 ${JSON.stringify(actual)}\n        期望 ${JSON.stringify(expected)}`)
}

const truthy = (label, cond) => {
    cond ? pass++ : fail++
    console.log(`[${cond ? 'PASS' : 'FAIL'}] ${label}`)
}

// 卓玛的真实歌词（截取前几行，保留时间戳与元信息行）
const LRC = `[00:00.00]作词 : 真知
[00:01.00]作曲 : 秋加措
[00:12.00]你有一个花的名字
[00:16.00]美丽姑娘卓玛拉
[00:20.00]你有一个花的笑容
[00:24.00]女：你有一个花的名字`

// ==================== 是否被裁 ====================

truthy(
    '完整命中 → 不需要补全',
    shouldComplete('你有一个花的名字', ['<b>你有一个花的名字</b>', '美丽姑娘卓玛拉']) === false,
)
truthy(
    '错字被裁（只剩「花的名字」）→ 需要补全',
    shouldComplete('你有一朵花的名字', ['<b>花的名字</b>', '美丽姑娘卓玛拉', '你有一个花的笑容']) === true,
)
truthy('没有摘要 → 不需要补全', shouldComplete('你有一个花的名字', undefined) === false)
truthy('空查询词 → 不需要补全', shouldComplete('  ', ['<b>花的名字</b>']) === false)

// ==================== 对齐高亮 ====================

eq(
    '错一个字：命中段高亮、差异字不高亮',
    matchLyricLine('你有一朵花的名字', LRC),
    '<b>你有一</b>个<b>花的名字</b>',
)
truthy('元信息行（作词/作曲）不参与匹配', !String(matchLyricLine('你有一朵花的名字', LRC)).includes('作词'))
truthy(
    '角色前缀（女：）被剥掉且不高亮',
    !String(matchLyricLine('你有一朵花的名字', LRC)).startsWith('<b>女'),
)
eq('完整查询词 → 整行高亮', matchLyricLine('你有一个花的名字', LRC), '<b>你有一个花的名字</b>')
eq('完全不相干 → 放弃（保留服务端摘要）', matchLyricLine('完全不一样的歌词', LRC), undefined)
eq('空歌词 → undefined', matchLyricLine('你有一个花的名字', ''), undefined)

console.log(`SUMMARY PASS=${pass} FAIL=${fail}`)
process.exit(fail > 0 ? 1 : 0)

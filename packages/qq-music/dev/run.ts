// @ts-nocheck — 验证脚本由 Node 直接运行，不纳入插件严格类型检查
const GUARD = setTimeout(() => {
    console.log('[TIMEOUT] 探针超过 90 秒未完成，强制退出')
    process.exit(3)
}, 90_000)
GUARD.unref?.()

import { twoStage } from './harness.ts'
import * as search from './test-search.ts'
import * as searchSuggest from './test-searchSuggest.ts'
import * as hotSearch from './test-hotSearch.ts'
import * as getSongLink from './test-getSongLink.ts'
import * as getSongLyric from './test-getSongLyric.ts'

const suites = [search, searchSuggest, hotSearch, getSongLink, getSongLyric]
const count = { PASS: 0, FAIL: 0, SKIP: 0 }

for (const suite of suites) {
    const { name, results } = await twoStage(suite.name, suite.run)
    for (const r of results) {
        count[r.status] += 1
        console.log(`[${r.status}] ${name}/${r.label} ${r.detail}`)
    }
}

console.log(`SUMMARY PASS=${count.PASS} FAIL=${count.FAIL} SKIP=${count.SKIP}`)
process.exit(count.FAIL > 0 ? 1 : 0)

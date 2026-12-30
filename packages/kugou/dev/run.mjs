import { twoStage } from './harness.mjs'
import * as search from './test-search.mjs'
import * as searchSuggest from './test-searchSuggest.mjs'
import * as hotSearch from './test-hotSearch.mjs'
import * as getSongLink from './test-getSongLink.mjs'
import * as getSongLyric from './test-getSongLyric.mjs'
import * as login from './test-login.mjs'
import * as playlist from './test-playlist.mjs'
import * as recommend from './test-recommend.mjs'
import * as comments from './test-comments.mjs'
import * as meta from './test-meta.mjs'

const suites = [search, searchSuggest, hotSearch, getSongLink, getSongLyric, login, playlist, recommend, comments, meta]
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

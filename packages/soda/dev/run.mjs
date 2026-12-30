import * as search from './test-search.mjs'
import * as searchSuggest from './test-searchSuggest.mjs'
import * as hotSearch from './test-hotSearch.mjs'
import * as getSongLink from './test-getSongLink.mjs'
import * as getSongLyric from './test-getSongLyric.mjs'
import * as meta from './test-meta.mjs'
import * as comments from './test-comments.mjs'
import * as recommend from './test-recommend.mjs'
import * as mfa from './test-mfa.mjs'
import * as login from './test-login.mjs'
import * as playlist from './test-playlist.mjs'

const suites = [search, searchSuggest, hotSearch, getSongLink, getSongLyric, meta, comments, recommend, mfa, login, playlist]
const count = { PASS: 0, FAIL: 0 }

for (const suite of suites) {
    try {
        const detail = await suite.run()
        count.PASS += 1
        console.log(`[PASS] ${suite.name} ${detail ?? ''}`)
    } catch (err) {
        count.FAIL += 1
        console.log(`[FAIL] ${suite.name} ${err?.message ?? err}`)
    }
}

console.log(`SUMMARY PASS=${count.PASS} FAIL=${count.FAIL}`)
process.exit(count.FAIL > 0 ? 1 : 0)

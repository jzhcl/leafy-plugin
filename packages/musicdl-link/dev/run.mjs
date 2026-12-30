/**
 * 探针脚本汇总：`node dev/run.mjs`
 * 纯函数单测（零网络）+ 两条真网取链（provider handler 同宿主签名）。
 */
import * as quality from './test-quality.mjs'
import * as chain from './test-chain.mjs'
import * as qqLink from './test-qq-link.mjs'
import * as neteaseLink from './test-netease-link.mjs'

const suites = [quality, chain, qqLink, neteaseLink]
const count = { PASS: 0, FAIL: 0 }

for (const suite of suites) {
    const t0 = Date.now()
    try {
        const detail = await suite.run()
        count.PASS += 1
        console.log(`[PASS] ${suite.name} (${Date.now() - t0}ms) ${detail ?? ''}`)
    } catch (err) {
        count.FAIL += 1
        console.log(`[FAIL] ${suite.name} ${err?.message ?? err}`)
    }
}

console.log(`SUMMARY PASS=${count.PASS} FAIL=${count.FAIL}`)
process.exit(count.FAIL > 0 ? 1 : 0)

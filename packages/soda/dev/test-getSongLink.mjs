import { load, assert } from './harness.mjs'

export const name = 'getSongLink'

async function head(url) {
    // 带 WebView 页面 Referer 请求：模拟宿主 <audio>（直连 CDN 会被 403，代理必须放行）
    const res = await fetch(url, {
        headers: { Referer: 'http://localhost:1420/', Range: 'bytes=0-1023' },
        signal: AbortSignal.timeout(15000),
    })
    const buf = Buffer.from(await res.arrayBuffer())
    return { status: res.status, range: res.headers.get('content-range') ?? '', type: res.headers.get('content-type') ?? '', magic: buf.slice(0, 8) }
}

export async function run() {
    const commands = await load()
    const getLink = commands.get('getSongLink')

    const free = { pluginSongId: '7079108477955622943' }
    const expectFree = [
        ['Standard', 'Standard'],
        ['HQ', 'HQ'],
        ['SQ', 'SQ'],
        ['Hi-Res', 'SQ'], // 汽水匿名没有 Hi-Res 流，退回 SQ 并如实上报
    ]
    const details = []
    for (const [requested, expected] of expectFree) {
        const link = await getLink({ song: free, quality: requested })
        assert(link.isTrial === false, `${requested}: 免费曲不应是试听`)
        assert(link.quality === expected, `${requested}: 期望交付 ${expected}，实际 ${link.quality}`)
        assert(typeof link.url === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/s\//.test(link.url), `${requested}: url 应为本地代理地址 ${link.url}`)
        const probe = await head(link.url)
        assert(probe.status === 206 || probe.status === 200, `${requested}: 音频不可访问 ${probe.status}`)
        if (expected === 'SQ') {
            assert(probe.magic.toString('latin1').startsWith('fLaC'), `${requested}: 期望 flac，实际 magic=${probe.magic.toString('hex')}`)
            assert(probe.type === 'audio/flac', `${requested}: flac 的 content-type 应为 audio/flac，实际 ${probe.type}`)
        } else {
            assert(probe.magic.slice(4, 8).toString('latin1') === 'ftyp', `${requested}: 期望 mp4，实际 magic=${probe.magic.toString('hex')}`)
        }
        details.push(`${requested}->${link.quality}${link.expiresIn ? `(exp ${link.expiresIn}s)` : ''}`)
    }

    const vip = { pluginSongId: '7079108541549643812' }
    const trial = await getLink({ song: vip, quality: 'Standard' })
    assert(trial.isTrial === true, 'VIP 曲匿名应返回试听')
    assert(trial.quality === 'Standard', `试听交付档位应为 Standard：${trial.quality}`)
    assert(trial.trial && trial.trial.startMs === 143808 && trial.trial.endMs === 173855, `试听区间不对：${JSON.stringify(trial.trial)}`)
    const trialHead = await head(trial.url)
    assert(trialHead.status === 206 || trialHead.status === 200, `试听音频不可访问 ${trialHead.status}`)
    details.push(`VIP trial=${trial.trial.startMs}~${trial.trial.endMs}`)

    for (const q of ['HQ', 'SQ', 'Hi-Res']) {
        const res = await getLink({ song: vip, quality: q })
        assert(res.isTrial === true && res.quality === 'Standard', `VIP ${q} 应回落试听 Standard，实际 isTrial=${res.isTrial} quality=${res.quality}`)
    }

    const port = trial.url.match(/:\d+\//)[0]
    const evil = `http://127.0.0.1${port}s/${Buffer.from('https://example.com/a.mp4').toString('base64url')}`
    const evilRes = await fetch(evil, { signal: AbortSignal.timeout(5000) })
    assert(evilRes.status === 403, `非白名单域应返回 403，实际 ${evilRes.status}`)

    for (const badArgs of [{}, { quality: 'Standard' }, { song: {}, quality: 'Standard' }]) {
        let threw = null
        try {
            await getLink(badArgs)
        } catch (err) {
            threw = err
        }
        assert(threw && threw.code === 'bad-request', `非法入参应抛 bad-request：${JSON.stringify(badArgs)} -> ${threw?.code}`)
    }

    let missing = null
    try {
        await getLink({ song: { pluginSongId: '1000000000000000001' }, quality: 'Standard' })
    } catch (err) {
        missing = err
    }
    assert(missing && typeof missing.code === 'string', `不存在的曲目应抛契约错误：${missing?.code}`)

    return details.join(' | ')
}

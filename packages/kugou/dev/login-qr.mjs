
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as api from '../src/api.ts'
import { useStorage } from '../src/utils/storage.ts'

const store = new Map()
useStorage({
    get: (k) => store.get(k),
    set: (k, v) => { store.set(k, v) },
    delete: (k) => { store.delete(k) },
    keys: () => [...store.keys()],
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await api.ensureDfid()
const keyRes = await api.loginQrKey()
const data = keyRes.body?.data ?? {}
const key = String(data.qrcode ?? '')
const img = String(data.qrcode_img ?? '')
if (!key || !img) {
    console.error('获取二维码失败：', JSON.stringify(keyRes.body).slice(0, 300))
    process.exit(1)
}
const file = join(tmpdir(), `kugou-login-qr-${Date.now()}.png`)
await writeFile(file, Buffer.from(img.replace(/^data:image\/png;base64,/, ''), 'base64'))
console.log(`二维码已写入：${file}`)
console.log('请用酷狗音乐 App 扫码并在手机上确认（120 秒内）…')

let lastStatus = -1
for (let i = 0; i < 60; i++) {
    await sleep(2000)
    let res
    try {
        res = await api.loginQrCheck(key)
    } catch (err) {
        const body = err?.body ?? {}
        if (Number(body?.data?.status) === 0) {
            console.log('二维码已过期，请重新运行')
            process.exit(1)
        }
        console.log('轮询异常：', err?.status, JSON.stringify(body).slice(0, 200))
        continue
    }
    const status = Number(res.body?.data?.status)
    if (status !== lastStatus) {
        lastStatus = status
        if (status === 1) console.log('等待扫码…')
        if (status === 2) console.log('已扫码，请在手机上确认…')
    }
    if (status === 0) {
        console.log('二维码已过期，请重新运行')
        process.exit(1)
    }
    if (status === 4) {
        const token = String(res.body?.data?.token ?? '')
        const userid = String(res.body?.data?.userid ?? '')
        if (!token || !userid) {
            console.log('登录成功但响应缺 token/userid：', JSON.stringify(res.body).slice(0, 300))
            process.exit(1)
        }
        console.log('登录成功！设置环境变量后跑 dev/run.mjs 验证 authed 段：')
        console.log(`KUGOU_CREDENTIAL='${JSON.stringify({ token, userid })}' node dev/run.mjs`)
        process.exit(0)
    }
}
console.log('等待超时，请重新运行')
process.exit(1)

/**
 * QQ 音乐用到的哈希 / 设备标识 / QRC 解密
 * ------------------------------------------------------------------
 * 与参考项目（qqmusic-api-enhanced/util/crypto.ts）逐行一致。
 * leafy 插件跑在普通 Node 进程里，直接用 node:crypto / node:zlib，
 * 不再依赖 LightPlayer 沙箱注入的全局对象。
 */

import { createHash } from 'node:crypto'
import * as zlib from 'node:zlib'
import { DECRYPT, tripleDesCrypt, tripleDesKeySetup } from './des'

const QRC_3DES_KEY = '!@#)(*$%123ZXC!@!@#)(NHL'

/** 经典 hash33（ptqrtoken / g_tk 用） */
export function hash33(str: string, seed = 0): number {
    let hash = seed
    for (let i = 0; i < str.length; i++) {
        hash += (hash << 5) + str.charCodeAt(i)
    }
    return 2147483647 & hash
}

/** 由 p_skey 计算 g_tk */
export function getGtk(pSkey: string): number {
    let hash = 5381
    for (let i = 0; i < pSkey.length; i++) {
        hash += (hash << 5) + pSkey.charCodeAt(i)
    }
    return hash & 0x7fffffff
}

/** 随机 32 位 guid（无账号时的设备标识） */
export function getGuid(): string {
    return 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
        .replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0
            const v = c === 'x' ? r : (r & 0x3) | 0x8
            return v.toString(16)
        })
        .toLowerCase()
}

/**
 * 由稳定种子派生 guid。
 *
 * QQ 音乐把登录态绑在设备标识上：同一份凭证每次换 guid 会被当成新设备，
 * 轻则风控、重则登录态提前失效。二维码登录会把 guid 写进 Cookie，优先用它。
 */
export function getStableGuid(seed: string): string {
    return createHash('sha256').update(seed).digest('hex').slice(0, 32)
}

/** 搜索会话 id（服务端只用于串联请求，不需要全局唯一） */
export function getSearchId(): string {
    const e = Math.floor(Math.random() * 1e18)
    const t = Math.floor(Date.now() / 1000)
    return `${e}${t}`
}

/**
 * QRC 逐字歌词解密：定制 Triple-DES（非标准 S-box）分块解密 + zlib inflate。
 *
 * @returns 明文歌词；解密失败返回 null（明文形态有两种：
 *          ① `<QrcInfos><Lyric_1 LyricContent="[start,dur]字(off,dur)…">` 的 XML；
 *          ② 纯文本歌词，无时间轴 —— 一些冷门歌只有这种）
 */
export function qrcDecrypt(encryptedQrc: string | Uint8Array): string | null {
    if (!encryptedQrc) return null
    let encryptedBytes: Buffer
    if (typeof encryptedQrc === 'string') {
        const cleanHex = encryptedQrc.trim().replace(/\s+/g, '')
        if (!cleanHex || cleanHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleanHex)) return null
        encryptedBytes = Buffer.from(cleanHex, 'hex')
    } else {
        encryptedBytes = Buffer.from(encryptedQrc)
    }
    if (encryptedBytes.length === 0) return null

    try {
        const schedule = tripleDesKeySetup(Buffer.from(QRC_3DES_KEY), DECRYPT)
        const chunks: Buffer[] = []
        for (let i = 0; i < encryptedBytes.length; i += 8) {
            const slice = encryptedBytes.subarray(i, i + 8)
            const block =
                slice.length === 8 ? slice : Buffer.concat([slice, Buffer.alloc(8 - slice.length)])
            chunks.push(Buffer.from(tripleDesCrypt(block, schedule)))
        }
        const merged = Buffer.concat(chunks)
        // 真实 QRC 偶有尾部不完整的 zlib 流，Z_SYNC_FLUSH 容忍（与 lx-music 一致）
        const decompressed = zlib.inflateSync(merged, {
            finishFlush: zlib.constants.Z_SYNC_FLUSH,
        })
        return decompressed.toString('utf8')
    } catch {
        return null
    }
}

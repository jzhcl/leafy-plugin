/**
 * zzc 签名（musics.fcg 用）
 * ------------------------------------------------------------------
 * 与参考项目 util/sign.ts 一致；leafy 下直接用 node:crypto。
 * 当前所有接口都走 musicu.fcg，签名默认关闭，保留它是为了需要时能单点打开。
 */

import { createHash } from 'node:crypto'

const PART_1_INDEXES = [23, 14, 6, 36, 16, 7, 19]
const PART_2_INDEXES = [16, 1, 32, 12, 19, 27, 8, 5]
const SCRAMBLE_VALUES = [
    89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179,
]

export function zzcSign(payload: string | Uint8Array): string {
    const payloadBuffer =
        typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload)
    const hashHex = createHash('sha1').update(payloadBuffer).digest('hex').toUpperCase()

    const part1 = PART_1_INDEXES.map((idx) => hashHex[idx]).join('')
    const part2 = PART_2_INDEXES.map((idx) => hashHex[idx]).join('')

    const part3 = Buffer.alloc(20)
    for (let i = 0; i < SCRAMBLE_VALUES.length; i++) {
        const hexByte = parseInt(hashHex.substring(i * 2, i * 2 + 2), 16)
        part3[i] = SCRAMBLE_VALUES[i] ^ hexByte
    }

    const b64Part = part3.toString('base64').replace(/[\\/+=]/g, '')
    return `zzc${part1}${b64Part}${part2}`.toLowerCase()
}

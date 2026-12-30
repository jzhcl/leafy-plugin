
import { createCipheriv, createDecipheriv, createHash, publicEncrypt, constants } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { PUBLIC_RSA_KEY } from './constants.ts'

export function md5(data: string | Buffer): string {
    return createHash('md5').update(data).digest('hex')
}

export function randomString(len = 16): string {
    const chars = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    let out = ''
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)]
    return out
}

export function getGuid(): string {
    const seg = (): string => ((65536 * (1 + Math.random())) | 0).toString(16).substring(1)
    return `${seg()}${seg()}-${seg()}-${seg()}-${seg()}-${seg()}${seg()}${seg()}`
}

/** GUID → MID：MD5 hex 当 16 进制大整数转十进制字符串（BigInt 免 big-integer 依赖） */
export function calculateMid(guid: string): string {
    return BigInt(`0x${md5(guid)}`).toString()
}

export function generateWebGLHash(): string {
    const hi = Math.floor(Math.random() * 0xffffffff)
    const lo = Math.floor(Math.random() * 0xffffffff)
    return (BigInt(hi) * 0x100000000n + BigInt(lo)).toString()
}

export function rsaEncryptPkcs1(payload: unknown): string {
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
    const encrypted = publicEncrypt(
        { key: PUBLIC_RSA_KEY, padding: constants.RSA_PKCS1_PADDING },
        Buffer.from(text, 'utf8'),
    )
    return encrypted.toString('hex')
}

/** AES-128-CBC（PKCS7）加密；key / iv 是 16 个 ASCII 字节（md5 hex 的前后 16 位） */
function aesCbcEncrypt(plain: string, key16: string, iv16: string): Buffer {
    const cipher = createCipheriv('aes-128-cbc', Buffer.from(key16, 'utf8'), Buffer.from(iv16, 'utf8'))
    return Buffer.concat([cipher.update(Buffer.from(plain, 'utf8')), cipher.final()])
}

function aesCbcDecrypt(data: Buffer, key16: string, iv16: string): string {
    const decipher = createDecipheriv('aes-128-cbc', Buffer.from(key16, 'utf8'), Buffer.from(iv16, 'utf8'))
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}

/** 6 位随机会话 key → MD5 → key / iv 各 16 位 hex（register_dev 与云歌单协议共用） */
export function aesKeyPair(): { key: string; key16: string; iv16: string } {
    const key = randomString(6).toLowerCase()
    const digest = md5(key)
    return { key, key16: digest.substring(0, 16), iv16: digest.substring(16, 32) }
}

export function aesEncryptWithKey(plain: string, key: string): string {
    const digest = md5(key)
    return aesCbcEncrypt(plain, digest.substring(0, 16), digest.substring(16, 32)).toString('base64')
}

/** 解密 base64 密文并尝试 JSON.parse（失败返回原串） */
export function aesDecryptBase64(cipherBase64: string, key: string): unknown {
    const digest = md5(key)
    const text = aesCbcDecrypt(Buffer.from(cipherBase64, 'base64'), digest.substring(0, 16), digest.substring(16, 32))
    try {
        return JSON.parse(text)
    } catch {
        return text
    }
}

export function decodeKrc(base64: string): string {
    const enKey = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105]
    let bytes: Buffer
    try {
        bytes = Buffer.from(base64, 'base64')
    } catch {
        return ''
    }
    if (bytes.length <= 4) return ''
    const body = Buffer.from(bytes.subarray(4))
    for (let i = 0; i < body.length; i++) body[i] ^= enKey[i % enKey.length]
    try {
        return inflateSync(body).toString('utf8')
    } catch {
        return ''
    }
}

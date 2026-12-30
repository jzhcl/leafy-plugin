
import type { KugouCookie } from './request.ts'
import { getDevice } from './device.ts'
import { readSync, removeSync, writeSync } from './storage.ts'

const CREDENTIAL_KEY = 'kugou_credential'

export interface KugouCredential {
    token: string
    userid: string
}

export function getCredential(): KugouCredential | null {
    const saved = readSync<KugouCredential>(CREDENTIAL_KEY)
    if (!saved || typeof saved !== 'object') return null
    const token = typeof saved.token === 'string' ? saved.token : ''
    const userid = saved.userid !== undefined && saved.userid !== null ? String(saved.userid) : ''
    if (!token || !userid) return null
    return { token, userid }
}

export function saveCredential(credential: KugouCredential): void {
    writeSync(CREDENTIAL_KEY, { token: String(credential.token), userid: String(credential.userid) })
}

export function clearLogin(): void {
    removeSync(CREDENTIAL_KEY)
}

export function isLogin(): boolean {
    return getCredential() !== null
}

/** 当前用户 id（未登录空串） */
export function getUserId(): string {
    return getCredential()?.userid ?? ''
}

export function getCookieObject(overrides?: KugouCookie): KugouCookie {
    const device = getDevice()
    const credential = getCredential()
    return {
        dfid: device.dfid || '-',
        KUGOU_API_GUID: device.guid,
        KUGOU_API_MID: device.mid,
        KUGOU_API_DEV: device.dev,
        KUGOU_API_MAC: device.mac,
        KUGOU_API_WEBGL: device.webgl,
        ...(credential ? { token: credential.token, userid: credential.userid } : {}),
        ...(overrides ?? {}),
    }
}

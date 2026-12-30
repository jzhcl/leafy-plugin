
import { md5 } from './crypto.ts'
import { ANDROID_SIGN_SALT, APPID, CLIENTVER, SIGN_KEY_SALT, SIGN_PARAMS_KEY_SALT, WEB_SIGN_SALT } from './constants.ts'

type Params = Record<string, any>

export function signatureWebParams(params: Params, data = ''): string {
    const text = Object.keys(params)
        .map((key) => `${key}=${params[key]}`)
        .sort()
        .join('')
    return md5(`${WEB_SIGN_SALT}${text}${data || ''}${WEB_SIGN_SALT}`)
}

/** Android 版签名（网关默认；对象值先 JSON.stringify，名称排序只按 key） */
export function signatureAndroidParams(params: Params, data = ''): string {
    const text = Object.keys(params)
        .sort()
        .map((key) => `${key}=${typeof params[key] === 'object' ? JSON.stringify(params[key]) : params[key]}`)
        .join('')
    return md5(`${ANDROID_SIGN_SALT}${text}${data || ''}${ANDROID_SIGN_SALT}`)
}

export function signKey(hash: string, mid: string, userid: string | number | undefined, appid: string | number = APPID): string {
    return md5(`${hash}${SIGN_KEY_SALT}${appid}${mid}${userid || 0}`)
}

/** 推荐歌单接口的 `key` 参数（signParamsKey 标准版）：MD5(appid + 盐 + clientver + data) */
export function signParamsKey(data: string | number, appid: string | number = APPID, clientver: string | number = CLIENTVER): string {
    return md5(`${appid}${SIGN_PARAMS_KEY_SALT}${clientver}${data}`)
}


import { calculateMid, generateWebGLHash, getGuid, randomString } from './crypto.ts'
import { readSync, writeSync } from './storage.ts'

const DEVICE_KEY = 'kugou_device'
const DEFAULT_MAC = '02:00:00:00:00:00'

export interface KugouDevice {
    guid: string
    mid: string
    dev: string
    mac: string
    webgl: string
    /** register_dev 签发的设备指纹；空串 = 还没注册 */
    dfid: string
}

function freshDevice(): KugouDevice {
    const guid = getGuid()
    return {
        guid,
        mid: calculateMid(guid),
        dev: randomString(10).toUpperCase(),
        mac: DEFAULT_MAC,
        webgl: generateWebGLHash(),
        dfid: '',
    }
}

export function getDevice(): KugouDevice {
    const saved = readSync<KugouDevice>(DEVICE_KEY)
    if (saved && typeof saved === 'object' && typeof saved.guid === 'string' && saved.guid && typeof saved.mid === 'string' && saved.mid) {
        return {
            guid: saved.guid,
            mid: saved.mid,
            dev: typeof saved.dev === 'string' && saved.dev ? saved.dev : randomString(10).toUpperCase(),
            mac: typeof saved.mac === 'string' && saved.mac ? saved.mac : DEFAULT_MAC,
            webgl: typeof saved.webgl === 'string' && saved.webgl ? saved.webgl : generateWebGLHash(),
            dfid: typeof saved.dfid === 'string' ? saved.dfid : '',
        }
    }
    const created = freshDevice()
    writeSync(DEVICE_KEY, created)
    return created
}

export function setDfid(dfid: string): void {
    const device = getDevice()
    device.dfid = dfid
    writeSync(DEVICE_KEY, device)
}

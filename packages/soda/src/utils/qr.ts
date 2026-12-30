import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

interface QrCodeLike {
    addData(data: string): void
    make(): void
    createDataURL(cellSize?: number, margin?: number): string
}

type QrCodeFactory = (typeNumber: number, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H') => QrCodeLike

let factory: QrCodeFactory | null = null
try {
    const mod = require('qrcode-generator')
    factory = (mod?.default ?? mod) as QrCodeFactory
} catch {
    factory = null
}

/** 文本 → 二维码图片 data URL（image/gif）；依赖缺失或生成失败返回空串 */
export function toQrDataUrl(text: string): string {
    if (!text || !factory) return ''
    try {
        const qr = factory(0, 'M')
        qr.addData(text)
        qr.make()
        return qr.createDataURL(4, 4)
    } catch {
        return ''
    }
}

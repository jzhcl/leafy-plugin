
export const QUALITY_ORDER: readonly Quality[] = ['Standard', 'HQ', 'SQ', 'Hi-Res']

export function isQuality(value: unknown): value is Quality {
    return typeof value === 'string' && (QUALITY_ORDER as readonly string[]).includes(value)
}

export function rank(q: Quality): number {
    return QUALITY_ORDER.indexOf(q)
}

export function normalizeRequested(value: unknown): Quality {
    return isQuality(value) ? value : 'Standard'
}

export function ladder(requested: Quality): Quality[] {
    return QUALITY_ORDER.slice(0, rank(requested) + 1).reverse()
}

export const NETEASE_LEVEL: Record<Quality, string> = {
    Standard: 'standard',
    HQ: 'exhigh',
    SQ: 'lossless',
    'Hi-Res': 'jymaster',
}

export function qualityOfNeteaseLevel(level: unknown): Quality | undefined {
    switch (level) {
        case 'standard': return 'Standard'
        case 'exhigh': return 'HQ'
        case 'lossless': return 'SQ'
        case 'hires':
        case 'jymaster':
        case 'jyeffect':
        case 'sky':
        case 'dolby': return 'Hi-Res'
        default: return undefined
    }
}

export interface AudioFacts {
    format: 'mp3' | 'm4a' | 'flac' | 'ogg' | 'wav' | 'unknown'
    kbps: number
}

export function inferQuality(facts: AudioFacts, apiQuality?: Quality): Quality {
    if (facts.format === 'flac' || facts.format === 'wav') {
        return apiQuality && rank(apiQuality) > rank('SQ') ? apiQuality : 'SQ'
    }
    if (facts.format === 'mp3' || facts.format === 'm4a' || facts.format === 'ogg') {
        return facts.kbps >= 160 ? 'HQ' : 'Standard'
    }
    return 'Standard'
}

export const QQ_TRIAL_MS = 60_000

export function isQQTrialUrl(url: string): boolean {
    try {
        return /^\/RS02[^/]*\.(?:mp3|m4a)$/i.test(new URL(url).pathname)
    } catch {
        return false
    }
}

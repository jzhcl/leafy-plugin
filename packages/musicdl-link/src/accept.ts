
import { inferQuality, isQQTrialUrl, QQ_TRIAL_MS } from './quality.ts'
import { normalizeMediaUrl, probeAudio } from './probe.ts'
import type { ResolvedLink, ResolveContext, Resolver } from './types.ts'

const PROBE_TIMEOUT_MS = 2500

export interface CandidateOptions {
    source: string
    apiQuality?: Quality
}

export async function acceptCandidate(
    rawUrl: unknown,
    ctx: ResolveContext,
    opts: CandidateOptions,
): Promise<ResolvedLink | null> {
    const url = normalizeMediaUrl(rawUrl)
    if (!url) return null
    const left = Math.max(1, ctx.deadline - Date.now())
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.min(PROBE_TIMEOUT_MS, left))])
    const probe = await probeAudio(url, ctx.durationSec, signal)
    if (!probe.ok) return null
    const base = { url, source: opts.source, order: 0 }
    if (isQQTrialUrl(url)) {
        return { ...base, isTrial: true, quality: 'Standard', trial: { startMs: 0, endMs: QQ_TRIAL_MS } }
    }
    return { ...base, isTrial: false, quality: inferQuality(probe, opts.apiQuality) }
}

export function defineResolver(
    id: string,
    run: (ctx: ResolveContext) => Promise<ResolvedLink | null>,
    maxQuality?: Quality,
): Resolver {
    return {
        id,
        ...(maxQuality ? { maxQuality } : {}),
        async resolve(ctx) {
            try {
                return await run(ctx)
            } catch {
                return null
            }
        },
    }
}

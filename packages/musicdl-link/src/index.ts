
import { resolveWithChain } from './chain.ts'
import { normalizeRequested } from './quality.ts'
import { NETEASE_RESOLVERS } from './resolvers/netease.ts'
import { QQ_RESOLVERS } from './resolvers/qq.ts'
import type { Resolver } from './types.ts'

/** 单轮取链总预算（毫秒）：超时按已有最优结果返回，没有则 throw 交回源插件 */
const TOTAL_BUDGET_MS = 6000

interface LinkArgs {
    song?: { pluginSongId?: string | number; duration?: number }
    quality?: string
}

function makeProvider(ctx: PluginContext, source: 'qq' | 'netease') {
    const resolvers: readonly Resolver[] = source === 'qq' ? QQ_RESOLVERS : NETEASE_RESOLVERS
    return async (args: LinkArgs = {}): Promise<leafy.Plugin.SongLink> => {
        const { BadRequest, UnavailableError } = ctx.sdk.errors
        const mid = String(args.song?.pluginSongId ?? '').trim()
        if (!mid) throw new BadRequest('缺少歌曲标识')
        const requested = normalizeRequested(args.quality)
        const durationSec = Number(args.song?.duration) > 0 ? Number(args.song?.duration) : 0

        const link = await resolveWithChain(resolvers, {
            mid,
            durationSec,
            requested,
            deadline: Date.now() + TOTAL_BUDGET_MS,
        })
        if (!link) throw new UnavailableError('musicdl 未找到可用的播放链接')
        ctx.logger.debug(
            `[musicdl:${source}] ${mid} 请求 ${requested} → ${link.source} 交付 ${link.quality}${link.isTrial ? '（试听）' : ''}`,
        )
        return {
            isTrial: link.isTrial,
            ...(link.trial ? { trial: link.trial } : {}),
            quality: link.quality,
            url: link.url,
        }
    }
}

export async function setup(ctx: PluginContext): Promise<{ dispose(): void }> {
    ctx.registerProvider('qq-music', 'getSongLink', makeProvider(ctx, 'qq'))
    ctx.registerProvider('netease-cloud-music', 'getSongLink', makeProvider(ctx, 'netease'))
    ctx.logger.info(
        `musicdl 链接增强已初始化（QQ ${QQ_RESOLVERS.length} 个解析器 / 网易云 ${NETEASE_RESOLVERS.length} 个解析器）`,
    )
    return {
        dispose() {
            // 无常驻定时器 / 连接：在途请求都挂在单次调用的 AbortSignal 上，随调用结束释放
        },
    }
}

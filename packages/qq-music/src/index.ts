/**
 * leafy QQ 音乐插件入口
 *
 * 与旧 LightPlayer 插件的差异：
 *  - setup(ctx) 取代 activate()，命令通过 ctx.registerCommand 注册（必须在 plugin.json 声明）；
 *  - 旧命令是位置参数，leafy 统一传一个 args 对象，这里做一层薄适配；
 *  - 旧插件的 lp.ui / lp.song / lp.playlist 视图与歌单导入代码保留在 src/legacy/，
 *    宿主尚无 iframe 通信桥，一期不注册、不加载。
 */
import { search, searchSuggest, hotSearch, getSongLink, getSongLyric } from './client/contract-commands'
import { flushStorage, initStorage, type StorageLike } from './utils/storage'

interface CommandArgs {
    keyword?: string
    page?: number
    pageSize?: number
    meta?: Record<string, unknown>
    quality?: string
}

interface Ctx {
    sdk: { storage: StorageLike }
    logger: { warn(...args: unknown[]): void }
    registerCommand(name: string, handler: (args?: CommandArgs) => unknown): void
}

export async function setup(ctx: Ctx): Promise<{ dispose(): Promise<void> }> {
    await initStorage(ctx.sdk.storage)

    ctx.registerCommand('search', (args = {}) =>
        search(String(args.keyword ?? ''), { page: args.page, pageSize: args.pageSize }),
    )
    ctx.registerCommand('searchSuggest', (args = {}) => searchSuggest(String(args.keyword ?? '')))
    ctx.registerCommand('hotSearch', () => hotSearch())

    ctx.registerCommand('getSongLink', async (args = {}) => {
        try {
            return await getSongLink(args.meta as unknown as LP.Plugin.Song, {
                quality: args.quality as Quality | undefined,
            })
        } catch (err) {
            // 未登录 / 无版权是预期状态：记日志并交回 null，不让整条 RPC 失败
            ctx.logger.warn('getSongLink:', String(err instanceof Error ? err.message : err))
            return null
        }
    })

    ctx.registerCommand('getSongLyric', (args = {}) =>
        getSongLyric(args.meta as unknown as LP.Plugin.Song),
    )

    return {
        async dispose() {
            await flushStorage()
        },
    }
}

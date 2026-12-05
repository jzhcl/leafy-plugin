/**
 * LightPlayer 插件 SDK 类型声明
 *
 * 此文件定义了插件沙箱中可用的全部类型。开发时请勿修改。
 *
 * 沙箱可用全局对象（CommonJS 主入口中无需 import 直接使用）：
 *   - lp（本文件声明）
 *   - console（log / info / warn / error 同时写插件日志与宿主控制台；debug 仅写日志）
 *   - setTimeout / setInterval / clearTimeout / clearInterval / Promise / JSON
 *   - URL / URLSearchParams / Buffer / crypto / zlib
 *   - Uint8Array / Int8Array / Int16Array / Int32Array / Uint16Array / Uint32Array
 *   - Float32Array / Float64Array / ArrayBuffer / SharedArrayBuffer / DataView
 *   - TextEncoder / TextDecoder / performance / fetch
 *   - module / exports / globalThis
 *
 * 沙箱禁止：require / fs / process / process.env
 */

import type { AxiosInstance } from 'axios'

// 必须 export 一个空值使文件成为 module
export {}

// ============================================================================
// 全局类型
// ============================================================================

declare global {
    var crypto: typeof import('node:crypto')
    var zlib: typeof import('node:zlib')
    /** 宿主统一的结果包装：成功取 value，失败读 error（宿主侧不 throw） */
    type Result<T> =
        | { success: true; value: T }
        | { success: false; error: string }
    /** 音质等级标识（由低到高） */
    type Quality =
        | 'Standard' // 标准
        | 'HQ' // 高品
        | 'SQ' // 无损
        | 'Hi-Res' // 高解析
        | 'Master' // 母带级

    /**
     * lp.ui.showView() 运行时选项（仅 modal 生效）。
     */
    interface PluginShowViewOptions {
        /** 是否允许按 ESC / 点遮罩关闭视图。缺省回退到 manifest，再缺省 true。 */
        escClose?: boolean
        /** 初始载荷：视图挂载后由宿主随 lp:init 下发（需可结构化克隆） */
        data?: unknown
    }

    /** lp.ui.showView() 的结果 */
    type ShowViewResult =
        | { status: 'opened'; reused?: true }
        | {
              status: 'rejected'
              reason: 'occupied' | 'unknown-view'
              occupant?: { pluginId: string; viewId: string }
          }

    /** lp.ui.closeView() 的结果 */
    type CloseViewResult =
        | { status: 'closed' }
        | { status: 'rejected'; reason: 'not-open' | 'not-closable' }

    /** 跨边界的统一事件结构 */
    interface ViewEvent<P = unknown> {
        action: string
        payload: P
        pluginId: string
        viewId: string
        timestamp: number
    }

    // -----------------------------------------------------------------------
    // LP.Plugin.* —— 插件与宿主交互的数据结构
    // -----------------------------------------------------------------------

    namespace LP {
        namespace Plugin {
            /**
             * 歌曲元数据。插件通过 lp.song.create(data) 提交入库。
             * id 为插件内唯一标识（pluginSongId），与 pluginId 共同用于去重。
             * pluginId 由宿主在入库时自动注入，插件无需设置。
             */
            interface Song {
                id: string
                name: string
                album: {
                    id?: string
                    name: string
                    [property: string]: unknown
                }
                singer: {
                    id?: string
                    name: string
                    [property: string]: unknown
                }[]
                /** 歌曲时长，单位秒 */
                duration: number
                /** 歌曲图片 URL */
                pic?: string
                /** 歌曲可用的音质信息 */
                supportQualities: {
                    type: Quality
                    size?: string | number
                    [property: string]: unknown
                }[]
                /** 来源插件标识 */
                pluginId: string
                [property: string]: unknown
            }

            /**
             * 歌词数据。插件通过 lp.lyric.update(songId, data) 写入。
             */
            interface SongLyric {
                /** lrc 格式歌词 */
                lyric: string
                /** 翻译歌词 */
                tlyric?: string
                /** 卡拉 OK 逐字歌词 */
                klyric?: {
                    start: number
                    duration: number
                    words: {
                        start: number
                        duration: number
                        word: string
                    }[]
                }[]
                /** 罗马音歌词：lrc 文本 或 与 klyric 对应格式 */
                rlyric?:
                    | string
                    | {
                          start: number
                          duration: number
                          words: {
                              start: number
                              duration: number
                              word: string
                          }[]
                      }[]
                [property: string]: unknown
            }

            /**
             * 歌单元数据。插件通过 lp.playlist.create(data) 创建。
             * pluginId 由宿主自动注入。
             */
            interface Playlist {
                name: string
                description?: string
                pic?: string
                /** 来源插件标识 */
                pluginId: string
                [property: string]: unknown
            }

            /**
             * 宿主歌单（lp.playlist.getAll() 的返回项），内置「我喜欢」
             * `pic` 收敛成可直接渲染的 URL。
             */
            interface PlaylistInfo {
                /** 歌单 ID，可直接用于 addSong / removeSong；内置「我喜欢」固定为 `liked` */
                id: string
                /** 来源插件标识；内置「我喜欢」为 `local` */
                pluginId: string
                /** 歌单名称 */
                name: string
                /** 歌单描述 */
                description?: string
                /** 封面 URL，可直接用作 <img src>；无封面时缺省 */
                pic?: string
                /** 其他元数据（宿主或插件自定义） */
                meta?: Record<string, unknown>
                /** 创建时间，YYYY-MM-DD HH:mm:ss；内置「我喜欢」由宿主写死，无此字段 */
                createdAt?: string
                /** 最后更新时间，YYYY-MM-DD HH:mm:ss；内置「我喜欢」由宿主写死，无此字段 */
                updatedAt?: string
            }
        }
    }

    // -----------------------------------------------------------------------
    // lp 命名空间
    // -----------------------------------------------------------------------

    /**
     * LightPlayer 插件 SDK。
     * 由宿主在沙箱中以 CommonJS 全局方式注入。
     */
    const lp: {
        /** 持久化存储（同步，按插件隔离；值经 JSON 序列化） */
        storage: {
            get(key: string): unknown
            set(key: string, value: unknown): void
            delete(key: string): void
            keys(): string[]
        }

        /** 命令注册与命令提供者 */
        commands: {
            /**
             * 注册命令处理器。
             * command 必须已在 plugin.json 的 contributions.commands 中声明，
             * 否则宿主静默忽略（__ 前缀为宿主内部保留，插件不要使用）。
             */
            register(command: string, handler: (...args: unknown[]) => unknown): void

            /**
             * 注册命令提供者（为其他插件的某个命令提供增强或替代实现）。
             * 目标命令执行时按 priority 降序尝试所有 provider，
             * 返回值即视为已处理，拦截原命令 handler。
             */
            registerProvider(
                targetPluginId: string,
                command: string,
                options: {
                    priority?: number
                    handler: (...args: unknown[]) => unknown
                }
            ): void
        }

        /** UI 交互 */
        ui: {
            /** 消息通知 */
            message: {
                info(text: string): void
                success(text: string): void
                warning(text: string): void
                error(text: string): void
            }
            /**
             * 打开视图（有回执）。viewId 必须已在 plugin.json 的 contributions.views 中声明。
             * 被别的视图占用时返回 rejected / occupied（不排队）。
             */
            showView(viewId: string, options?: PluginShowViewOptions): Promise<ShowViewResult>
            /** 关闭视图（有回执）。settings 视图不可关，返回 rejected / not-closable。 */
            closeView(viewId: string): Promise<CloseViewResult>
            /** 本插件的某个视图此刻是否被插件层占用 */
            isViewOpen(viewId: string): boolean
            /** 向视图单向推送（未挂载则丢弃，宿主会打 warn） */
            send(viewId: string, action: string, payload?: unknown): void
            /** 向视图发起请求并等回执（未挂载立即失败；超时 15s） */
            request(viewId: string, action: string, payload?: unknown): Promise<Result<unknown>>
            /** 处理视图发起的请求：返回值即响应，throw 即失败响应 */
            handle(action: string, handler: (event: ViewEvent) => unknown): void
            /** 接收视图的单向事件；`@` 开头为宿主系统事件（@opened / @closed） */
            on(action: string, handler: (event: ViewEvent) => void): void
        }

        /** 工具方法 */
        utils: {
            /**
             * 用系统默认浏览器打开外部链接。
             * 仅放行 http/https，其它协议（javascript:、data:、file: 等）返回失败。
             */
            openExternal(url: string): Promise<Result<boolean>>
        }

        /** 独立 axios 实例（HTTP 请求） */
        axiosInstance: AxiosInstance

        /** 歌曲数据写操作（异步，经渲染进程执行后落 DB） */
        song: {
            /**
             * 创建歌曲。返回入库后的全局 id；失败返回 undefined。
             * 宿主会自动注入 pluginId 字段。
             */
            create(data: LP.Plugin.Song): Promise<string | undefined>
            /** 更新指定歌曲的部分字段 */
            update(id: string, data: Partial<LP.Plugin.Song>): Promise<unknown>
            /** 从数据库删除 */
            delete(id: string): Promise<unknown>
        }

        /** 歌词数据写操作 */
        lyric: {
            /** 更新指定歌曲的歌词（按 songId 唯一） */
            update(songId: string, data: LP.Plugin.SongLyric): Promise<unknown>
        }

        /** 歌单数据读写操作 */
        playlist: {
            /** 列出宿主全部歌单：内置「我喜欢」 */
            getAll(): Promise<LP.Plugin.PlaylistInfo[]>
            /**
             * 创建歌单。返回歌单 id；失败返回 undefined。
             * 受保护歌单 id（如 'liked'）不能删除。
             */
            create(data: LP.Plugin.Playlist): Promise<string | undefined>
            delete(id: string): Promise<boolean>
            /** 往 `liked` 加歌 = 标记喜欢 */
            addSong(playlistId: string, songId: string): Promise<unknown>
            /** 从 `liked` 移除 = 取消喜欢 */
            removeSong(playlistId: string, songId: string): Promise<unknown>
        }
    }
}
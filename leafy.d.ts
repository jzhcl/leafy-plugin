/**
 * leafy 官方插件库共享契约声明（ctx / sdk / Result / leafy 业务类型）。
 *
 * 本仓库既是插件模板也是 leafy 官方插件库：所有官方插件共用根目录这一份，
 * 包内不再各自复制。第三方插件若单独分发，需自行复制本文件到其包内。
 *
 * 宿主在 setup 时注入一份 ctx，插件通过它注册命令、读写私有数据、
 * 弹提示、与自定义视图通信，以及调用业务能力。
 * 跨进程调用统一返回 Result<T>，本地同步操作不包装。
 *
 * 本文件仅签名与约束，不写实现；与宿主契约不一致时以宿主为准。
 * 插件 `.ts` 由 Node 原生剥类型执行，本文件不参与运行。
 */

declare namespace leafy {
    /** 宿主歌曲对象（getSongs 返回） */
    interface Song {
        id: string
        pluginId: string
        pluginSongId: string
        name: string
        album: string
        singer: string
        namePinyin: string
        albumPinyin: string
        singerPinyin: string
        pic?: string
        duration: number
        isLiked: boolean
        supportQualities: { type: Quality; size: string }[]
        downloadQualities: { type: Quality; size: string; path: string }[]
        meta: SongMeta
        createdAt: string
        updatedAt: string
    }

    /** 宿主歌单对象（getAllPlaylists 返回） */
    interface Playlist {
        id: string
        pluginId: string
        pluginPlaylistId?: string
        name: string
        description?: string
        pic?: string
        meta?: Record<string, unknown>
        createdAt: string
        updatedAt: string
    }

    /** 宿主歌词对象（updateSongLyric 的 patch 来源） */
    interface SongLyric {
        songId: string
        lyric: string
        tlyric?: string
        klyric?: KrcLine[]
        rlyric?: string | KrcLine[]
        createdAt: string
        updatedAt: string
    }

    interface SongMeta {
        alias?: string[]
        version?: { kind: VersionKind; label?: string }
        works?: WorkRef[]
        subtitle?: string
        featuring?: ArtistRef[]
        singers?: ArtistRef[]
        albumId?: string
        albumTrack?: { disc?: number; track: number }
        releaseDate?: string
        qualityInfo?: QualityInfo[]
        access?: { paidOnly?: boolean; trial?: { startMs: number; endMs: number } }
        loudness?: { gain: number; lra?: number; peak?: number }
        bpm?: number
        coverOf?: { pluginSongId?: string; name: string; artists: ArtistRef[] }
        versionsOf?: string[]
        genre?: string
        language?: string
        intro?: string
        explicit?: boolean
        originalArtist?: boolean
        plugin?: { [pluginId: string]: Record<string, unknown> }
    }

    namespace Plugin {
        /** 搜索项：歌曲 + 本次搜索的补充信息（lyricSnippet 只在搜索页内存里活一轮，不落库） */
        interface SearchItem extends Song {
            /** 歌词命中片段（可含 <b> 高亮标记），插件原样返回 */
            lyricSnippet?: string[]
        }

        /** search 的返回数据 */
        interface SearchResult {
            items: SearchItem[]
            total?: number
            isEnd?: boolean
        }

        /** getSongLyric 成功时返回的歌词；无歌词返回 { lyric: '' }，失败 throw */
        interface SongLyric {
            lyric: string
            tlyric?: string
            klyric?: KrcLine[]
            rlyric?: string | KrcLine[]
            [property: string]: unknown
        }

        /** 评论附图（源站支持图片评论且本条带图时才有） */
        interface SongCommentImage {
            /** 图片地址（http(s)） */
            url: string
            /**
             * 表情 / 贴图（如 QQ 音乐的 EmoPic）：本条是表情图而不是普通配图。
             * 宿主按贴图小尺寸原样展示（不裁剪、不提供点击放大）；省略 = 普通配图。
             */
            sticker?: boolean
        }

        /** 被回复对象：评论在源站的主键 + 昵称 */
        interface SongCommentReplyTo {
            /** 被回复评论在源站的主键（楼主的顶层评论 id，或同楼里另一条回复的 id） */
            id: string
            /** 被回复者昵称 */
            nickname: string
        }

        /** 一条歌曲评论（只读）：顶层评论与回复共用同一形状，靠 replyTo 区分 */
        interface SongComment {
            /** 评论在源站的主键 */
            id: string
            /** 评论正文（纯文本；源站表情 / 富文本由插件转成文本） */
            content: string
            /** 评论者展示信息 */
            user: {
                /** 昵称 */
                nickname: string
                /** 头像地址（http(s)）；无则省略 */
                avatar?: string
            }
            /** 发表时间（毫秒时间戳） */
            createdAt: number
            /** 点赞数；源站不提供时省略 */
            likedCount?: number
            /**
             * 本条是回复时给出：被回复的评论 id 与昵称；省略 = 顶层评论。
             * getSongComments 的 items / hot / recentHot 只放顶层评论（不带 replyTo），
             * 回复只在 getSongCommentReplies 的结果里返回。
             */
            replyTo?: SongCommentReplyTo
            /** 回复数：仅顶层评论有，无回复或源站不提供时省略 */
            replyCount?: number
            /** 附图（见 SongCommentImage）；无图或源站不支持时省略 */
            images?: SongCommentImage[]
        }

        /**
         * 评论列表统一的分页返回，四条列表命令共用：
         *  - `getSongComments`：全部评论（顶层评论，按时间倒序，最新在前）；
         *  - `getSongHotComments`：精彩评论（顶层评论，按源站热度 / 精选排序）；
         *  - `getSongRecentHotComments`：近期热评（顶层评论，个别平台如 QQ 音乐特有）；
         *  - `getSongCommentReplies`：某条顶层评论下的回复（按源站顺序，通常时间正序）。
         *
         * 入参固定为 `{ song, page, pageSize }`（回复另带 `commentId`），`page` 从 1 开始；
         * 除回复列表外，`items` 只放顶层评论（不带 replyTo），回复不混入顶层列表。
         * 平台没有某个分类时，只要不声明对应命令即可；宿主按声明决定是否出现该页签。
         */
        interface SongCommentPage {
            /** 当前页条目；顶层评论列表里不含回复 */
            items: SongComment[]
            /** 是否已到最后一页；当前页没有数据时必须为 true */
            isEnd: boolean
            /** 该列表的条目总数（如全部评论总数）；拿不到时省略 */
            total?: number
        }

        /** getSongLink 成功时返回的链接数据 */
        interface SongLink {
            /** 是否为试听片段；true 时 trial 给出可听区间 */
            isTrial: boolean
            trial?: { startMs: number; endMs: number }
            /** 实际交付音质（可能低于请求档位） */
            quality: Quality
            /** 链接有效期（秒）；缺省时不缓存 */
            expiresIn?: number
            url: string
        }

        /** 创建歌曲时提交的数据；pluginId 可自填（排除 local），不填由宿主补 */
        interface Song {
            pluginSongId: string
            name: string
            album: string
            singer: string
            duration: number
            pic?: string
            meta?: SongMeta
            namePinyin?: string
            albumPinyin?: string
            singerPinyin?: string
            pluginId?: string
        }

        /** 创建歌单时提交的数据；pluginId 不填由宿主补 */
        interface Playlist {
            name: string
            description?: string
            pic?: string
            pluginId?: string
            pluginPlaylistId?: string
            meta?: { [property: string]: unknown }
        }

        /**
         * 内容区命令统一的分页返回。
         *
         * 入参固定为 `{ page, pageSize }`：`page` 从 1 开始，`pageSize` 由宿主传入
         */
        interface PagedResult<T> {
            /** 当前页条目，最多 pageSize 条；顺序即展示顺序，没有数据时为空数组 */
            items: T[]
            /**
             * 是否已到最后一页。
             * 当前页没有数据时必须为 true。
             */
            isEnd: boolean
        }

        /** 推荐歌曲条目 */
        interface RecommendSongItem extends Song {
            /**
             * 扩展元数据：源站能提供的字段尽量填齐（如 singers / albumId / albumTrack /
             * releaseDate / qualityInfo / access / plugin），源没有的子字段省略。
             */
            meta: SongMeta
            /** 推荐理由文案（如「超44%人收藏」「根据你的流行推荐」）；没有就省略 */
            reason?: string
            /** 条目标签 / 角标文案（如「独家首发」），可多个；没有就省略 */
            tags?: string[]
        }

        /** 推荐歌单摘要 */
        interface RecommendPlaylistSummary {
            /** 源站歌单主键，字符串形式 */
            pluginPlaylistId: string
            /** 歌单名称 */
            name: string
            /** 封面图片地址；无封面时省略 */
            pic?: string
            /** 歌单简介（纯文本）；拿不到时省略 */
            description?: string
            /** 创建者昵称；拿不到时省略 */
            creator?: string
            /** 创建者头像地址；拿不到时省略 */
            creatorAvatar?: string
            /** 曲目数量；未知时省略 */
            trackCount?: number
            /** 播放量（数字，平台口径）；未知或只有「4w+」这类展示文案时省略 */
            playCount?: number
            /** 标签名列表；无标签时省略 */
            tags?: string[]
            /** 插件私有数据 */
            meta?: { [property: string]: unknown }
        }

        /** 推荐歌单详情 */
        interface RecommendPlaylistDetail extends RecommendPlaylistSummary {
            /** 完整曲目列表 */
            songs: Song[]
        }

        /** 榜单前几名歌曲的预览（用于榜单卡片的封面拼贴） */
        interface TopListSongPreview {
            /** 源站歌曲主键 */
            pluginSongId: string
            /** 歌曲名称 */
            name: string
            /** 歌手名（多歌手按源站顺序用「 & 」连接）；平台不提供时省略 */
            singer?: string
            /** 歌曲封面（通常为专辑封面）地址；无则省略 */
            pic?: string
        }

        /** 排行榜摘要 */
        interface TopListSummary {
            /** 源站榜单主键 */
            pluginTopListId: string
            /** 榜单名称 */
            name: string
            /** 封面图片地址；无封面时省略 */
            pic?: string
            /** 榜单简介；无则省略 */
            description?: string
            /** 更新频率的可读文案（如「刚刚更新」「每天更新」）；平台没有就省略 */
            updateFrequency?: string
            /** 榜单分组名（如「巅峰榜」「特色榜」）；平台没有就省略 */
            group?: string
            /** 榜单曲目数量；未知时省略 */
            trackCount?: number
            /**
             * 榜单前几名歌曲的预览（通常 3 首，按排名顺序）。
             * 用于榜单卡片用歌曲封面拼贴展示；平台不提供时省略，此时卡片退回用 pic。
             */
            topSongs?: TopListSongPreview[]
            /** 插件私有数据 */
            meta?: { [property: string]: unknown }
        }

        /** 榜单详情 */
        interface TopListDetail extends TopListSummary {
            /** 完整曲目列表 */
            songs: Song[]
        }
    }
}

/** 跨进程调用的返回结构 */
type Result<T> =
    | { success: true; value: T }
    | { success: false; error: string }

type Quality = 'Standard' | 'HQ' | 'SQ' | 'Hi-Res'
type VersionKind =
    | 'original' | 'live' | 'remix' | 'dj' | 'instrumental' | 'acoustic'
    | 'cover' | 'medley' | 'edit' | 'clean' | 'unknown'
type WorkKind = 'movie' | 'tv' | 'web' | 'anime' | 'game' | 'show' | 'other'
type WorkUsage = 'theme' | 'opening' | 'ending' | 'insert' | 'promo' | 'other'

interface WorkRef {
    title: string
    kind: WorkKind
    usage: WorkUsage
    sourceText?: string
}

interface ArtistRef {
    id?: string
    name: string
    alias?: string[]
}

interface QualityInfo {
    type: Quality
    br?: number
    bytes: number
    sr?: number
}

interface KrcLine {
    start: number
    duration: number
    words: { start: number; duration?: number; end?: number; word: string }[]
}

/** 插件私有数据读写：经渲染进程 AES-GCM 加密落盘 */
interface PluginStorage {
    get<T>(key: string): T | undefined
    set(key: string, value: any): void
    delete(key: string): void
    keys(): string[]
}

/** 插件进程日志：写入插件进程日志，附带插件前缀，不转发宿主 */
interface PluginLogger {
    info(...args: any[]): void
    warn(...args: any[]): void
    debug(...args: any[]): void
    error(...args: any[]): void
}

/** 宿主消息组件：弹出一条提示 */
interface PluginMessage {
    info(...args: any[]): void
    warn(...args: any[]): void
    success(...args: any[]): void
    error(...args: any[]): void
}

/** 插件自定义视图：仅 modal 容器，由用户打开 */
interface PluginView {
    /** 实时查询：当前插件视图是否打开 */
    isVisible(): Promise<boolean>
    /** 视图打开时的回调；注册时若已打开不补发 */
    onOpen(handler: () => void): void
    /** 视图关闭时的回调 */
    onClose(handler: () => void): void
    /** 向当前插件视图发请求并等待回执 */
    request<T>(action: string, payload?: any): Promise<Result<T>>
    /** 向当前插件视图单向推送（不等回执），用于状态变化 / 进度更新 */
    send(action: string, payload?: any): void
    /** 处理插件视图发来的请求；返回值即响应 */
    handle(action: string, handler: (event: any) => any): void
}

/** 预置契约错误构造器：实例 throw 后由宿主读取 code 与 message；message 直接作为用户提示文案 */
type ContractErrorConstructor<C extends string> = new (message?: string) => Error & { readonly code: C }

/** 预置契约错误类：throw new sdk.errors.RequireVIPError('该歌曲仅会员可播放') */
interface PluginErrors {
    /** 入参不合法（code: 'bad-request'） */
    readonly BadRequest: ContractErrorConstructor<'bad-request'>
    /** 需要登录（code: 'login-required'） */
    readonly RequireLoginError: ContractErrorConstructor<'login-required'>
    /** 需要会员权限（code: 'vip-required'） */
    readonly RequireVIPError: ContractErrorConstructor<'vip-required'>
    /** 上游网络/接口失败，可重试（code: 'network'） */
    readonly NetworkError: ContractErrorConstructor<'network'>
    /** 资源不可用：无此歌 / 下架 / 无版权 / 无歌词等（code: 'unavailable'） */
    readonly UnavailableError: ContractErrorConstructor<'unavailable'>
}

/** 业务能力：跨进程调用，统一返回 Result<T> */
interface PluginSDK {
    /** 预置契约错误类 */
    errors: PluginErrors
    /** pluginId 可自填（排除 local）；填了宿主就不再覆盖 */
    createSong(song: leafy.Plugin.Song): Promise<Result<string>>
    createPlaylist(playlist: leafy.Plugin.Playlist): Promise<Result<string>>
    addSongsToPlaylist(playlistId: string, songIds: string[]): Promise<Result<boolean>>
    getAllPlaylists(): Promise<Result<leafy.Playlist[]>>
    /** 返回歌单内全部歌曲，顺序与歌单一致；歌单不存在时失败 */
    getPlaylistSongs(playlistId: string): Promise<Result<leafy.Song[]>>
    /** 查询插件歌曲是否已入库：返回与入参等长的数组，按位给出 songs 表中的歌曲 id；未入库为 undefined */
    getSongIds(pluginId: string, pluginSongIds: string[]): Promise<Result<(string | undefined)[]>>
    getSongs(songIds: string[]): Promise<Result<leafy.Song[]>>
    updateSong(songId: string, patch: Partial<leafy.Plugin.Song>): Promise<Result<boolean>>
    /** patch 不含宿主派生字段（id / isLiked / downloadQualities 等） */
    updateSongLyric(songId: string, patch: Partial<leafy.SongLyric>): Promise<Result<boolean>>
}

/** 宿主在 setup 时注入的插件上下文 */
interface PluginContext {
    /** 插件所在目录路径（只读资源） */
    dirPath: string
    /** 插件私有数据目录路径，storage 落盘于此 */
    dataDirPath: string
    /** Node.js 运行时版本 */
    runtimeVersion: string

    /** 用户已安装的插件 ID 列表 */
    getInstalledPlugins(): string[]

    /** 注册命令；命令名须与插件清单声明一致 */
    registerCommand(command: string, handler: (...args: any[]) => any): void
    /**
     * 注册提供者；目标与命令须与插件清单声明一致。
     * 多个提供者共存时的优先级由用户在宿主侧调整，此处不接受 priority。
     */
    registerProvider(targetPluginId: string, command: string, handler: (...args: any[]) => any): void

    storage: PluginStorage
    logger: PluginLogger
    message: PluginMessage
    view: PluginView
    sdk: PluginSDK
}

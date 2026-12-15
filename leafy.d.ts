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
    }
}

/** 跨进程调用的返回结构 */
type Result<T> =
    | { success: true; value: T }
    | { success: false; error: string }

type Quality = 'Standard' | 'HQ' | 'SQ' | 'Hi-Res' | 'Master'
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

/** 插件私有数据读写：JSON 文件，落在插件私有数据目录 */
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

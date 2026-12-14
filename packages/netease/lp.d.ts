/**
 * 插件侧类型声明 —— 仅签名与约束，不写实现。
 *
 * **权威源是宿主的 `plugin-host/types/index.d.ts` 与 `src/shared/types/db/song.d.ts`**。
 * 这里复刻一份，是为了插件能脱离宿主源码路径独立开发；因此宿主契约变更时必须同步本文，
 * 否则类型提示指向的形状会与真实契约不一致。
 *
 * 注意：本文件**不参与运行**。插件 `.ts` 由 Node 原生剥类型执行，没有 typecheck 步骤，
 * 所以契约是否真的对齐，只能靠 `dev/contract.mjs` 这种拿宿主真实 payload 的断言来兜。
 */

// ==================== 宿主注入的 ctx / sdk ====================

declare interface PluginLogger {
    info(...args: unknown[]): void
    warn(...args: unknown[]): void
    debug(...args: unknown[]): void
    error(...args: unknown[]): void
}

/** 插件私有数据读写（同步，JSON 文件落在 ctx.dataDirPath） */
declare interface PluginStorage {
    get<T>(key: string): T | undefined
    set(key: string, value: any): void
    delete(key: string): void
    keys(): string[]
}

declare interface PluginMessage {
    info(...args: unknown[]): void
    warn(...args: unknown[]): void
    success(...args: unknown[]): void
    error(...args: unknown[]): void
}

declare interface PluginView {
    isVisible(): Promise<boolean>
    request<T>(action: string, payload?: any): Promise<Result<T>>
    send(action: string, payload?: any): void
    handle(action: string, handler: (event: any) => any): void
    onOpen(handler: () => void): void
    onClose(handler: () => void): void
}

declare interface PluginSdk {
    createSong(song: leafy.Plugin.Song): Promise<Result<string>>
    createPlaylist(playlist: leafy.Plugin.Playlist): Promise<Result<string>>
    addSongsToPlaylist(playlistId: string, songIds: string[]): Promise<Result<boolean>>
    getAllPlaylists(): Promise<Result<leafy.Playlist[]>>
    getSongs(songIds: string[]): Promise<Result<leafy.Song[]>>
    updateSong(songId: string, patch: Partial<leafy.Plugin.Song>): Promise<Result<boolean>>
    updateSongLyric(songId: string, patch: Partial<leafy.SongLyric>): Promise<Result<boolean>>
}

declare interface PluginContext {
    /** 插件所在目录路径（只读资源） */
    dirPath: string
    /** 插件私有数据目录路径，storage 落盘于此 */
    dataDirPath: string
    /** Node.js 运行时版本 */
    runtimeVersion: string
    /** 用户已安装的插件 ID 列表（实时同步读） */
    getInstalledPlugins(): string[]
    /** 注册命令：命令名必须在 plugin.json 声明 */
    registerCommand(command: string, handler: (args: any) => unknown): void
    /** 注册 provider：目标与命令必须在 plugin.json 声明；优先级由用户在宿主侧调整 */
    registerProvider(targetPluginId: string, command: string, handler: (args: any) => unknown): void
    storage: PluginStorage
    logger: PluginLogger
    message: PluginMessage
    view: PluginView
    sdk: PluginSdk
}

/** 跨进程调用的返回结构 */
type Result<T> =
    | { success: true; value: T }
    | { success: false; error: string }

// ==================== 基础类型 ====================

/** 音质档位（与宿主 shared/types/quality.d.ts 一致） */
type Quality = 'Standard' | 'HQ' | 'SQ' | 'Hi-Res' | 'Master'

/** 演绎版本；`original` 只在源站显式标注 Original Mix 时出现，无标注则整个 version 省略 */
type VersionKind =
    | 'original'
    | 'live'
    | 'remix'
    | 'dj'
    | 'instrumental'
    | 'acoustic'
    | 'cover'
    | 'medley'
    | 'edit'
    | 'clean'
    | 'unknown'

/** 作品类型：这首歌被用在哪里 */
type WorkKind = 'movie' | 'tv' | 'web' | 'anime' | 'game' | 'show' | 'other'

/** 作品用途 */
type WorkUsage = 'theme' | 'opening' | 'ending' | 'insert' | 'promo' | 'other'

/** 作品引用 */
interface WorkRef {
    /** 作品名，不含书名号 */
    title: string
    kind: WorkKind
    usage: WorkUsage
    /**
     * 源站原文（`中视剧场《红颜花》主题曲`）。
     * 优先于用 `kind`/`usage` 重建的文案：原文能保住「中视剧场」「TV动画」「原生歌曲」
     * 这些归不了类的细节，重建会丢。
     */
    sourceText?: string
}

/** 歌手引用 */
interface ArtistRef {
    /** 源站主键；`id = 0`（无歌手库条目）时必须省略，不能存 "0" */
    id?: string
    name: string
    /** 别名 + 译名（合并去重） */
    alias?: string[]
}

/** 单个音质档的数值事实 */
interface QualityInfo {
    type: Quality
    /** 码率 bps；源站不提供时省略，不要用常量顶替 */
    br?: number
    /** 文件字节数，恒 > 0；0 表示该档无文件，整条省略 */
    bytes: number
    /** 采样率 Hz */
    sr?: number
}

/** 卡拉 OK 逐字歌词行（与宿主 shared/types/runtime.d.ts 一致） */
interface KrcLine {
    start: number
    duration: number
    words: { start: number; duration?: number; end?: number; word: string }[]
}

// ==================== 宿主消费的契约 ====================

declare namespace leafy {
    /**
     * 扩展元数据：来源事实 + 插件私有数据。
     * 字段全部可选 —— 拿不到就不写，不要用空串 / 0 / "其他" 占位。
     */
    interface SongMeta {
        /** 又名 / 俗称；不放进作品名与版本词 */
        alias?: string[]
        /** 演绎版本；省略即原版 */
        version?: { kind: VersionKind; label?: string }
        /** 所属作品，可多部；解析成功则不要再写 subtitle */
        works?: WorkRef[]
        /** 副标题原文兜底，仅当 works 与 version 都解析失败时填 */
        subtitle?: string
        /** 合作艺人；不在 singers 中的要同时追加进 singers */
        featuring?: ArtistRef[]
        /** 完整歌手列表（`Song.singer` 是连接后的字符串） */
        singers?: ArtistRef[]
        /** 专辑 ID（源站主键）；没有时省略，不要存 "0" */
        albumId?: string
        /** 专辑内位置；单碟省略 disc */
        albumTrack?: { disc?: number; track: number }
        /** 发行日期 "YYYY-MM-DD" */
        releaseDate?: string
        /** 各档音质的数值事实；宿主据此派生 `supportQualities` */
        qualityInfo?: QualityInfo[]
        /** 权限 */
        access?: { paidOnly?: boolean; trial?: { startMs: number; endMs: number } }
        /** 响度：gain dBFS / lra LU / peak 线性峰值 */
        loudness?: { gain: number; lra?: number; peak?: number }
        /** BPM；0 表示未知 → 省略 */
        bpm?: number
        /** 翻唱溯源：翻自哪首 */
        coverOf?: { pluginSongId?: string; name: string; artists: ArtistRef[] }
        /** 同曲其它版本（本插件内 pluginSongId 列表） */
        versionsOf?: string[]
        genre?: string
        language?: string
        intro?: string
        /** 脏标；省略 ≠ clean，clean 版是另一条曲目 */
        explicit?: boolean
        /**
         * 是否「原唱」版本。只在明确为原唱时写 true；
         * 翻唱 / 未标注一律省略 —— 省略 ≠ 翻唱，只是没证据。
         */
        originalArtist?: boolean
        /** 插件私有数据，键必须是自己的 pluginId */
        plugin?: { [pluginId: string]: Record<string, unknown> }
    }

    namespace Plugin {
        /**
         * 插件返回 / 宿主传给插件的歌曲数据。
         *
         * 与库内 `Song` 同构，但不含宿主生成或宿主派生的字段：
         * `id`（宿主生成）、`supportQualities`（由 `meta.qualityInfo` 派生）、拼音（宿主可补）。
         * **源站主键必须写 `pluginSongId`**，不是 `id`。
         */
        interface Song {
            pluginSongId: string
            name: string
            /** 纯专辑名（字符串），结构信息进 `meta.albumId` */
            album: string
            /** 纯歌手名，多歌手按源站顺序用 ` & ` 连接 */
            singer: string
            /** 秒，四舍五入 */
            duration: number
            pic?: string
            /** 缺省时宿主按 `{}` 落库 */
            meta?: SongMeta
            /** 插件可自带拼音；缺省或空串时宿主用 pinyin-pro 生成 */
            namePinyin?: string
            albumPinyin?: string
            singerPinyin?: string
            /** 来源插件 ID，由宿主在聚合处注入；插件通常不填 */
            pluginId?: string
        }

        /**
         * 搜索结果项：一首歌 + 本次搜索的补充信息。
         *
         * 与 `Song` 分开是因为两者语义不同：`Song` 是「添加这首歌」的必要数据、会落库；
         * `SearchItem` 是「这次搜索返回的这一项」，只在搜索页内存里活一轮。
         * 后续的热度（排序依据）、命中位置等也归这里，不要往 `Song` 上加。
         */
        interface SearchItem extends Song {
            /**
             * 歌词命中片段，可含 `<b>` 高亮标记。
             * 原样返回，由渲染层切成安全片段上屏；插件不要自己剥标签。
             */
            lyricSnippet?: string[]
        }

        /** search 的结果；插件也允许直接返回 `SearchItem[]`。`items` 与宿主响应的字段名保持一致 */
        interface SearchResult {
            items: SearchItem[]
            total?: number
            isEnd?: boolean
        }

        /** 插件返回的歌词；无歌词时用 `{ success: false }` */
        interface SongLyric {
            lyric: string
            tlyric?: string
            klyric?: KrcLine[]
            rlyric?: string | KrcLine[]
            [property: string]: unknown
        }

        /** 创建歌单时提交的数据；pluginId 排除 local */
        interface Playlist {
            name: string
            description?: string
            pic?: string
            pluginId: string
            [property: string]: unknown
        }

        /** getSongLink 的结果：直链、无结果、或 音质→链接 映射 */
        type SongLink = string | null | { [quality: string]: string }
    }
}

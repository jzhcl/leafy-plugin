/**
 * leafy 插件与渲染端之间的数据契约（只保留迁移代码实际引用的部分）。
 * 旧 LightPlayer 的 lp.* SDK 全局声明已移到 src/legacy/lp.d.ts，不参与编译。
 */

type Quality = 'Standard' | 'HQ' | 'SQ' | 'Hi-Res' | 'Master'

declare namespace LP {
    namespace Plugin {
        interface Song {
            id: string
            name: string
            album: { id?: string; name: string; [property: string]: unknown }
            singer: { id?: string; name: string; [property: string]: unknown }[]
            duration: number
            pic?: string
            supportQualities: { type: Quality; size?: string | number; [property: string]: unknown }[]
            pluginId: string
            [property: string]: unknown
        }

        interface SongLyric {
            lyric: string
            tlyric?: string
            rlyric?: string | { start: number; duration: number; words: { start: number; duration: number; word: string }[] }[]
            klyric?: { start: number; duration: number; words: { start: number; duration: number; word: string }[] }[]
            [property: string]: unknown
        }
    }
}

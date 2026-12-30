import {
    QUALITY_ORDER,
    NETEASE_LEVEL,
    inferQuality,
    isQQTrialUrl,
    isQuality,
    ladder,
    normalizeRequested,
    qualityOfNeteaseLevel,
    rank,
} from '../src/quality.ts'
import { normalizeMediaUrl, sniffAudioFormat, totalBytesOf } from '../src/probe.ts'
import { assert } from './harness.mjs'

export const name = 'quality+probe(unit)'

const bytes = (...nums) => new Uint8Array(nums)
const ascii = (s) => new TextEncoder().encode(s)

export async function run() {
    assert(QUALITY_ORDER.join(',') === 'Standard,HQ,SQ,Hi-Res', '档位顺序被改动')
    assert(rank('Standard') === 0 && rank('Hi-Res') === 3, 'rank 映射不对')
    assert(normalizeRequested('SQ') === 'SQ' && normalizeRequested('HQ') === 'HQ', '合法档位应原样返回')
    assert(normalizeRequested(undefined) === 'Standard', '缺省档位应为 Standard')
    assert(normalizeRequested('Ultra') === 'Standard', '未知档位应回落 Standard')
    assert(isQuality('Hi-Res') && !isQuality('Hi-Res '), 'isQuality 判定不对')
    assert(ladder('SQ').join(',') === 'SQ,HQ,Standard', `SQ 梯子不对：${ladder('SQ')}`)
    assert(ladder('Hi-Res').length === 4 && ladder('Hi-Res')[0] === 'Hi-Res', 'Hi-Res 梯子不对')
    assert(ladder('Standard').join(',') === 'Standard', 'Standard 梯子不对')

    assert(NETEASE_LEVEL.Standard === 'standard' && NETEASE_LEVEL.HQ === 'exhigh', 'NETEASE_LEVEL 低档不对')
    assert(NETEASE_LEVEL.SQ === 'lossless' && NETEASE_LEVEL['Hi-Res'] === 'jymaster', 'NETEASE_LEVEL 高档不对')
    const levelCases = [
        ['standard', 'Standard'], ['exhigh', 'HQ'], ['lossless', 'SQ'],
        ['hires', 'Hi-Res'], ['jymaster', 'Hi-Res'],
        ['jyeffect', 'Hi-Res'], ['sky', 'Hi-Res'], ['dolby', 'Hi-Res'],
        ['unknown', undefined], [null, undefined],
    ]
    for (const [level, want] of levelCases) {
        assert(qualityOfNeteaseLevel(level) === want, `qualityOfNeteaseLevel(${level}) 应得 ${want}，实际 ${qualityOfNeteaseLevel(level)}`)
    }

    assert(inferQuality({ format: 'flac', kbps: 800 }) === 'SQ', 'flac 无声明应报 SQ')
    assert(inferQuality({ format: 'flac', kbps: 2700 }, 'Hi-Res') === 'Hi-Res', 'flac + 声明 Hi-Res 应采信 Hi-Res')
    assert(inferQuality({ format: 'flac', kbps: 1400 }, 'Hi-Res') === 'Hi-Res', 'flac + 声明 Hi-Res（高码率）应采信 Hi-Res')
    assert(inferQuality({ format: 'flac', kbps: 900 }, 'HQ') === 'SQ', 'flac + 声明低于 SQ 时应报 SQ（不降级）')
    assert(inferQuality({ format: 'wav', kbps: 1411 }) === 'SQ', 'wav 应报 SQ')

    assert(inferQuality({ format: 'mp3', kbps: 320 }, 'SQ') === 'HQ', '320k mp3 即使声明 SQ 也只能报 HQ')
    assert(inferQuality({ format: 'mp3', kbps: 320 }, 'Hi-Res') === 'HQ', 'mp3 不能报 Hi-Res')
    assert(inferQuality({ format: 'mp3', kbps: 128 }) === 'Standard', '128k mp3 应报 Standard')
    assert(inferQuality({ format: 'm4a', kbps: 194 }, 'SQ') === 'HQ', 'C600（≈194k AAC）应报 HQ')
    assert(inferQuality({ format: 'm4a', kbps: 98 }, 'HQ') === 'Standard', 'C400（≈98k AAC）应报 Standard')
    assert(inferQuality({ format: 'ogg', kbps: 192 }) === 'HQ', '192k ogg 应报 HQ')
    assert(inferQuality({ format: 'mp3', kbps: 0 }) === 'Standard', '码率未知（无时长）时报 Standard，宁低不高')
    assert(inferQuality({ format: 'unknown', kbps: 999 }, 'Hi-Res') === 'Standard', '未知容器一律 Standard')

    assert(isQQTrialUrl('https://aqqmusic.tc.qq.com/RS020039MnYb0qxYhV.mp3?guid=x') === true, 'RS02 试听 URL 未识别')
    assert(isQQTrialUrl('https://isure6.stream.qqmusic.qq.com/C600003Qui1q2u1Zho.m4a?vkey=x') === false, '正常 C600 不应判试听')
    assert(isQQTrialUrl('https://isure6.stream.qqmusic.qq.com/M800003Qui1q2u1Zho.mp3') === false, '正常 M800 不应判试听')
    assert(isQQTrialUrl('https://x.test/RS02abc.flac') === false, 'RS02 只认 mp3/m4a')
    assert(isQQTrialUrl('not a url') === false, '非法 URL 不应抛错')

    assert(normalizeMediaUrl('http://m701.music.126.net/a.mp3?x=1') === 'https://m701.music.126.net/a.mp3?x=1', 'http 未升级 https')
    assert(normalizeMediaUrl(' https://isure6.stream.qqmusic.qq.com/a.mp3 ') === 'https://isure6.stream.qqmusic.qq.com/a.mp3', '空白未 trim')
    assert(normalizeMediaUrl('') === null && normalizeMediaUrl(null) === null && normalizeMediaUrl('ftp://x/a.mp3') === null, '非法 URL 应为 null')
    assert(normalizeMediaUrl({ url: 'https://x' }) === null, '非字符串应为 null')

    assert(sniffAudioFormat(ascii('ID3\x04\x00')) === 'mp3', 'ID3 头应判 mp3')
    assert(sniffAudioFormat(bytes(0xff, 0xfb, 0x90, 0x00)) === 'mp3', 'mp3 帧同步头应判 mp3')
    assert(sniffAudioFormat(ascii('fLaC\x00\x00\x00')) === 'flac', 'fLaC 头应判 flac')
    assert(sniffAudioFormat(bytes(0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70)) === 'm4a', 'offset 4 的 ftyp 应判 m4a')
    assert(sniffAudioFormat(ascii('OggS')) === 'ogg', 'OggS 应判 ogg')
    assert(sniffAudioFormat(ascii('RIFF')) === 'wav', 'RIFF 应判 wav')
    assert(sniffAudioFormat(ascii('<!DOCTYPE html>')) === 'unknown', 'HTML 应判 unknown')
    assert(sniffAudioFormat(ascii('{"code":403}')) === 'unknown', 'JSON 应判 unknown')
    assert(sniffAudioFormat(new Uint8Array(0)) === 'unknown', '空缓冲应判 unknown')
    assert(sniffAudioFormat(bytes(0xff, 0x00)) === 'unknown', '非帧同步 0xff 不应判 mp3')

    assert(totalBytesOf(206, 'bytes 0-2047/3833983', '2048') === 3833983, 'Content-Range 总长解析不对')
    assert(totalBytesOf(200, null, '2500653') === 2500653, '200 全量响应应取 Content-Length')
    assert(totalBytesOf(206, null, '2048') === 0, '206 无 Content-Range 时不应把分片长度当总长')
    assert(totalBytesOf(200, null, null) === 0, '无长度信息应为 0')

    return 'assert 50+：档位/level/定档/试听判定/URL 归一/文件头/体积解析'
}


import { APPID, CLIENTVER, PRIV_URL_KEY_SALT, SRCAPPID } from './utils/constants.ts'
import { aesDecryptBase64, aesEncryptWithKey, aesKeyPair, md5, rsaEncryptPkcs1 } from './utils/crypto.ts'
import { getCookieObject, getCredential } from './utils/credential.ts'
import { getDevice, setDfid } from './utils/device.ts'
import { createRequest, type RequestResult } from './utils/request.ts'
import { signParamsKey } from './utils/sign.ts'

const SONG_COMMENT_CODE = 'fc4be23b4e972707f36b8a828a93ba8a'

const GATEWAY = 'https://gateway.kugou.com'
const LOGIN_BASE = 'https://login-user.kugou.com'
const REGISTER_BASE = 'https://userservice.kugou.com'
const COMMENT_BASE = 'http://m.comment.service.kugou.com'
const LYRIC_BASE = 'https://lyrics.kugou.com'



function registerDevicePayload(guid: string): Record<string, unknown> {
    return {
        availableRamSize: 4983533568,
        availableRomSize: 48114719,
        availableSDSize: 48114717,
        basebandVer: '',
        batteryLevel: 100,
        batteryStatus: 3,
        brand: 'Redmi',
        buildSerial: 'unknown',
        device: 'marble',
        imei: guid,
        imsi: '',
        manufacturer: 'Xiaomi',
        uuid: guid,
        accelerometer: false,
        accelerometerValue: '',
        gravity: false,
        gravityValue: '',
        gyroscope: false,
        gyroscopeValue: '',
        light: false,
        lightValue: '',
        magnetic: false,
        magneticValue: '',
        orientation: false,
        orientationValue: '',
        pressure: false,
        pressureValue: '',
        step_counter: false,
        step_counterValue: '',
        temperature: false,
        temperatureValue: '',
    }
}

let dfidPending: Promise<void> | null = null

export async function ensureDfid(): Promise<void> {
    const device = getDevice()
    if (device.dfid) return
    if (!dfidPending) {
        dfidPending = registerDfid().finally(() => {
            dfidPending = null
        })
    }
    await dfidPending
}

async function registerDfid(): Promise<void> {
    const device = getDevice()
    if (device.dfid) return

    const aes = aesKeyPair()
    const bodyStr = aesEncryptWithKey(JSON.stringify(registerDevicePayload(device.guid)), aes.key)
    const p = rsaEncryptPkcs1({ aes: aes.key, uid: 0, token: '' })
    const res = await createRequest({
        baseURL: REGISTER_BASE,
        url: '/risk/v3/r_register_dev',
        method: 'POST',
        params: { part: 1, platid: 1, p },
        data: bodyStr,
        encryptType: 'android',
        responseType: 'arraybuffer',
        cookie: getCookieObject({ dfid: '' }),
    })
    const raw = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body ?? [])
    const decoded = aesDecryptBase64(raw.toString('base64'), aes.key) as any
    const dfid = decoded && decoded.data && decoded.data.dfid
    if (!dfid || Number(decoded.status) !== 1) throw new Error('酷狗设备注册失败（未拿到 dfid）')
    setDfid(String(dfid))
}


export function searchSongs(keyword: string, page: number, pagesize: number): Promise<RequestResult> {
    return createRequest({
        url: '/v2/search/song',
        method: 'GET',
        encryptType: 'android',
        headers: { 'x-router': 'complexsearch.kugou.com' },
        params: {
            keyword,
            page,
            pagesize,
            platform: 'AndroidFilter',
            iscorrection: 1,
            privilegefilter: 0,
            area_code: 1,
            dopicfull: 1,
        },
        cookie: getCookieObject(),
    })
}

export function searchLyricSongs(keyword: string, page: number, pagesize: number): Promise<RequestResult> {
    return createRequest({
        url: '/v1/search/lyric',
        method: 'GET',
        encryptType: 'android',
        headers: { 'x-router': 'complexsearch.kugou.com' },
        params: {
            albumhide: 0,
            iscorrection: 1,
            keyword,
            nocollect: 0,
            page,
            pagesize,
            platform: 'AndroidFilter',
        },
        cookie: getCookieObject()
    })
}

export function searchSuggest(keyword: string): Promise<RequestResult> {
    return createRequest({
        url: '/v2/getSearchTip',
        method: 'GET',
        encryptType: 'android',
        headers: { 'x-router': 'searchtip.kugou.com' },
        params: {
            keyword,
            AlbumTipCount: 10,
            CorrectTipCount: 10,
            MVTipCount: 10,
            MusicTipCount: 10,
            radiotip: 1,
        },
        cookie: getCookieObject(),
    })
}

export function searchHot(): Promise<RequestResult> {
    return createRequest({
        url: '/api/v3/search/hot_tab',
        method: 'GET',
        encryptType: 'android',
        headers: { 'x-router': 'msearch.kugou.com' },
        params: { navid: 1, plat: 2 },
        cookie: getCookieObject(),
    })
}


export interface SongUrlParams {
    hash: string
    albumId?: number | string
    albumAudioId?: number | string
    quality: string
}

/**
 * 获取音乐 URL（`/v5/url`）：需要 `encryptKey` 的 `key` 签名、`notSign`（不带 signature）。
 * 成功时正文里给 `url` / `backup_url` 一处或多处；无权限时 `status=2` 且只有 `hash_offset`（试听窗口元数据）。
 */
export function songUrl(params: SongUrlParams): Promise<RequestResult> {
    return createRequest({
        url: '/v5/url',
        method: 'GET',
        encryptType: 'android',
        encryptKey: true,
        headers: { 'x-router': 'trackercdn.kugou.com' },
        params: {
            album_id: Number(params.albumId ?? 0),
            area_code: 1,
            hash: params.hash.toLowerCase(),
            ssa_flag: 'is_fromtrack',
            version: 11430,
            page_id: 151369488,
            quality: params.quality,
            album_audio_id: Number(params.albumAudioId ?? 0),
            behavior: 'play',
            pid: 2,
            cmd: 26,
            pidversion: 3001,
            IsFreePart: 0,
            ppage_id: '463467626,350369493,788954147',
            cdnBackup: 1,
            module: '',
            clientver: 11430,
        },
        cookie: getCookieObject(),
    })
}

/**
 * 获取音乐 URL（Auth 版本，`/tracker/v5/url`）：`auth` + `open_time` 来自 `/v1/authorization`（songAuth）。
 * 文档口径：登录后非会员可拿完整 128 音质；这是登录用户的主取链路径。
 */
export function songUrlAuth(
    params: SongUrlParams & { auth: string; openTime?: number | string },
): Promise<RequestResult> {
    return createRequest({
        url: '/tracker/v5/url',
        method: 'GET',
        encryptType: 'android',
        encryptKey: true,
        params: {
            album_id: Number(params.albumId ?? 0),
            area_code: 1,
            module: '',
            hash: params.hash.toLowerCase(),
            need_m: 0,
            ssa_flag: 'is_fromtrack',
            version: 11430,
            open_time: params.openTime ?? 0,
            ptype: 0,
            need_ogg: 1,
            page_id: 151369488,
            auth: params.auth || '',
            mtype: 0,
            quality: params.quality,
            album_audio_id: Number(params.albumAudioId ?? 0),
            behavior: 'play',
            pid: 2,
            module_id: 51,
            cmd: 26,
            ppage_id: '463467626,350369493,788954147',
            clientver: 11561,
            pidversion: 3001,
            cdnBackup: 1,
        },
        cookie: getCookieObject(),
    })
}

export function songAuth(params: {
    hash: string
    albumAudioId?: number | string
    auth?: string
}): Promise<RequestResult> {
    return createRequest({
        baseURL: GATEWAY,
        url: '/v1/authorization',
        method: 'GET',
        encryptType: 'android',
        headers: { 'x-router': 'trackercdngz.kugou.com' },
        params: {
            authorization: params.auth ?? '',
            module_id: 51,
            album_audio_id: Number(params.albumAudioId ?? 0),
            clientver: 11561,
            hash: params.hash.toLowerCase(),
        },
        cookie: getCookieObject(),
    })
}

/**
 * 获取音乐 URL（新版，`/v6/priv_url`）：匿名只给高潮片段（`info.climax_info.url` + `hash_offset`），
 * 用作试听兜底；登录+会员才走完整流（且返回流有加密，文档标注「目前无法解码」——本插件不拿它当主路径）。
 */
export function songUrlNew(params: {
    hash: string
    albumAudioId?: number | string
}): Promise<RequestResult> {
    const credential = getCredential()
    const device = getDevice()
    const cookie = getCookieObject()
    const token = credential?.token ?? ''
    const userid = Number(credential?.userid ?? 0)
    const hash = params.hash
    const dataMap = {
        area_code: '1',
        behavior: 'play',
        qualities: ['128', '320', 'flac', 'high', 'multitrack', 'viper_atmos', 'viper_tape', 'viper_clear', 'super'],
        resource: {
            album_audio_id: params.albumAudioId,
            collect_list_id: '3',
            collect_time: Date.now(),
            hash,
            id: 0,
            page_id: 1,
            type: 'audio',
        },
        token,
        tracker_param: {
            all_m: 1,
            auth: '',
            is_free_part: 0,
            key: md5(`${hash}${PRIV_URL_KEY_SALT}${APPID}${device.mid}${userid}`),
            module_id: 0,
            need_climax: 1,
            need_xcdn: 1,
            open_time: '',
            pid: '411',
            pidversion: '3001',
            priv_vip_type: '6',
            viptoken: '',
        },
        userid: `${userid}`,
        vip: 0,
    }
    return createRequest({
        baseURL: 'http://gateway.kugou.com',
        url: '/v6/priv_url',
        method: 'POST',
        data: dataMap,
        encryptType: 'android',
        headers: { 'x-router': 'tracker.kugou.com' },
        cookie,
    })
}


export function searchLyric(params: {
    hash: string
    keywords?: string
    duration?: number | string
    albumAudioId?: number | string
}): Promise<RequestResult> {
    return createRequest({
        baseURL: LYRIC_BASE,
        url: '/v1/search',
        method: 'GET',
        encryptType: 'android',
        clearDefaultParams: true,
        params: {
            album_audio_id: params.albumAudioId ?? 0,
            appid: APPID,
            clientver: CLIENTVER,
            duration: params.duration ?? 0,
            hash: params.hash,
            keyword: params.keywords ?? '',
            lrctxt: 1,
            man: 'no',
        },
        cookie: getCookieObject(),
    })
}

export function downloadLyric(params: {
    id: string
    accesskey: string
    fmt: 'krc' | 'lrc'
}): Promise<RequestResult> {
    return createRequest({
        baseURL: LYRIC_BASE,
        url: '/download',
        method: 'GET',
        encryptType: 'android',
        params: {
            ver: 1,
            client: 'android',
            id: params.id,
            accesskey: params.accesskey,
            fmt: params.fmt,
            charset: 'utf8',
        },
        cookie: getCookieObject(),
    })
}


/** 评论数：`/index.php?r=comments/getcommentsnum&code=…&hash=…`（响应 `{ [hash]: count }`） */
export function commentCount(hash: string): Promise<RequestResult> {
    return createRequest({
        url: '/index.php',
        method: 'GET',
        encryptType: 'web',
        headers: { 'x-router': 'sum.comment.service.kugou.com' },
        params: {
            r: 'comments/getcommentsnum',
            code: SONG_COMMENT_CODE,
            hash,
        },
        cookie: getCookieObject(),
    })
}

/** 评论主列表（推荐排序，`/commentmain/v1/cmtlist`，新版客户端协议） */
export function commentMainList(params: {
    mixsongid: number | string
    hash: string
    page: number
    pagesize: number
}): Promise<RequestResult> {
    return createRequest({
        url: '/commentmain/v1/cmtlist',
        method: 'GET',
        encryptType: 'android',
        params: {
            mixsongid: params.mixsongid,
            tag: 5,
            p: params.page,
            pagesize: params.pagesize,
            ver: 10,
            reply_version: 3,
            hidden_cmt: 1,
            ret_images: 1,
            ret_relativity_label: 1,
            ret_cmt_card_media_info: 1,
            show_star_cmts: 1,
            show_diversion: 1,
            empty_local_cache: 1,
            page_source: 1,
            area_code: 1,
            config_version: 1,
            is_show_hot_word: 1,
            show_classify: 1,
            show_subject: 1,
            gitversion: 'd7fd3be',
            fakem: '47f1cb11c3d74985969f48b7100013916b04',
            extdata: params.hash,
            code: SONG_COMMENT_CODE,
        },
        cookie: getCookieObject(),
    })
}

/** 评论排行（`/r/v1/rank/newest` 最新 = 全部评论；`/r/v1/rank/topliked` 最热 = 近期热评） */
export function commentRank(params: {
    mode: 'newest' | 'topliked'
    mixsongid: number | string
    hash: string
    page: number
    pagesize: number
}): Promise<RequestResult> {
    return createRequest({
        baseURL: COMMENT_BASE,
        url: `/r/v1/rank/${params.mode}`,
        method: 'GET',
        encryptType: 'android',
        params: {
            ver: 10,
            code: SONG_COMMENT_CODE,
            mixsongid: params.mixsongid,
            extdata: params.hash,
            schash: params.hash,
            p: params.page,
            pagesize: params.pagesize,
            ret_relativity_label: 1,
            ret_images: 1,
            hidden_cmt: 1,
            reply_version: 3,
        },
        cookie: getCookieObject(),
    })
}

/** 楼层回复（`/mcomment/v1/hot_replylist`）：`special_id` = 顶层评论的 special_child_id，`tid` = 评论 id */
export function commentFloor(params: {
    specialId: string
    tid: string
    mixsongid: number | string
    page: number
    pagesize: number
}): Promise<RequestResult> {
    return createRequest({
        url: '/mcomment/v1/hot_replylist',
        method: 'POST',
        encryptType: 'android',
        params: {
            childrenid: params.specialId,
            need_show_image: 1,
            p: params.page,
            pagesize: params.pagesize,
            show_classify: 1,
            show_hotword_list: 1,
            code: SONG_COMMENT_CODE,
            tid: params.tid,
            mixsongid: params.mixsongid,
        },
        cookie: getCookieObject(),
    })
}


export function rankList(withsong = 1): Promise<RequestResult> {
    return createRequest({
        url: '/ocean/v6/rank/list',
        method: 'GET',
        encryptType: 'android',
        params: { plat: 2, withsong, parentid: 0 },
        cookie: getCookieObject(),
    })
}

export function rankInfo(rankid: string | number): Promise<RequestResult> {
    return createRequest({
        url: '/ocean/v6/rank/info',
        method: 'GET',
        encryptType: 'android',
        params: { rank_cid: 0, rankid, with_album_img: 1, zone: '' },
        cookie: getCookieObject(),
    })
}

export function rankAudio(params: {
    rankid: string | number
    page: number
    pagesize: number
}): Promise<RequestResult> {
    return createRequest({
        url: '/openapi/kmr/v2/rank/audio',
        method: 'POST',
        encryptType: 'android',
        headers: { 'kg-tid': '369' },
        data: {
            show_portrait_mv: 1,
            show_type_total: 1,
            filter_original_remarks: 1,
            area_code: 1,
            pagesize: params.pagesize,
            rank_cid: 0,
            type: 1,
            page: params.page,
            rank_id: params.rankid,
        },
        cookie: getCookieObject(),
    })
}

export function everydayRecommend(): Promise<RequestResult> {
    return createRequest({
        url: '/everyday_song_recommend',
        method: 'POST',
        encryptType: 'android',
        headers: { 'x-router': 'everydayrec.service.kugou.com' },
        params: { platform: 'ios' },
        cookie: getCookieObject(),
    })
}

/** 推荐歌单（`/v2/special_recommend`，需 `key=signParamsKey(clienttime)`） */
export function specialRecommend(params: { page: number; pagesize: number }): Promise<RequestResult> {
    const dateTime = Math.floor(Date.now() / 1000).toString()
    const device = getDevice()
    const credential = getCredential()
    return createRequest({
        url: '/v2/special_recommend',
        method: 'POST',
        encryptType: 'android',
        headers: { 'x-router': 'specialrec.service.kugou.com' },
        data: {
            appid: APPID,
            mid: device.mid,
            clientver: CLIENTVER,
            platform: 'android',
            clienttime: dateTime,
            userid: credential?.userid ?? 0,
            module_id: 1,
            page: params.page,
            pagesize: params.pagesize,
            key: signParamsKey(dateTime),
            special_recommend: {
                withtag: 1,
                withsong: 1,
                sort: 1,
                ugc: 1,
                is_selected: 0,
                withrecommend: 1,
                area_code: 1,
                categoryid: 0,
            },
            req_multi: 1,
            retrun_min: 5,
            return_special_falg: 1,
        },
        cookie: getCookieObject(),
    })
}

/** 歌单详情（`/v3/get_list_info`，`global_collection_id` 形如 `collection_3_xxx_20_0`） */
export function playlistDetail(globalCollectionId: string): Promise<RequestResult> {
    const credential = getCredential()
    return createRequest({
        url: '/v3/get_list_info',
        method: 'POST',
        encryptType: 'android',
        headers: { 'x-router': 'pubsongs.kugou.com' },
        data: {
            data: [{ global_collection_id: globalCollectionId }],
            userid: credential?.userid ?? 0,
            token: credential?.token ?? '',
        },
        cookie: getCookieObject(),
    })
}

export function playlistTrackAll(params: {
    id: string
    page: number
    pagesize: number
}): Promise<RequestResult> {
    return createRequest({
        url: '/pubsongs/v2/get_other_list_file_nofilt',
        method: 'GET',
        encryptType: 'android',
        params: {
            area_code: 1,
            begin_idx: (params.page - 1) * params.pagesize,
            plat: 1,
            type: 1,
            mode: 1,
            personal_switch: 1,
            extend_fields: 'abtags,hot_cmt,popularization',
            pagesize: params.pagesize,
            global_collection_id: params.id,
        },
        cookie: getCookieObject(),
    })
}

/** 新歌速递（`/musicadservice/container/v1/newsong_publish`；tab 全部 = rank_id 0） */
export function newSongPublish(params: { page: number; pagesize: number }): Promise<RequestResult> {
    const credential = getCredential()
    return createRequest({
        url: '/musicadservice/container/v1/newsong_publish',
        method: 'POST',
        encryptType: 'android',
        data: {
            show_video: 1,
            filter_original_remarks: 1,
            user_id: credential?.userid ?? 0,
            page: params.page,
            pagesize: params.pagesize,
            rank_id: 0,
            area_code: '1',
        },
        cookie: getCookieObject(),
    })
}


export function loginQrKey(): Promise<RequestResult> {
    return createRequest({
        baseURL: LOGIN_BASE,
        url: '/v2/qrcode',
        method: 'GET',
        encryptType: 'web',
        params: {
            appid: 1014,
            type: 1,
            plat: 4,
            qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${APPID}&`,
            srcappid: SRCAPPID,
        },
        cookie: getCookieObject(),
    })
}

/**
 * 扫码状态轮询：`data.status`
 * 0 过期 / 1 等待扫码 / 2 已扫待确认 / 4 授权成功（`data.token` + `data.userid`）。
 */
export function loginQrCheck(key: string): Promise<RequestResult> {
    return createRequest({
        baseURL: LOGIN_BASE,
        url: '/v2/get_userinfo_qrcode',
        method: 'GET',
        encryptType: 'web',
        params: {
            plat: 4,
            appid: APPID,
            srcappid: SRCAPPID,
            qrcode: key,
            dev: getDevice().dev,
        },
        cookie: getCookieObject(),
    })
}

export function userDetail(): Promise<RequestResult> {
    const credential = getCredential()
    const userid = Number(credential?.userid ?? 0)
    const token = credential?.token ?? ''
    const clienttime = Math.floor(Date.now() / 1000)
    const p = rsaEncryptPkcs1({ token, clienttime }).toUpperCase()
    return createRequest({
        url: '/v3/get_my_info',
        method: 'POST',
        encryptType: 'android',
        headers: { 'x-router': 'usercenter.kugou.com' },
        params: { plat: 1 },
        data: { visit_time: clienttime, usertype: 1, p, userid },
        cookie: getCookieObject(),
    })
}

export function userPlaylist(page = 1, pagesize = 30): Promise<RequestResult> {
    const credential = getCredential()
    const userid = credential?.userid ?? '0'
    const token = credential?.token ?? ''
    return createRequest({
        url: '/v7/get_all_list',
        method: 'POST',
        encryptType: 'android',
        headers: { 'x-router': 'cloudlist.service.kugou.com' },
        params: { plat: 1, userid: Number(userid), token },
        data: { userid, token, total_ver: 979, type: 2, page, pagesize },
        cookie: getCookieObject(),
    })
}


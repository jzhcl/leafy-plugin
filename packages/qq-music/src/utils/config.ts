/**
 * QQ 音乐接口域名与版本常量
 * ------------------------------------------------------------------
 * 域名口径来自两份参考实现（qqmusic-api-enhanced / QQMusicApi），
 * 且都在匿名态实测过（见 .verify/）：
 *   - CGI 统一入口 u.y.qq.com/cgi-bin/musicu.fcg（POST JSON）
 *   - 旧版搜索 c.y.qq.com/soso/fcgi-bin/client_search_cp（GET，new_json=1）
 *     ⚠️ CGI 的 SearchCgiService/DoSearchForQQMusicMobile 现在对匿名请求返回空列表
 *        （code=0 + meta.sum=0），别再切回去。
 */

export const MUSICU_URL = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
export const MUSICS_URL = 'https://u.y.qq.com/cgi-bin/musics.fcg'

/** 旧版 web 搜索（当前唯一可用的搜索入口） */

/** QQ 互联扫码登录（手机 QQ） */
export const PTLOGIN_QR_SHOW = 'https://ssl.ptlogin2.qq.com/ptqrshow'
export const PTLOGIN_QR_CHECK = 'https://ssl.ptlogin2.qq.com/ptqrlogin'
export const PTLOGIN_CHECK_SIG = 'https://ssl.ptlogin2.graph.qq.com/check_sig'
export const GRAPH_AUTHORIZE = 'https://graph.qq.com/oauth2.0/authorize'
export const PTLOGIN_U1 = 'https://graph.qq.com/oauth2.0/login_jump'

/** 微信网页扫码 */
export const WX_QR_CONNECT =
    'https://open.weixin.qq.com/connect/qrconnect?appid=wx48db31d50e334801' +
    '&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D2%26surl%3Dhttps%3A%2F%2Fy.qq.com%2F' +
    '&response_type=code&scope=snsapi_login&state=STATE' +
    '&href=https%3A%2F%2Fy.qq.com%2Fmediastyle%2Fmusic_v17%2Fsrc%2Fcss%2Fpopup_wechat.css%23wechat_redirect'
export const WX_QR_POLL = 'https://lp.open.weixin.qq.com/connect/l/qrconnect'

/** 未登录兜底 CDN 域名（vkey 偶尔不返回 sip） */
export const FALLBACK_SIP = 'https://ws.stream.qqmusic.qq.com/'

export const DEFAULT_TIMEOUT = 10_000

export const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

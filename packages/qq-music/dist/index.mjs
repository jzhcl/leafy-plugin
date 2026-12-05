// src/utils/request.ts
import axios from "axios";

// src/utils/config.ts
var MUSICU_URL = "https://u.y.qq.com/cgi-bin/musicu.fcg";
var MUSICS_URL = "https://u.y.qq.com/cgi-bin/musics.fcg";
var PTLOGIN_QR_SHOW = "https://ssl.ptlogin2.qq.com/ptqrshow";
var PTLOGIN_QR_CHECK = "https://ssl.ptlogin2.qq.com/ptqrlogin";
var PTLOGIN_CHECK_SIG = "https://ssl.ptlogin2.graph.qq.com/check_sig";
var GRAPH_AUTHORIZE = "https://graph.qq.com/oauth2.0/authorize";
var PTLOGIN_U1 = "https://graph.qq.com/oauth2.0/login_jump";
var WX_QR_CONNECT = "https://open.weixin.qq.com/connect/qrconnect?appid=wx48db31d50e334801&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D2%26surl%3Dhttps%3A%2F%2Fy.qq.com%2F&response_type=code&scope=snsapi_login&state=STATE&href=https%3A%2F%2Fy.qq.com%2Fmediastyle%2Fmusic_v17%2Fsrc%2Fcss%2Fpopup_wechat.css%23wechat_redirect";
var WX_QR_POLL = "https://lp.open.weixin.qq.com/connect/l/qrconnect";
var FALLBACK_SIP = "https://ws.stream.qqmusic.qq.com/";
var DEFAULT_TIMEOUT = 1e4;
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// src/utils/cookie.ts
function cookieToJson(cookie) {
  if (!cookie) return {};
  if (typeof cookie === "object") return { ...cookie };
  const cookieObj = {};
  cookie.split(";").map((item) => item.trim()).filter(Boolean).forEach((item) => {
    const idx = item.indexOf("=");
    if (idx > -1) {
      const key = item.substring(0, idx).trim();
      const value = item.substring(idx + 1).trim();
      if (key) {
        cookieObj[key] = value;
      }
    }
  });
  return cookieObj;
}
function cookieToString(cookieObj) {
  if (!cookieObj) return "";
  return Object.entries(cookieObj).map(([key, val]) => `${key}=${val}`).join("; ");
}
function parseSetCookie(setCookieHeaders) {
  if (!setCookieHeaders) return {};
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  const cookies = {};
  for (const item of list) {
    if (!item) continue;
    const first = item.split(";")[0]?.trim();
    if (!first) continue;
    const idx = first.indexOf("=");
    if (idx <= 0) continue;
    const key = first.slice(0, idx).trim();
    const value = first.slice(idx + 1).trim();
    if (!key) continue;
    const existing = cookies[key];
    if (existing === void 0) {
      cookies[key] = value;
    } else if (existing === "" && value !== "") {
      cookies[key] = value;
    }
  }
  return cookies;
}

// src/utils/json.ts
var BIG_INT_MIN_DIGITS = 16;
function parseJsonLossless(text) {
  if (typeof text !== "string" || text.length === 0) return text;
  let out = "";
  let inString = false;
  let escaped = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === "-" || ch >= "0" && ch <= "9") {
      let j = i;
      if (text[j] === "-") j++;
      const digitsStart = j;
      while (j < text.length && text[j] >= "0" && text[j] <= "9") j++;
      const digits = j - digitsStart;
      const next = text[j];
      const isPlainInt = next !== "." && next !== "e" && next !== "E";
      if (isPlainInt && digits >= BIG_INT_MIN_DIGITS) {
        out += `"${text.slice(i, j)}"`;
      } else {
        out += text.slice(i, j);
      }
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  try {
    return JSON.parse(out);
  } catch {
    return JSON.parse(text);
  }
}

// src/utils/crypto.ts
import { createHash } from "node:crypto";
import * as zlib from "node:zlib";

// src/utils/des.ts
var ENCRYPT = 1;
var DECRYPT = 0;
var sbox = [
  [
    14,
    4,
    13,
    1,
    2,
    15,
    11,
    8,
    3,
    10,
    6,
    12,
    5,
    9,
    0,
    7,
    0,
    15,
    7,
    4,
    14,
    2,
    13,
    1,
    10,
    6,
    12,
    11,
    9,
    5,
    3,
    8,
    4,
    1,
    14,
    8,
    13,
    6,
    2,
    11,
    15,
    12,
    9,
    7,
    3,
    10,
    5,
    0,
    15,
    12,
    8,
    2,
    4,
    9,
    1,
    7,
    5,
    11,
    3,
    14,
    10,
    0,
    6,
    13
  ],
  [
    15,
    1,
    8,
    14,
    6,
    11,
    3,
    4,
    9,
    7,
    2,
    13,
    12,
    0,
    5,
    10,
    3,
    13,
    4,
    7,
    15,
    2,
    8,
    15,
    12,
    0,
    1,
    10,
    6,
    9,
    11,
    5,
    0,
    14,
    7,
    11,
    10,
    4,
    13,
    1,
    5,
    8,
    12,
    6,
    9,
    3,
    2,
    15,
    13,
    8,
    10,
    1,
    3,
    15,
    4,
    2,
    11,
    6,
    7,
    12,
    0,
    5,
    14,
    9
  ],
  [
    10,
    0,
    9,
    14,
    6,
    3,
    15,
    5,
    1,
    13,
    12,
    7,
    11,
    4,
    2,
    8,
    13,
    7,
    0,
    9,
    3,
    4,
    6,
    10,
    2,
    8,
    5,
    14,
    12,
    11,
    15,
    1,
    13,
    6,
    4,
    9,
    8,
    15,
    3,
    0,
    11,
    1,
    2,
    12,
    5,
    10,
    14,
    7,
    1,
    10,
    13,
    0,
    6,
    9,
    8,
    7,
    4,
    15,
    14,
    3,
    11,
    5,
    2,
    12
  ],
  [
    7,
    13,
    14,
    3,
    0,
    6,
    9,
    10,
    1,
    2,
    8,
    5,
    11,
    12,
    4,
    15,
    13,
    8,
    11,
    5,
    6,
    15,
    0,
    3,
    4,
    7,
    2,
    12,
    1,
    10,
    14,
    9,
    10,
    6,
    9,
    0,
    12,
    11,
    7,
    13,
    15,
    1,
    3,
    14,
    5,
    2,
    8,
    4,
    3,
    15,
    0,
    6,
    10,
    10,
    13,
    8,
    9,
    4,
    5,
    11,
    12,
    7,
    2,
    14
  ],
  [
    2,
    12,
    4,
    1,
    7,
    10,
    11,
    6,
    8,
    5,
    3,
    15,
    13,
    0,
    14,
    9,
    14,
    11,
    2,
    12,
    4,
    7,
    13,
    1,
    5,
    0,
    15,
    10,
    3,
    9,
    8,
    6,
    4,
    2,
    1,
    11,
    10,
    13,
    7,
    8,
    15,
    9,
    12,
    5,
    6,
    3,
    0,
    14,
    11,
    8,
    12,
    7,
    1,
    14,
    2,
    13,
    6,
    15,
    0,
    9,
    10,
    4,
    5,
    3
  ],
  [
    12,
    1,
    10,
    15,
    9,
    2,
    6,
    8,
    0,
    13,
    3,
    4,
    14,
    7,
    5,
    11,
    10,
    15,
    4,
    2,
    7,
    12,
    9,
    5,
    6,
    1,
    13,
    14,
    0,
    11,
    3,
    8,
    9,
    14,
    15,
    5,
    2,
    8,
    12,
    3,
    7,
    0,
    4,
    10,
    1,
    13,
    11,
    6,
    4,
    3,
    2,
    12,
    9,
    5,
    15,
    10,
    11,
    14,
    1,
    7,
    6,
    0,
    8,
    13
  ],
  [
    4,
    11,
    2,
    14,
    15,
    0,
    8,
    13,
    3,
    12,
    9,
    7,
    5,
    10,
    6,
    1,
    13,
    0,
    11,
    7,
    4,
    9,
    1,
    10,
    14,
    3,
    5,
    12,
    2,
    15,
    8,
    6,
    1,
    4,
    11,
    13,
    12,
    3,
    7,
    14,
    10,
    15,
    6,
    8,
    0,
    5,
    9,
    2,
    6,
    11,
    13,
    8,
    1,
    4,
    10,
    7,
    9,
    5,
    0,
    15,
    14,
    2,
    3,
    12
  ],
  [
    13,
    2,
    8,
    4,
    6,
    15,
    11,
    1,
    10,
    9,
    3,
    14,
    5,
    0,
    12,
    7,
    1,
    15,
    13,
    8,
    10,
    3,
    7,
    4,
    12,
    5,
    6,
    11,
    0,
    14,
    9,
    2,
    7,
    11,
    4,
    1,
    9,
    12,
    14,
    2,
    0,
    6,
    10,
    13,
    15,
    3,
    5,
    8,
    2,
    1,
    14,
    7,
    4,
    10,
    8,
    13,
    15,
    12,
    9,
    0,
    3,
    5,
    6,
    11
  ]
];
var KEY_RND_SHIFT = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
var KEY_PERM_C = [
  56,
  48,
  40,
  32,
  24,
  16,
  8,
  0,
  57,
  49,
  41,
  33,
  25,
  17,
  9,
  1,
  58,
  50,
  42,
  34,
  26,
  18,
  10,
  2,
  59,
  51,
  43,
  35
];
var KEY_PERM_D = [
  62,
  54,
  46,
  38,
  30,
  22,
  14,
  6,
  61,
  53,
  45,
  37,
  29,
  21,
  13,
  5,
  60,
  52,
  44,
  36,
  28,
  20,
  12,
  4,
  27,
  19,
  11,
  3
];
var KEY_COMPRESSION = [
  13,
  16,
  10,
  23,
  0,
  4,
  2,
  27,
  14,
  5,
  20,
  9,
  22,
  18,
  11,
  3,
  25,
  7,
  15,
  6,
  26,
  19,
  12,
  1,
  40,
  51,
  30,
  36,
  46,
  54,
  29,
  39,
  50,
  44,
  32,
  47,
  43,
  48,
  38,
  55,
  33,
  52,
  45,
  41,
  49,
  35,
  28,
  31
];
var bitnum = (a, b, c) => (a[(b / 32 | 0) * 4 + 3 - (b % 32 / 8 | 0)] >>> 7 - b % 8 & 1) << c >>> 0;
var bitnumIntr = (a, b, c) => (a >>> 31 - b & 1) << c >>> 0;
var bitnumIntl = (a, b, c) => (a << b >>> 0 & 2147483648) >>> 0 >>> c;
var sboxBit = (a) => a & 32 | (a & 31) >>> 1 | (a & 1) << 4;
var initialPermutation = (input) => {
  const s0 = (bitnum(input, 57, 31) | bitnum(input, 49, 30) | bitnum(input, 41, 29) | bitnum(input, 33, 28) | bitnum(input, 25, 27) | bitnum(input, 17, 26) | bitnum(input, 9, 25) | bitnum(input, 1, 24) | bitnum(input, 59, 23) | bitnum(input, 51, 22) | bitnum(input, 43, 21) | bitnum(input, 35, 20) | bitnum(input, 27, 19) | bitnum(input, 19, 18) | bitnum(input, 11, 17) | bitnum(input, 3, 16) | bitnum(input, 61, 15) | bitnum(input, 53, 14) | bitnum(input, 45, 13) | bitnum(input, 37, 12) | bitnum(input, 29, 11) | bitnum(input, 21, 10) | bitnum(input, 13, 9) | bitnum(input, 5, 8) | bitnum(input, 63, 7) | bitnum(input, 55, 6) | bitnum(input, 47, 5) | bitnum(input, 39, 4) | bitnum(input, 31, 3) | bitnum(input, 23, 2) | bitnum(input, 15, 1) | bitnum(input, 7, 0)) >>> 0;
  const s1 = (bitnum(input, 56, 31) | bitnum(input, 48, 30) | bitnum(input, 40, 29) | bitnum(input, 32, 28) | bitnum(input, 24, 27) | bitnum(input, 16, 26) | bitnum(input, 8, 25) | bitnum(input, 0, 24) | bitnum(input, 58, 23) | bitnum(input, 50, 22) | bitnum(input, 42, 21) | bitnum(input, 34, 20) | bitnum(input, 26, 19) | bitnum(input, 18, 18) | bitnum(input, 10, 17) | bitnum(input, 2, 16) | bitnum(input, 60, 15) | bitnum(input, 52, 14) | bitnum(input, 44, 13) | bitnum(input, 36, 12) | bitnum(input, 28, 11) | bitnum(input, 20, 10) | bitnum(input, 12, 9) | bitnum(input, 4, 8) | bitnum(input, 62, 7) | bitnum(input, 54, 6) | bitnum(input, 46, 5) | bitnum(input, 38, 4) | bitnum(input, 30, 3) | bitnum(input, 22, 2) | bitnum(input, 14, 1) | bitnum(input, 6, 0)) >>> 0;
  return [s0, s1];
};
var inversePermutation = (s0, s1) => {
  const out = new Uint8Array(8);
  out[3] = (bitnumIntr(s1, 7, 7) | bitnumIntr(s0, 7, 6) | bitnumIntr(s1, 15, 5) | bitnumIntr(s0, 15, 4) | bitnumIntr(s1, 23, 3) | bitnumIntr(s0, 23, 2) | bitnumIntr(s1, 31, 1) | bitnumIntr(s0, 31, 0)) & 255;
  out[2] = (bitnumIntr(s1, 6, 7) | bitnumIntr(s0, 6, 6) | bitnumIntr(s1, 14, 5) | bitnumIntr(s0, 14, 4) | bitnumIntr(s1, 22, 3) | bitnumIntr(s0, 22, 2) | bitnumIntr(s1, 30, 1) | bitnumIntr(s0, 30, 0)) & 255;
  out[1] = (bitnumIntr(s1, 5, 7) | bitnumIntr(s0, 5, 6) | bitnumIntr(s1, 13, 5) | bitnumIntr(s0, 13, 4) | bitnumIntr(s1, 21, 3) | bitnumIntr(s0, 21, 2) | bitnumIntr(s1, 29, 1) | bitnumIntr(s0, 29, 0)) & 255;
  out[0] = (bitnumIntr(s1, 4, 7) | bitnumIntr(s0, 4, 6) | bitnumIntr(s1, 12, 5) | bitnumIntr(s0, 12, 4) | bitnumIntr(s1, 20, 3) | bitnumIntr(s0, 20, 2) | bitnumIntr(s1, 28, 1) | bitnumIntr(s0, 28, 0)) & 255;
  out[7] = (bitnumIntr(s1, 3, 7) | bitnumIntr(s0, 3, 6) | bitnumIntr(s1, 11, 5) | bitnumIntr(s0, 11, 4) | bitnumIntr(s1, 19, 3) | bitnumIntr(s0, 19, 2) | bitnumIntr(s1, 27, 1) | bitnumIntr(s0, 27, 0)) & 255;
  out[6] = (bitnumIntr(s1, 2, 7) | bitnumIntr(s0, 2, 6) | bitnumIntr(s1, 10, 5) | bitnumIntr(s0, 10, 4) | bitnumIntr(s1, 18, 3) | bitnumIntr(s0, 18, 2) | bitnumIntr(s1, 26, 1) | bitnumIntr(s0, 26, 0)) & 255;
  out[5] = (bitnumIntr(s1, 1, 7) | bitnumIntr(s0, 1, 6) | bitnumIntr(s1, 9, 5) | bitnumIntr(s0, 9, 4) | bitnumIntr(s1, 17, 3) | bitnumIntr(s0, 17, 2) | bitnumIntr(s1, 25, 1) | bitnumIntr(s0, 25, 0)) & 255;
  out[4] = (bitnumIntr(s1, 0, 7) | bitnumIntr(s0, 0, 6) | bitnumIntr(s1, 8, 5) | bitnumIntr(s0, 8, 4) | bitnumIntr(s1, 16, 3) | bitnumIntr(s0, 16, 2) | bitnumIntr(s1, 24, 1) | bitnumIntr(s0, 24, 0)) & 255;
  return out;
};
var desF = (state, key) => {
  const t1 = (bitnumIntl(state, 31, 0) | (state & 4026531840) >>> 0 >>> 1 | bitnumIntl(state, 4, 5) | bitnumIntl(state, 3, 6) | (state & 251658240) >>> 0 >>> 3 | bitnumIntl(state, 8, 11) | bitnumIntl(state, 7, 12) | (state & 15728640) >>> 0 >>> 5 | bitnumIntl(state, 12, 17) | bitnumIntl(state, 11, 18) | (state & 983040) >>> 0 >>> 7 | bitnumIntl(state, 16, 23)) >>> 0;
  const t2 = (bitnumIntl(state, 15, 0) | (state & 61440) << 15 >>> 0 | bitnumIntl(state, 20, 5) | bitnumIntl(state, 19, 6) | (state & 3840) << 13 >>> 0 | bitnumIntl(state, 24, 11) | bitnumIntl(state, 23, 12) | (state & 240) << 11 >>> 0 | bitnumIntl(state, 28, 17) | bitnumIntl(state, 27, 18) | (state & 15) << 9 >>> 0 | bitnumIntl(state, 0, 23)) >>> 0;
  const lrgstate = [
    t1 >>> 24 & 255,
    t1 >>> 16 & 255,
    t1 >>> 8 & 255,
    t2 >>> 24 & 255,
    t2 >>> 16 & 255,
    t2 >>> 8 & 255
  ];
  for (let i = 0; i < 6; i++) lrgstate[i] ^= key[i];
  const s = (sbox[0][sboxBit(lrgstate[0] >>> 2)] << 28 | sbox[1][sboxBit((lrgstate[0] & 3) << 4 | lrgstate[1] >>> 4)] << 24 | sbox[2][sboxBit((lrgstate[1] & 15) << 2 | lrgstate[2] >>> 6)] << 20 | sbox[3][sboxBit(lrgstate[2] & 63)] << 16 | sbox[4][sboxBit(lrgstate[3] >>> 2)] << 12 | sbox[5][sboxBit((lrgstate[3] & 3) << 4 | lrgstate[4] >>> 4)] << 8 | sbox[6][sboxBit((lrgstate[4] & 15) << 2 | lrgstate[5] >>> 6)] << 4 | sbox[7][sboxBit(lrgstate[5] & 63)]) >>> 0;
  return (bitnumIntl(s, 15, 0) | bitnumIntl(s, 6, 1) | bitnumIntl(s, 19, 2) | bitnumIntl(s, 20, 3) | bitnumIntl(s, 28, 4) | bitnumIntl(s, 11, 5) | bitnumIntl(s, 27, 6) | bitnumIntl(s, 16, 7) | bitnumIntl(s, 0, 8) | bitnumIntl(s, 14, 9) | bitnumIntl(s, 22, 10) | bitnumIntl(s, 25, 11) | bitnumIntl(s, 4, 12) | bitnumIntl(s, 17, 13) | bitnumIntl(s, 30, 14) | bitnumIntl(s, 9, 15) | bitnumIntl(s, 1, 16) | bitnumIntl(s, 7, 17) | bitnumIntl(s, 23, 18) | bitnumIntl(s, 13, 19) | bitnumIntl(s, 31, 20) | bitnumIntl(s, 26, 21) | bitnumIntl(s, 2, 22) | bitnumIntl(s, 8, 23) | bitnumIntl(s, 18, 24) | bitnumIntl(s, 12, 25) | bitnumIntl(s, 29, 26) | bitnumIntl(s, 5, 27) | bitnumIntl(s, 21, 28) | bitnumIntl(s, 10, 29) | bitnumIntl(s, 3, 30) | bitnumIntl(s, 24, 31)) >>> 0;
};
function desCrypt(input, schedule) {
  let [s0, s1] = initialPermutation(input);
  for (let i = 0; i < 15; i++) {
    const prev = s1;
    s1 = (desF(s1, schedule[i]) ^ s0) >>> 0;
    s0 = prev;
  }
  s0 = (desF(s1, schedule[15]) ^ s0) >>> 0;
  return inversePermutation(s0, s1);
}
function keySchedule(key, mode) {
  const schedule = Array.from({ length: 16 }, () => new Uint8Array(6));
  let c = 0;
  let d = 0;
  for (let i = 0; i < 28; i++) {
    c = (c | bitnum(key, KEY_PERM_C[i], 31 - i)) >>> 0;
    d = (d | bitnum(key, KEY_PERM_D[i], 31 - i)) >>> 0;
  }
  for (let i = 0; i < 16; i++) {
    c = ((c << KEY_RND_SHIFT[i] >>> 0 | c >>> 28 - KEY_RND_SHIFT[i]) & 4294967280) >>> 0;
    d = ((d << KEY_RND_SHIFT[i] >>> 0 | d >>> 28 - KEY_RND_SHIFT[i]) & 4294967280) >>> 0;
    const togen = mode === DECRYPT ? 15 - i : i;
    for (let j = 0; j < 24; j++) {
      schedule[togen][j / 8 | 0] |= bitnumIntr(c, KEY_COMPRESSION[j], 7 - j % 8);
    }
    for (let j = 24; j < 48; j++) {
      schedule[togen][j / 8 | 0] |= bitnumIntr(d, KEY_COMPRESSION[j] - 27, 7 - j % 8);
    }
  }
  return schedule;
}
function tripleDesKeySetup(key, mode) {
  if (mode === ENCRYPT) {
    return [
      keySchedule(key.subarray(0, 8), ENCRYPT),
      keySchedule(key.subarray(8, 16), DECRYPT),
      keySchedule(key.subarray(16, 24), ENCRYPT)
    ];
  }
  return [
    keySchedule(key.subarray(16, 24), DECRYPT),
    keySchedule(key.subarray(8, 16), ENCRYPT),
    keySchedule(key.subarray(0, 8), DECRYPT)
  ];
}
function tripleDesCrypt(data, schedules) {
  let res = new Uint8Array(data);
  for (const schedule of schedules) res = desCrypt(res, schedule);
  return res;
}

// src/utils/crypto.ts
var QRC_3DES_KEY = "!@#)(*$%123ZXC!@!@#)(NHL";
function hash33(str, seed = 0) {
  let hash = seed;
  for (let i = 0; i < str.length; i++) {
    hash += (hash << 5) + str.charCodeAt(i);
  }
  return 2147483647 & hash;
}
function getGtk(pSkey) {
  let hash = 5381;
  for (let i = 0; i < pSkey.length; i++) {
    hash += (hash << 5) + pSkey.charCodeAt(i);
  }
  return hash & 2147483647;
}
function getGuid() {
  return "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === "x" ? r : r & 3 | 8;
    return v.toString(16);
  }).toLowerCase();
}
function getStableGuid(seed) {
  return createHash("sha256").update(seed).digest("hex").slice(0, 32);
}
function getSearchId() {
  const e = Math.floor(Math.random() * 1e18);
  const t = Math.floor(Date.now() / 1e3);
  return `${e}${t}`;
}
function qrcDecrypt(encryptedQrc) {
  if (!encryptedQrc) return null;
  let encryptedBytes;
  if (typeof encryptedQrc === "string") {
    const cleanHex = encryptedQrc.trim().replace(/\s+/g, "");
    if (!cleanHex || cleanHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleanHex)) return null;
    encryptedBytes = Buffer.from(cleanHex, "hex");
  } else {
    encryptedBytes = Buffer.from(encryptedQrc);
  }
  if (encryptedBytes.length === 0) return null;
  try {
    const schedule = tripleDesKeySetup(Buffer.from(QRC_3DES_KEY), DECRYPT);
    const chunks = [];
    for (let i = 0; i < encryptedBytes.length; i += 8) {
      const slice = encryptedBytes.subarray(i, i + 8);
      const block = slice.length === 8 ? slice : Buffer.concat([slice, Buffer.alloc(8 - slice.length)]);
      chunks.push(Buffer.from(tripleDesCrypt(block, schedule)));
    }
    const merged = Buffer.concat(chunks);
    const decompressed = zlib.inflateSync(merged, {
      finishFlush: zlib.constants.Z_SYNC_FLUSH
    });
    return decompressed.toString("utf8");
  } catch {
    return null;
  }
}

// src/utils/option.ts
function createOption(query = {}, defaultPlatform = "web") {
  const cookie = cookieToJson(query.cookie);
  const accountSeed = cookie.uin || cookie.qqmusic_uin || cookie.musicid || cookie.wxuin || "";
  const guid = query.guid || cookie.guid || (accountSeed ? getStableGuid(`${accountSeed}:${cookie.openid ?? ""}`) : getGuid());
  const uin = query.uin?.toString() || cookie.uin || cookie.qqmusic_uin || cookie.wxuin || cookie.musicid || "0";
  const musickey = query.musickey || cookie.qm_keyst || cookie.qqmusic_key || cookie.musickey || "";
  const platform = query.platform || defaultPlatform;
  const headers = {
    Referer: "https://y.qq.com/",
    Origin: "https://y.qq.com",
    "User-Agent": platform === "android" ? "QQMusic 20090008(android 14)" : USER_AGENT,
    ...query.headers || {}
  };
  return {
    platform,
    sign: Boolean(query.sign),
    cookie,
    guid,
    uin: uin.replace(/\D/g, "") || "0",
    musickey,
    headers,
    timeout: query.timeout || 1e4,
    comm: query.comm
  };
}
function buildComm(options) {
  const gTk = options.musickey ? getGtk(options.musickey) : 5381;
  let baseComm;
  if (options.platform === "android") {
    baseComm = {
      ct: 11,
      cv: 20090008,
      v: 20090008,
      chid: "10003505",
      qq: options.uin !== "0" ? options.uin : void 0,
      authst: options.musickey || void 0,
      tmeAppID: "qqmusic",
      guid: options.guid
    };
  } else if (options.platform === "desktop") {
    baseComm = {
      ct: 19,
      cv: 2201,
      guid: options.guid,
      uin: Number(options.uin) || 0
    };
  } else {
    baseComm = {
      ct: 24,
      cv: 4747474,
      platform: "yqq.json",
      chid: "0",
      uin: Number(options.uin) || 0,
      g_tk: gTk,
      g_tk_new_20200303: gTk,
      format: "json",
      inCharset: "utf-8",
      outCharset: "utf-8",
      notice: 0,
      need_new_code: 1
    };
  }
  if (options.comm) {
    for (const [k, v] of Object.entries(options.comm)) {
      if (v === void 0 || v === null) delete baseComm[k];
      else baseComm[k] = v;
    }
  }
  return baseComm;
}

// src/utils/sign.ts
import { createHash as createHash2 } from "node:crypto";
var PART_1_INDEXES = [23, 14, 6, 36, 16, 7, 19];
var PART_2_INDEXES = [16, 1, 32, 12, 19, 27, 8, 5];
var SCRAMBLE_VALUES = [
  89,
  39,
  179,
  150,
  218,
  82,
  58,
  252,
  177,
  52,
  186,
  123,
  120,
  64,
  242,
  133,
  143,
  161,
  121,
  179
];
function zzcSign(payload) {
  const payloadBuffer = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  const hashHex = createHash2("sha1").update(payloadBuffer).digest("hex").toUpperCase();
  const part1 = PART_1_INDEXES.map((idx) => hashHex[idx]).join("");
  const part2 = PART_2_INDEXES.map((idx) => hashHex[idx]).join("");
  const part3 = Buffer.alloc(20);
  for (let i = 0; i < SCRAMBLE_VALUES.length; i++) {
    const hexByte = parseInt(hashHex.substring(i * 2, i * 2 + 2), 16);
    part3[i] = SCRAMBLE_VALUES[i] ^ hexByte;
  }
  const b64Part = part3.toString("base64").replace(/[\\/+=]/g, "");
  return `zzc${part1}${b64Part}${part2}`.toLowerCase();
}

// src/utils/request.ts
function toHeaderMap(headers) {
  const out = {};
  if (!headers || typeof headers !== "object") return out;
  for (const [k, v] of Object.entries(headers)) {
    if (v === void 0 || v === null) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
}
async function requestRaw(url, options = {}) {
  const method = options.method ?? "GET";
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  const responseType = options.responseType ?? "text";
  let data;
  const headers = { ...options.headers || {} };
  if (options.data !== void 0 && options.data !== null) {
    if (typeof options.data === "string") {
      data = options.data;
    } else {
      data = Object.entries(options.data).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
      if (!headers["Content-Type"] && !headers["content-type"]) {
        headers["Content-Type"] = "application/x-www-form-urlencoded";
      }
    }
  }
  try {
    const res = await axios({
      method,
      url,
      headers,
      data,
      timeout,
      responseType,
      maxRedirects: options.maxRedirects,
      // 3xx / 4xx 都当正常响应返回，由调用方判断
      validateStatus: () => true,
      // 关掉 axios 的自动 JSON 解析，统一由这里决定
      transformResponse: [(d) => d],
      // 宿主环境若设置了 HTTP(S)_PROXY，QQ 接口会被代理以明文转发，返回
      // 400 "plain HTTP request was sent to HTTPS port"；这里始终直连。
      proxy: false
    });
    const rawHeaders = res?.headers || {};
    const headerMap = toHeaderMap(rawHeaders);
    const setCookieRaw = rawHeaders["set-cookie"];
    const cookie = Array.isArray(setCookieRaw) ? setCookieRaw.map(String) : typeof setCookieRaw === "string" ? [setCookieRaw] : [];
    const isBinary = responseType === "arraybuffer";
    const text = isBinary ? "" : typeof res?.data === "string" ? res.data : "";
    let body = isBinary ? res?.data : text;
    if (!isBinary && text) {
      const trimmed = text.trim();
      const jsonStart = trimmed.indexOf("{");
      const jsonEnd = trimmed.lastIndexOf("}");
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          body = parseJsonLossless(trimmed);
        } catch {
          body = text;
        }
      } else if (jsonStart >= 0 && jsonEnd > jsonStart && /^[\w$.]+\(/.test(trimmed)) {
        try {
          body = parseJsonLossless(trimmed.slice(jsonStart, jsonEnd + 1));
        } catch {
          body = text;
        }
      }
    }
    return {
      status: Number(res?.status) || 0,
      body,
      text,
      headers: headerMap,
      cookie
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { status: 502, body: { code: 502, msg }, text: "", headers: {}, cookie: [] };
  }
}
async function requestCgi(module, method, param = {}, options = {}) {
  const opts = createOption(options);
  const payload = {
    comm: buildComm(opts),
    req_0: { module, method, param }
  };
  const payloadStr = JSON.stringify(payload);
  let targetUrl = MUSICU_URL;
  if (opts.sign) {
    const timestamp = Date.now();
    targetUrl = `${MUSICS_URL}?_=${timestamp}&sign=${zzcSign(payloadStr)}`;
  }
  const cookieObj = { ...opts.cookie };
  if (opts.uin && opts.uin !== "0") {
    cookieObj.uin = opts.uin;
    cookieObj.qqmusic_uin = opts.uin;
  }
  if (opts.musickey) {
    cookieObj.qm_keyst = opts.musickey;
    cookieObj.qqmusic_key = opts.musickey;
  }
  if (opts.guid) cookieObj.guid = opts.guid;
  const headers = {
    "Content-Type": "application/json;charset=utf-8",
    ...opts.headers
  };
  const cookieHeader = cookieToString(cookieObj);
  if (cookieHeader) headers.Cookie = cookieHeader;
  const raw = await requestRaw(targetUrl, {
    method: "POST",
    headers,
    data: payloadStr,
    timeout: opts.timeout
  });
  if (raw.status === 502) return { status: 502, body: raw.body, cookie: [] };
  const json = raw.body;
  const req0 = json?.req_0;
  let resultBody = json;
  if (req0) {
    if (req0.data !== void 0 && req0.data !== null && typeof req0.data === "object") {
      resultBody = Array.isArray(req0.data) ? req0.data : { ...req0.data };
      if (!Array.isArray(resultBody) && resultBody.code === void 0 && req0.code !== void 0) {
        resultBody.code = req0.code;
      }
    } else if (req0.data !== void 0) {
      resultBody = req0.data;
    } else {
      resultBody = req0;
    }
  }
  return { status: raw.status, body: resultBody, cookie: raw.cookie };
}
async function request(arg1, arg2, arg3, arg4) {
  if (arg1.startsWith("http://") || arg1.startsWith("https://")) {
    const raw = await requestRaw(arg1, arg2);
    return { status: raw.status, body: raw.body, cookie: raw.cookie };
  }
  return requestCgi(arg1, arg2, arg3, arg4);
}

// src/utils/storage.ts
var store = null;
var memory = /* @__PURE__ */ new Map();
var pending = [];
async function initStorage(next) {
  store = next;
  memory.clear();
  for (const key of await next.keys()) {
    memory.set(key, await next.get(key));
  }
}
function readSync(key) {
  return memory.get(key);
}
function writeSync(key, value) {
  memory.set(key, value);
  if (store) pending.push(store.set(key, value).catch(() => void 0));
}
function removeSync(key) {
  memory.delete(key);
  if (store) pending.push(store.delete(key).catch(() => void 0));
}
async function flushStorage() {
  await Promise.all(pending.splice(0));
}

// src/utils/cache.ts
function cachedValue(key) {
  return {
    get() {
      return readSync(key);
    },
    set(next) {
      writeSync(key, next);
      return next;
    },
    clear() {
      removeSync(key);
    }
  };
}

// src/utils/credential.ts
var STORAGE_KEYS = {
  credential: "qq_credential",
  deviceId: "qq_device_id"
};
var EMPTY = {
  musicid: "",
  musickey: "",
  refreshToken: "",
  refreshKey: "",
  openid: "",
  accessToken: "",
  encryptUin: "",
  loginType: 0,
  expiredAt: 0,
  createdAt: 0,
  keyExpiresIn: 0,
  expiresFrom: ""
};
var credStore = cachedValue(STORAGE_KEYS.credential);
var deviceStore = cachedValue(STORAGE_KEYS.deviceId);
function getCredential() {
  const saved = credStore.get();
  return saved && typeof saved === "object" ? { ...EMPTY, ...saved } : { ...EMPTY };
}
function readText(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}
function readNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const n = Number(readText(value));
  return Number.isFinite(n) ? n : 0;
}
var EPOCH_MIN_SECONDS = 1e9;
function toEpochMs(raw) {
  if (raw > 1e12) return raw;
  if (raw >= EPOCH_MIN_SECONDS) return raw * 1e3;
  return 0;
}
function normalizeUin(value) {
  const text = value.trim();
  return /^o\d+$/.test(text) ? text.slice(1) : text;
}
function credentialFromPayload(payload, setCookies = []) {
  const record = payload || {};
  const source = record.data && typeof record.data === "object" ? { ...record.data, ...record } : record;
  const cookies = parseSetCookie(setCookies);
  const musicid = normalizeUin(
    readText(source.str_musicid) || readText(source.musicid) || readText(source.uin) || readText(source.qqmusic_uin) || cookies.uin || cookies.qqmusic_uin || ""
  );
  const musickey = readText(source.musickey) || readText(source.qm_keyst) || readText(source.qqmusic_key) || cookies.qm_keyst || cookies.qqmusic_key || "";
  const keyExpiresIn = readNumber(source.keyExpiresIn);
  const createdAtMs = toEpochMs(readNumber(source.musickeyCreateTime));
  const expiredAtAbs = toEpochMs(readNumber(source.expired_at));
  let expiredAt = 0;
  let expiresFrom = "";
  if (keyExpiresIn > 0) {
    expiredAt = (createdAtMs || Date.now()) + keyExpiresIn * 1e3;
    expiresFrom = "keyExpiresIn";
  } else if (expiredAtAbs > 0) {
    expiredAt = expiredAtAbs;
    expiresFrom = "expired_at";
  }
  return {
    musicid,
    musickey,
    refreshToken: readText(source.refresh_token),
    refreshKey: readText(source.refresh_key),
    openid: readText(source.openid),
    accessToken: readText(source.access_token),
    encryptUin: readText(source.encryptUin) || readText(source.euin),
    loginType: readNumber(source.tmeLoginType) || readNumber(source.loginType) || 0,
    expiredAt,
    createdAt: createdAtMs,
    keyExpiresIn,
    expiresFrom
  };
}
function getDeviceGuid() {
  const saved = deviceStore.get();
  if (saved) return saved;
  const guid = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : r & 3 | 8).toString(16);
  });
  deviceStore.set(guid);
  return guid;
}
function isLogin() {
  const c = getCredential();
  return Boolean(c.musicid && c.musickey);
}
function getCookie() {
  const c = getCredential();
  const cookie = { guid: getDeviceGuid() };
  if (c.musicid) {
    cookie.uin = c.musicid;
    cookie.qqmusic_uin = c.musicid;
  }
  if (c.musickey) {
    cookie.qm_keyst = c.musickey;
    cookie.qqmusic_key = c.musickey;
  }
  return cookie;
}
function getCookieString() {
  return Object.entries(getCookie()).map(([k, v]) => `${k}=${v}`).join("; ");
}

// src/modules/search/search.ts
var strip = (value) => typeof value === "string" ? value.replace(/<[^>]+>/g, "").trim() : value;
async function search(query, request2) {
  const keyword = String(query.keywords ?? query.keyword ?? query.w ?? "").trim();
  if (!keyword) {
    return { status: 400, body: { code: 400, msg: "\u641C\u7D22\u5173\u952E\u8BCD\u4E0D\u80FD\u4E3A\u7A7A" }, cookie: [] };
  }
  const page = Math.max(Number(query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
  const res = await request2(
    "music.search.SearchCgiService",
    "DoSearchForQQMusicMobile",
    {
      query: keyword,
      search_type: 0,
      num_per_page: limit,
      page_num: page,
      search_id: getSearchId(),
      highlight: 1
    },
    { platform: "desktop" }
  );
  const raw = res.body ?? {};
  const dataBody = raw.body ?? raw.data?.body ?? raw.data ?? raw;
  const items = Array.isArray(dataBody.item_song) ? dataBody.item_song : dataBody.song?.list ?? dataBody.songs ?? [];
  const songs = (Array.isArray(items) ? items : []).map((item) => {
    if (!item || typeof item !== "object") return item;
    const clean = { ...item };
    if (clean.name) clean.name = strip(clean.name);
    if (clean.title) clean.title = strip(clean.title);
    if (Array.isArray(clean.singer)) {
      clean.singer = clean.singer.map(
        (s) => s && typeof s === "object" ? { ...s, name: strip(s.name), title: strip(s.title) } : s
      );
    }
    if (clean.album?.name) clean.album = { ...clean.album, name: strip(clean.album.name) };
    return clean;
  });
  const total = Number(dataBody.meta?.sum ?? dataBody.song?.totalnum ?? 0) || songs.length;
  return {
    status: res.status,
    body: {
      code: res.status === 200 ? 200 : Number(raw.code) || 200,
      songs,
      total,
      isEnd: songs.length < limit || page * limit >= total,
      keyword,
      raw: dataBody
    },
    cookie: []
  };
}

// src/modules/search/hotkey.ts
async function hotkey(query, request2) {
  const res = await request2(
    "music.musicsearch.HotkeyService",
    "GetHotkeyForQQMusicMobile",
    { search_id: getSearchId() },
    { cookie: query.cookie }
  );
  const vec = res.body?.vec_hotkey || res.body?.hotkey || [];
  const items = vec.map((item) => String(item?.query ?? item?.title ?? "").trim()).filter((s) => s.length > 0);
  return {
    status: res.status,
    body: { code: 200, items, raw: res.body },
    cookie: res.cookie
  };
}

// src/modules/search/suggest.ts
function stripHighlight(text) {
  return String(text ?? "").replace(/<[^>]+>/g, "").trim();
}
async function suggest(query, request2) {
  const keyword = String(query.keywords ?? query.keyword ?? query.w ?? "").trim();
  if (!keyword) return { status: 200, body: { code: 200, items: [] }, cookie: [] };
  const res = await request2(
    "music.smartboxCgi.SmartBoxCgi",
    "GetSmartBoxResult",
    {
      search_id: getSearchId(),
      query: keyword,
      num_per_page: 0,
      page_idx: 0
    },
    { cookie: query.cookie }
  );
  const items = res.body?.items || [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of items) {
    const text = stripHighlight(item?.hint ?? item?.title ?? item?.query);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= 10) break;
  }
  return {
    status: res.status,
    body: { code: 200, items: out, raw: res.body },
    cookie: res.cookie
  };
}

// src/modules/song/song_url.ts
var TIER_MAP = {
  "128": { prefix: "M500", ext: ".mp3", quality: "Standard" },
  "320": { prefix: "M800", ext: ".mp3", quality: "HQ" },
  flac: { prefix: "F000", ext: ".flac", quality: "SQ" },
  master: { prefix: "AI00", ext: ".flac", quality: "Master" },
  try: { prefix: "RS02", ext: ".mp3", quality: "Standard" }
};
async function songUrl(query, request2) {
  const mid = String(query.mid ?? query.id ?? "").trim();
  if (!mid) return { status: 400, body: { code: 400, msg: "\u7F3A\u5C11\u6B4C\u66F2 mid" }, cookie: [] };
  const mediaMid = String(query.mediaMid || mid);
  const tierKeys = String(query.tiers || "128,320,flac,master").split(",").map((t) => t.trim()).filter((t) => TIER_MAP[t]);
  if (tierKeys.length === 0) {
    return { status: 400, body: { code: 400, msg: "\u672A\u6307\u5B9A\u6709\u6548\u7684\u97F3\u8D28\u6863\u4F4D" }, cookie: [] };
  }
  const cookieObj = cookieToJson(query.cookie);
  const uin = query.uin || cookieObj.uin || cookieObj.qqmusic_uin || cookieObj.musicid || "0";
  const guid = query.guid || cookieObj.guid || "";
  const filenames = tierKeys.map((t) => `${TIER_MAP[t].prefix}${mediaMid}${TIER_MAP[t].ext}`);
  const res = await request2(
    "music.vkey.GetVkey",
    "UrlGetVkey",
    {
      filename: filenames,
      guid,
      songmid: tierKeys.map(() => mid),
      songtype: tierKeys.map(() => 0),
      uin: String(uin),
      loginflag: 1,
      platform: "20",
      ctx: 0
    },
    { cookie: query.cookie, guid, platform: "web" }
  );
  const info = res.body?.midurlinfo || [];
  const sips = Array.isArray(res.body?.sip) && res.body.sip.length ? res.body.sip : [FALLBACK_SIP];
  const sip = String(sips[0] || FALLBACK_SIP).replace(/^http:\/\//i, "https://");
  const urls = {};
  const results = {};
  for (let i = 0; i < tierKeys.length; i++) {
    const tier = tierKeys[i];
    const item = info[i] || {};
    const purl = String(item.purl || "");
    const resultCode = Number(item.result ?? -1);
    results[tier] = { result: resultCode, purlLen: purl.length };
    if (!purl) continue;
    if (tier !== "try" && purl.includes("RS02")) continue;
    urls[TIER_MAP[tier].quality] = `${sip}${purl}`;
  }
  return {
    status: res.status,
    body: { code: 200, urls, results, tierKeys },
    cookie: res.cookie
  };
}

// src/modules/lyric/lyric.ts
function decryptMaybe(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (/^[0-9a-fA-F]+$/.test(raw) && raw.length % 2 === 0) {
    const plain = qrcDecrypt(raw);
    if (plain) return plain;
  }
  return raw;
}
async function lyric(query, request2) {
  const mid = String(query.mid ?? query.id ?? "").trim();
  if (!mid) return { status: 400, body: { code: 400, msg: "\u7F3A\u5C11\u6B4C\u66F2 mid" }, cookie: [] };
  const wantQrc = String(query.qrc ?? "1") !== "0";
  const numeric = /^\d+$/.test(mid);
  const param = {
    crypt: 1,
    lrc_t: 0,
    qrc: wantQrc ? 1 : 0,
    qrc_t: 0,
    roma: query.roma ? 1 : 0,
    roma_t: 0,
    trans: wantQrc ? 0 : 1,
    trans_t: 0,
    type: 1
  };
  if (numeric) param.songId = Number(mid);
  else param.songMid = mid;
  const res = await request2("music.musichallSong.PlayLyricInfo", "GetPlayLyricInfo", param, {
    cookie: query.cookie,
    platform: "web"
  });
  return {
    status: res.status,
    body: {
      code: 200,
      lyric: decryptMaybe(res.body?.lyric),
      tlyric: decryptMaybe(res.body?.trans),
      rlyric: decryptMaybe(res.body?.roma),
      raw: { songName: res.body?.songName ?? "" }
    },
    cookie: res.cookie
  };
}

// src/modules/login/qq_qr_create.ts
async function qqQrCreate(_query, request2) {
  const url = `${PTLOGIN_QR_SHOW}?appid=716027609&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}&daid=383&pt_3rd_aid=100497308&u1=${encodeURIComponent(PTLOGIN_U1)}`;
  const res = await request2(url, {
    headers: {
      Referer: "https://xui.ptlogin2.qq.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    },
    responseType: "arraybuffer",
    timeout: 15e3
  });
  if (res.status !== 200) {
    return { status: res.status, body: { code: res.status, msg: "\u83B7\u53D6 QQ \u4E8C\u7EF4\u7801\u5931\u8D25" }, cookie: [] };
  }
  const cookies = parseSetCookie(res.cookie);
  const qrsig = cookies.qrsig || "";
  if (!qrsig) {
    return { status: 500, body: { code: 500, msg: "\u672A\u62FF\u5230 qrsig\uFF0C\u4E8C\u7EF4\u7801\u63A5\u53E3\u53EF\u80FD\u5DF2\u53D8\u66F4" }, cookie: [] };
  }
  const buffer = Buffer.isBuffer(res.body) ? res.body : void 0;
  const qrimg = buffer ? `data:image/png;base64,${buffer.toString("base64")}` : "";
  return {
    status: 200,
    body: {
      code: 200,
      type: "qq",
      qrsig,
      ptqrtoken: hash33(qrsig),
      // 同一二维码会话派生固定 guid，登录成功时写入 Cookie
      guid: getStableGuid(qrsig),
      qrimg,
      /**
       * ptqrshow 还会下发别的 Cookie（pt_login_sig 等），后续 check_sig 依赖这一套，
       * 只带 qrsig 可能会在换票步失败 —— 这里原样交给会话层带回去。
       */
      cookies
    },
    cookie: res.cookie
  };
}

// src/modules/login/qq_qr_check.ts
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var PTUI_ARGS = /'((?:\\.|[^'])*)'/g;
function fail(step, msg, detail) {
  return { status: 500, body: { code: 500, msg, step, detail }, cookie: [] };
}
async function qqQrCheck(query, _request) {
  const qrsig = String(query.qrsig || "");
  const ptqrtoken = query.ptqrtoken;
  if (!qrsig || ptqrtoken === void 0 || ptqrtoken === "") {
    return { status: 400, body: { code: 400, msg: "\u7F3A\u5C11 qrsig \u6216 ptqrtoken" }, cookie: [] };
  }
  const guid = String(query.guid || getStableGuid(qrsig));
  let cookies = { ...parseCookieMap(query.cookies), qrsig };
  const checkUrl = `${PTLOGIN_QR_CHECK}?u1=${encodeURIComponent(PTLOGIN_U1)}&ptqrtoken=${ptqrtoken}&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${Date.now()}&js_ver=20102616&js_type=1&pt_uistyle=40&aid=716027609&daid=383&pt_3rd_aid=100497308&has_onekey=1`;
  const poll = await requestRaw(checkUrl, {
    headers: { Referer: "https://xui.ptlogin2.qq.com/", Cookie: cookieToString(cookies), "User-Agent": UA },
    timeout: 12e3
  });
  cookies = { ...cookies, ...parseSetCookie(poll.cookie) };
  if (poll.status === 403) {
    return { status: 200, body: { code: 800, msg: "\u4E8C\u7EF4\u7801\u5DF2\u5931\u6548\uFF0C\u8BF7\u5237\u65B0" }, cookie: [] };
  }
  if (poll.status !== 200) {
    return fail("poll", `\u626B\u7801\u8F6E\u8BE2\u5931\u8D25\uFF08HTTP ${poll.status}\uFF09`);
  }
  const text = poll.text || "";
  const match = /ptuiCB\((.*?)\)/.exec(text);
  if (!match) {
    return fail("poll", "\u8F6E\u8BE2\u54CD\u5E94\u65E0\u6CD5\u89E3\u6790\uFF08ptuiCB \u7F3A\u5931\uFF09", { status: poll.status, head: text.slice(0, 120) });
  }
  const args = [...match[1].matchAll(PTUI_ARGS)].map((m) => m[1]);
  const code = Number(args[0]);
  if (code === 66) return { status: 200, body: { code: 801, msg: "\u7B49\u5F85\u626B\u7801" }, cookie: [] };
  if (code === 67) return { status: 200, body: { code: 802, msg: "\u5DF2\u626B\u7801\uFF0C\u8BF7\u5728\u624B\u673A\u4E0A\u786E\u8BA4" }, cookie: [] };
  if (code === 65) return { status: 200, body: { code: 800, msg: "\u4E8C\u7EF4\u7801\u5DF2\u5931\u6548\uFF0C\u8BF7\u5237\u65B0" }, cookie: [] };
  if (code === 68) return { status: 200, body: { code: 803, msg: "\u5DF2\u62D2\u7EDD\u767B\u5F55" }, cookie: [] };
  if (code !== 0) {
    return fail("poll", `\u672A\u77E5\u626B\u7801\u72B6\u6001\uFF08ptuiCB ${code || "?"}\uFF09`, { raws: args.slice(0, 5) });
  }
  const cbUrlRaw = args[2] || "";
  const cbUrl = cbUrlRaw.replace(/&amp;/g, "&");
  const uin = /(?:\?|&)uin=(.+?)&service/.exec(cbUrl)?.[1] || "";
  const ptsigx = /(?:\?|&)ptsigx=(.+?)&s_url/.exec(cbUrl)?.[1] || "";
  if (!uin || !ptsigx) {
    return fail("callback", "\u65E0\u6CD5\u4ECE\u56DE\u8C03\u5730\u5740\u89E3\u6790 uin / ptsigx", { url: cbUrl.slice(0, 160) });
  }
  const sigParams = new URLSearchParams({
    uin,
    pttype: "1",
    service: "ptqrlogin",
    nodirect: "0",
    ptsigx,
    s_url: PTLOGIN_U1,
    ptlang: "2052",
    ptredirect: "100",
    aid: "716027609",
    daid: "383",
    j_later: "0",
    low_login_hour: "0",
    regmaster: "0",
    pt_login_type: "3",
    pt_aid: "0",
    pt_aaid: "16",
    pt_light: "0",
    pt_3rd_aid: "100497308"
  });
  const attempts = [];
  if (/^https?:\/\//.test(cbUrl)) {
    attempts.push({ name: "callback-verbatim", url: cbUrl, withCookies: true });
  }
  attempts.push({ name: "rebuilt+ck", url: `${PTLOGIN_CHECK_SIG}?${sigParams.toString()}`, withCookies: true });
  attempts.push({ name: "rebuilt", url: `${PTLOGIN_CHECK_SIG}?${sigParams.toString()}`, withCookies: false });
  const pSkeyDiag = [];
  let pSkey = "";
  let redirectTo = "";
  for (const attempt of attempts) {
    const headers = {
      Referer: "https://xui.ptlogin2.qq.com/",
      "User-Agent": UA
    };
    if (attempt.withCookies) headers.Cookie = cookieToString(cookies);
    const sig = await requestRaw(attempt.url, { maxRedirects: 0, headers, timeout: 12e3 });
    const sigCookies = parseSetCookie(sig.cookie);
    cookies = { ...cookies, ...sigCookies };
    pSkey = cookies.p_skey || "";
    if (!redirectTo && sig.status >= 300 && sig.status < 400 && sig.headers.location) {
      redirectTo = sig.headers.location;
    }
    pSkeyDiag.push({
      step: attempt.name,
      status: sig.status,
      setCookieKeys: Object.keys(sigCookies),
      pSkeyLen: pSkey.length,
      location: (sig.headers.location || "").slice(0, 90),
      bodyHead: sig.text.slice(0, 120)
    });
    const cookieSummary = Object.entries(sigCookies).map(([k, v]) => `${k}:${v.length}`).join(",");
    log(
      `check_sig[${attempt.name}] status=${sig.status} pSkeyLen=${pSkey.length} cookies={${cookieSummary}} location=${(sig.headers.location || "").slice(0, 70)}`
    );
    if (pSkey) break;
  }
  let oauthCode = "";
  let hops = [];
  if (!pSkey && redirectTo) {
    const followed = await followForCode(redirectTo, cookies);
    oauthCode = followed.code;
    hops = followed.hops;
    if (!oauthCode) log("\u8DF3\u8F6C\u94FE\u6CA1\u7ED9 code\uFF08login_jump \u5E38\u89C1\u8FD4\u56DE 200 \u65E0 Location\uFF09\uFF0C\u6539\u8D70 authorize");
  }
  if (!oauthCode) {
    const baseParams = {
      response_type: "code",
      client_id: "100497308",
      redirect_uri: "https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/",
      scope: "get_user_info,get_app_friends",
      state: "state",
      switch: "",
      from_ptlogin: "1",
      src: "1",
      update_auth: "1",
      openapi: "1010_1030",
      auth_time: String(Date.now()),
      ui: guid
    };
    const variants = [];
    if (pSkey) variants.push({ name: "post+g_tk", method: "POST", params: { ...baseParams, g_tk: String(getGtk(pSkey)) } });
    variants.push({ name: "post", method: "POST", params: baseParams });
    variants.push({ name: "get", method: "GET", params: baseParams });
    const authDiag = [];
    for (const variant of variants) {
      const headers = {
        Cookie: cookieToString(cookies),
        "User-Agent": UA,
        Referer: "https://graph.qq.com/"
      };
      if (variant.method === "POST") headers.Origin = "https://graph.qq.com";
      const res = variant.method === "POST" ? await requestRaw(GRAPH_AUTHORIZE, {
        method: "POST",
        maxRedirects: 0,
        headers,
        data: variant.params,
        timeout: 12e3
      }) : await requestRaw(`${GRAPH_AUTHORIZE}?${new URLSearchParams(variant.params).toString()}`, {
        maxRedirects: 0,
        headers,
        timeout: 12e3
      });
      Object.assign(cookies, parseSetCookie(res.cookie));
      const location = res.headers.location || "";
      oauthCode = /[?&]code=([^&]+)/.exec(location)?.[1] || "";
      if (!oauthCode && /^https?:/i.test(location)) {
        const followed = await followForCode(location, cookies);
        oauthCode = followed.code;
        hops = hops.concat(followed.hops);
      }
      authDiag.push({
        step: variant.name,
        status: res.status,
        hasCode: Boolean(oauthCode),
        location: location.slice(0, 120),
        bodyHead: (res.text || "").replace(/\s+/g, " ").slice(0, 120)
      });
      log(
        `authorize[${variant.name}] status=${res.status} code=${oauthCode ? "ok" : "missing"} location=${location.slice(0, 70)} body=${(res.text || "").replace(/\s+/g, " ").slice(0, 80)}`
      );
      if (oauthCode) break;
    }
    if (!oauthCode) {
      return fail("authorize", "OAuth \u6388\u6743\u6362\u7801\u5931\u8D25", {
        hasPSkey: Boolean(pSkey),
        uin,
        authorize: authDiag,
        hops,
        checkSig: pSkeyDiag
      });
    }
  }
  const login = await requestCgi(
    "QQConnectLogin.LoginServer",
    "QQLogin",
    { code: oauthCode },
    {
      cookie: cookies,
      guid,
      headers: { Cookie: cookieToString(cookies) },
      comm: { tmeLoginType: 2 }
    }
  );
  const credential = { ...credentialFromPayload(login.body, login.cookie), loginType: 2 };
  if (!credential.musickey || !credential.musicid) {
    return fail("qq_login", "\u767B\u5F55\u54CD\u5E94\u7F3A\u5C11 musickey \u6216 uin", {
      code: login.body?.code,
      bodyKeys: Object.keys(login.body || {}),
      cookieKeys: Object.keys(parseSetCookie(login.cookie))
    });
  }
  return {
    status: 200,
    body: {
      code: 200,
      uin: credential.musicid,
      musickey: credential.musickey,
      guid,
      loginType: 2,
      credential,
      raw: login.body
    },
    cookie: login.cookie
  };
}
function log(message) {
  try {
    console.debug(`[qq] ${message}`);
  } catch {
  }
}
async function followForCode(startUrl, cookies) {
  const hops = [];
  let url = startUrl;
  for (let hop = 0; hop < 6 && url; hop++) {
    const res = await requestRaw(url, {
      maxRedirects: 0,
      headers: { Cookie: cookieToString(cookies), "User-Agent": UA },
      timeout: 12e3
    });
    Object.assign(cookies, parseSetCookie(res.cookie));
    const location = res.headers.location || "";
    hops.push({
      status: res.status,
      url: url.slice(0, 90),
      location: location.slice(0, 120),
      bodyHead: (res.text || "").replace(/\s+/g, " ").slice(0, 120)
    });
    log(`hop${hop} status=${res.status} url=${url.slice(0, 60)} -> ${location.slice(0, 70)}`);
    const code = /[?&]code=([^&]+)/.exec(location)?.[1];
    if (code) return { code, hops };
    if (!location) return { code: "", hops };
    url = /^https?:/i.test(location) ? location : new URL(location, url).toString();
  }
  return { code: "", hops };
}
function parseCookieMap(value) {
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        out[k] = String(v);
      }
      return out;
    }
  } catch {
    const out = {};
    for (const part of value.split(";")) {
      const item = part.trim();
      const idx = item.indexOf("=");
      if (idx > 0) out[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
    }
    return out;
  }
  return {};
}

// src/modules/login/wx_qr_create.ts
async function wxQrCreate(_query, request2) {
  const res = await request2(WX_QR_CONNECT, {
    headers: {
      Referer: "https://y.qq.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    },
    timeout: 15e3
  });
  const html = typeof res.body === "string" ? res.body : "";
  const uuid = /uuid=([^"&]+)/.exec(html)?.[1] || "";
  if (!uuid) {
    return {
      status: res.status === 200 ? 500 : res.status,
      body: { code: 500, msg: "\u672A\u53D6\u5230\u5FAE\u4FE1\u4E8C\u7EF4\u7801 uuid\uFF0C\u63A5\u53E3\u53EF\u80FD\u5DF2\u8C03\u6574" },
      cookie: res.cookie
    };
  }
  return {
    status: 200,
    body: {
      code: 200,
      type: "wx",
      uuid,
      guid: getStableGuid(uuid),
      qrurl: `https://open.weixin.qq.com/connect/qrcode/${uuid}`,
      // 微信同样会把会话 Cookie 落在这一步，后续长轮询要带回去（否则状态机可能不前进）
      cookies: parseSetCookie(res.cookie)
    },
    cookie: res.cookie
  };
}

// src/modules/login/wx_qr_check.ts
async function wxQrCheck(query, _request) {
  const uuid = String(query.uuid || "");
  if (!uuid) return { status: 400, body: { code: 400, msg: "\u7F3A\u5C11 uuid" }, cookie: [] };
  const guid = String(query.guid || getStableGuid(uuid));
  const cookies = parseCookieMap2(query.cookies);
  const headers = {
    Referer: "https://open.weixin.qq.com/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
  };
  if (Object.keys(cookies).length > 0) headers.Cookie = cookieToString(cookies);
  const poll = await requestRaw(`${WX_QR_POLL}?uuid=${uuid}&_=${Date.now()}`, {
    headers,
    // 微信这条是**长轮询**：请求会挂起直到用户操作或服务端 ~25s 超时。
    // 超时必须大于这个量级，否则每次都在「正常等待」里被判失败。
    timeout: 35e3
  });
  const text = poll.text || "";
  const matched = /window\.wx_errcode=(\d+);window\.wx_code='([^']*)'/.exec(text);
  if (!matched) {
    log2(`wx poll status=${poll.status} \u672A\u5339\u914D errcode\uFF0CbodyLen=${text.length}`);
    return { status: 200, body: { code: 801, msg: "\u7B49\u5F85\u626B\u7801" }, cookie: [] };
  }
  const errCode = Number(matched[1]);
  const wxCode = matched[2] || "";
  log2(`wx poll status=${poll.status} errcode=${errCode} hasCode=${Boolean(wxCode)}`);
  if (poll.status === 408) return { status: 200, body: { code: 801, msg: "\u7B49\u5F85\u626B\u7801" }, cookie: [] };
  if (errCode === 408) return { status: 200, body: { code: 801, msg: "\u7B49\u5F85\u626B\u7801" }, cookie: [] };
  if (errCode === 404) return { status: 200, body: { code: 802, msg: "\u5DF2\u626B\u7801\uFF0C\u8BF7\u5728\u5FAE\u4FE1\u91CC\u786E\u8BA4" }, cookie: [] };
  if (errCode === 403) return { status: 200, body: { code: 803, msg: "\u5DF2\u53D6\u6D88\u6388\u6743" }, cookie: [] };
  if (errCode === 402) return { status: 200, body: { code: 800, msg: "\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F" }, cookie: [] };
  if (errCode !== 405 || !wxCode) {
    return { status: 200, body: { code: 801, msg: `\u7B49\u5F85\u626B\u7801\uFF08${errCode}\uFF09` }, cookie: [] };
  }
  const login = await requestCgi(
    "music.login.LoginServer",
    "Login",
    { code: wxCode, strAppid: "wx48db31d50e334801" },
    { guid, comm: { tmeLoginType: 1 } }
  );
  const credential = { ...credentialFromPayload(login.body, login.cookie), loginType: 1 };
  if (!credential.musickey || !credential.musicid) {
    return {
      status: 500,
      body: {
        code: 500,
        msg: "\u5FAE\u4FE1\u767B\u5F55\u54CD\u5E94\u7F3A\u5C11 musickey \u6216 uin",
        step: "wx_login",
        detail: { code: login.body?.code, bodyKeys: Object.keys(login.body || {}) }
      },
      cookie: login.cookie
    };
  }
  return {
    status: 200,
    body: {
      code: 200,
      uin: credential.musicid,
      musickey: credential.musickey,
      guid,
      loginType: 1,
      credential,
      raw: login.body
    },
    cookie: login.cookie
  };
}
function parseCookieMap2(value) {
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out = {};
      for (const [k, v] of Object.entries(parsed)) out[k] = String(v);
      return out;
    }
  } catch {
    const out = {};
    for (const part of value.split(";")) {
      const item = part.trim();
      const idx = item.indexOf("=");
      if (idx > 0) out[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
    }
    return out;
  }
  return {};
}
function log2(message) {
  try {
    console.debug(`[qq] ${message}`);
  } catch {
  }
}

// src/utils/url.ts
function toHttpsUrl(url) {
  const text = typeof url === "string" ? url.trim() : "";
  if (!text) return void 0;
  if (text.startsWith("//")) return `https:${text}`;
  if (text.startsWith("http://")) return `https://${text.slice("http://".length)}`;
  return text;
}

// src/modules/user/user_detail.ts
function parseVipFromIcons(icons) {
  for (const item of icons || []) {
    if (!item) continue;
    if (item.GreyURL && String(item.GreyURL).trim().length > 0) continue;
    const url = String(item.srcUrl || item.IconURL || "");
    const m = /(?:^|\/)(s?vip)(\d+)\.(?:png|webp)/i.exec(url);
    if (m) {
      return { vipStatus: "vip", vipTier: m[1].toLowerCase() === "svip" ? "svip" : "vip" };
    }
  }
  return { vipStatus: "nonVip" };
}
async function userDetail(query, request2) {
  const cookieObj = cookieToJson(query.cookie);
  const uin = query.uin?.toString() || cookieObj.uin || cookieObj.qqmusic_uin || cookieObj.musicid || cookieObj.wxuin || "0";
  const res = await request2(
    "music.UnifiedHomepage.UnifiedHomepageSrv",
    "GetHomepageHeader",
    { uin, IsQueryTabDetail: 1 },
    { uin, cookie: query.cookie, platform: "android" }
  );
  const data = res.body?.data || res.body || {};
  const info = data.Info || data.info || {};
  const base = info.BaseInfo || info.base_info || {};
  const icons = info.Icons || info.icons || [];
  const vip = parseVipFromIcons(Array.isArray(icons) ? icons : []);
  const detail = {
    nick: String(base.Name || base.name || "").trim(),
    // QQ 头像大量返回 http://（混合内容会被渲染层拦），统一升级 https
    avatarUrl: toHttpsUrl(base.BigAvatar || base.Avatar || base.avatar) ?? "",
    vipStatus: vip.vipStatus,
    vipTier: vip.vipTier
  };
  return {
    status: res.status,
    body: { code: 200, data: detail, raw: data },
    cookie: res.cookie
  };
}

// src/modules/login/login_status.ts
async function loginStatus(query, request2) {
  const cookieObj = cookieToJson(query.cookie);
  const cookieUin = cookieObj.uin || cookieObj.qqmusic_uin || cookieObj.musicid || cookieObj.wxuin || "";
  const hasKey = Boolean(cookieObj.qm_keyst || cookieObj.qqmusic_key || cookieObj.musickey);
  if (!cookieUin || !hasKey) {
    return { status: 200, body: { code: 200, isLogin: false, reason: !cookieUin ? "no-uin" : "no-key" }, cookie: [] };
  }
  let nickname = "";
  let avatarUrl = "";
  let vipStatus = "unknown";
  let vipTier;
  let uin = cookieUin;
  let source = "fallback";
  const detailRes = await userDetail({ uin: cookieUin, cookie: query.cookie }, request2);
  const detail = detailRes.body?.data;
  if (detail && detailRes.status === 200) {
    if (detail?.nick) {
      nickname = detail.nick;
      source = "homepage";
    }
    if (detail?.avatarUrl) avatarUrl = detail.avatarUrl;
    if (detail?.vipStatus && detail.vipStatus !== "unknown") {
      vipStatus = detail.vipStatus;
      vipTier = detail.vipTier;
    }
  }
  if (!nickname) {
    const res = await request2("music.UserInfo.userInfoServer", "GetLoginUserInfo", {}, {
      cookie: query.cookie,
      platform: "android"
    });
    const data = res.body || {};
    const user = data.user || data.userInfo || {};
    const apiUin = String(user.uin || user.encryptUin || "").trim();
    if (apiUin) uin = apiUin;
    if (user.nick || user.nickname) {
      nickname = String(user.nick || user.nickname);
      source = "userinfo";
    }
    if (!avatarUrl) avatarUrl = String(user.headurl || user.avatar || "");
  }
  const account = {
    uin,
    nickname: nickname || `QQ\u97F3\u4E50\u7528\u6237 ${uin.slice(-4)}`,
    avatarUrl,
    vipStatus,
    vipTier,
    source
  };
  return { status: 200, body: { code: 200, isLogin: true, account }, cookie: [] };
}

// src/modules/login/login_refresh.ts
function log3(message) {
  try {
    console.debug(`[qq:session] ${message}`);
  } catch {
  }
}
async function loginRefresh(_query, request2) {
  const cred = getCredential();
  if (!cred.musicid || !cred.musickey) {
    return { status: 400, body: { code: 400, msg: "\u7F3A\u5C11 uin \u6216 musickey\uFF0C\u65E0\u6CD5\u7EED\u671F" }, cookie: [] };
  }
  const loginType = cred.loginType || 2;
  const uinNumber = Number(cred.musicid) || 0;
  const qqLogin = {
    name: "qqlogin",
    run: () => request2(
      "QQConnectLogin.LoginServer",
      "QQLogin",
      { expired_in: 7776e3, musicid: uinNumber, musickey: cred.musickey },
      { platform: "android", comm: { tmeLoginType: 2 } }
    )
  };
  const refreshTokenFlow = {
    name: "login-refresh-token",
    run: () => request2(
      "music.login.LoginServer",
      "Login",
      {
        openid: cred.openid,
        access_token: cred.accessToken,
        refresh_token: cred.refreshToken,
        refresh_key: cred.refreshKey,
        musicid: uinNumber,
        str_musicid: cred.musicid,
        musickey: cred.musickey,
        loginMode: 2
      },
      { platform: "android", comm: { tmeLoginType: loginType } }
    )
  };
  const attempts = loginType === 2 ? [qqLogin, refreshTokenFlow] : [refreshTokenFlow, qqLogin];
  const diag = [];
  for (const attempt of attempts) {
    const res = await attempt.run();
    const next = { ...credentialFromPayload(res.body, res.cookie), loginType };
    const gotNewKey = Boolean(next.musickey) && next.musickey !== cred.musickey;
    diag.push({
      step: attempt.name,
      status: res.status,
      code: res.body?.code,
      hasKey: Boolean(next.musickey),
      changed: gotNewKey
    });
    if (gotNewKey && next.musicid) {
      log3(`\u7EED\u671F\u6210\u529F\uFF08${attempt.name}\uFF09`);
      return { status: 200, body: { code: 200, credential: next }, cookie: res.cookie };
    }
  }
  return {
    status: 500,
    body: { code: 500, msg: "\u4E24\u6761\u7EED\u671F\u8DEF\u5F84\u90FD\u6CA1\u6709\u8FD4\u56DE\u65B0\u7684 musickey", step: "refresh", detail: diag },
    cookie: []
  };
}

// src/modules/user/user_playlist.ts
async function userPlaylist(query, request2) {
  const uin = String(query.uin || "").trim();
  if (!uin) return { status: 400, body: { code: 400, msg: "\u7F3A\u5C11\u7528\u6237 ID" }, cookie: [] };
  const res = await request2(
    "music.musicasset.PlaylistBaseRead",
    "GetPlaylistByUin",
    { uin },
    { cookie: query.cookie, uin }
  );
  const raw = Array.isArray(res.body?.v_playlist) ? res.body.v_playlist : [];
  const playlists = raw.filter((p) => p && p.tid != null).map((p) => ({
    id: String(p.tid),
    name: String(p.dirName || ""),
    // 优先 picUrl（300px）：列表行只有 40px，bigpicUrl 是 600px 的白流量
    coverUrl: toHttpsUrl(p.picUrl || p.bigpicUrl) ?? "",
    trackCount: Number(p.songNum) || 0,
    liked: Number(p.opType) === 5
  }));
  return {
    status: res.status,
    body: { code: 200, playlists, total: Number(res.body?.total) || playlists.length },
    cookie: res.cookie
  };
}

// src/modules/playlist/playlist_tracks.ts
var TRACK_PAGE_SIZE = 300;
async function playlistTracks(query, request2) {
  const disstid = Number(query.id ?? query.disstid);
  if (!disstid) return { status: 400, body: { code: 400, msg: "\u7F3A\u5C11\u5408\u6CD5\u7684\u6B4C\u5355 ID" }, cookie: [] };
  const limit = Math.min(Math.max(Number(query.limit) || TRACK_PAGE_SIZE, 1), 1e3);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const res = await request2(
    "music.srfDissInfo.DissInfo",
    "CgiGetDiss",
    {
      disstid,
      dirid: 0,
      tag: 0,
      song_begin: offset,
      song_num: limit,
      userinfo: 0,
      orderlist: 1,
      onlysonglist: 1
    },
    { cookie: query.cookie }
  );
  const songs = Array.isArray(res.body?.songlist) ? res.body.songlist : [];
  const total = Number(res.body?.total_song_num) || songs.length;
  const hasMore = Boolean(res.body?.hasmore) && offset + songs.length < total;
  return {
    status: res.status,
    body: { code: 200, songs, total, hasMore: hasMore || offset + songs.length < total },
    cookie: res.cookie
  };
}

// src/modules/routes.ts
var routes = {
  "/search": search,
  "/search/hot": hotkey,
  "/search/suggest": suggest,
  "/song/url": songUrl,
  "/lyric": lyric,
  "/login/qq/create": qqQrCreate,
  "/login/qq/check": qqQrCheck,
  "/login/wx/create": wxQrCreate,
  "/login/wx/check": wxQrCheck,
  "/login/status": loginStatus,
  "/login/refresh": loginRefresh,
  "/user/detail": userDetail,
  "/user/playlist": userPlaylist,
  "/playlist/tracks": playlistTracks
};
async function resolveRequest(pathAndQuery) {
  const [path, queryString = ""] = pathAndQuery.split("?");
  const route = routes[path];
  if (!route) {
    return { status: 404, body: { code: 404, msg: `unknown route: ${path}` }, cookie: [] };
  }
  const query = {};
  for (const [k, v] of new URLSearchParams(queryString)) query[k] = v;
  if (!query.cookie) {
    const cookie = getCookieString();
    if (cookie) query.cookie = cookie;
  }
  if (!query.guid) query.guid = getDeviceGuid();
  try {
    return await route(query, request);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { status: 500, body: { code: 500, msg }, cookie: [] };
  }
}

// src/client/log.ts
var TAG = "[qq]";
function logWarn(message) {
  console.warn(`${TAG} ${message}`);
}
function errorText(err) {
  return String(err?.message ?? err);
}

// src/client/constants.ts
var PLUGIN_ID = "qq-music";

// src/client/mapper.ts
function coverUrl(albumMid, size = 300) {
  if (!albumMid) return "";
  return `https://y.gtimg.cn/music/photo_new/T002R${size}x${size}M000${albumMid}.jpg`;
}
function qualityList(file) {
  const list = [];
  if (!file) return list;
  if ((file.size_128mp3 ?? 0) > 0) list.push({ type: "Standard", size: file.size_128mp3 });
  if ((file.size_320mp3 ?? 0) > 0) list.push({ type: "HQ", size: file.size_320mp3 });
  if ((file.size_flac ?? 0) > 0) list.push({ type: "SQ", size: file.size_flac });
  if ((file.size_new?.[0] ?? 0) > 0) list.push({ type: "Master", size: file.size_new?.[0] });
  return list;
}
function toLPSong(raw, pluginId = PLUGIN_ID) {
  const mid = String(raw.mid ?? "");
  const albumMid = raw.album?.mid;
  const file = raw.file;
  return {
    id: mid,
    name: String(raw.name || raw.title || ""),
    album: {
      id: String(raw.album?.mid || raw.album?.id || ""),
      name: String(raw.album?.name || "")
    },
    singer: (raw.singer || []).map((s) => ({
      id: String(s?.mid || s?.id || ""),
      name: String(s?.name || "")
    })),
    duration: Number(raw.interval) || 0,
    pic: coverUrl(albumMid),
    supportQualities: qualityList(file),
    pluginId,
    // ---- 以下只给插件自己用（宿主会原样放进 song.meta 回传） ----
    /** 媒体 mid：取直链的 filename 用它，和歌曲 mid 不一定相同 */
    mediaMid: String(file?.media_mid || mid),
    albumMid: String(albumMid || ""),
    songType: Number(raw.songtype) || 0,
    file: {
      size128: file?.size_128mp3 ?? 0,
      size320: file?.size_320mp3 ?? 0,
      sizeFlac: file?.size_flac ?? 0,
      sizeMaster: file?.size_new?.[0] ?? 0,
      sizeTry: file?.size_try ?? 0
    },
    pay: {
      payPlay: raw.pay?.pay_play ?? 0,
      payDown: raw.pay?.pay_down ?? 0,
      payMonth: raw.pay?.pay_month ?? 0
    }
  };
}

// src/client/qrc.ts
var META_LINE = /^\[(ti|ar|al|by|offset|re|ve|length|kana|language):/i;
var QRC_LINE = /^\[(\d+),(\d+)\](.*)$/;
function unescapeXml(text) {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))).replace(/&amp;/g, "&");
}
function extractLyricContent(plain) {
  const key = 'LyricContent="';
  const start = plain.indexOf(key);
  if (start < 0) return null;
  const from = start + key.length;
  const end = plain.indexOf('"', from);
  if (end <= from) return null;
  return unescapeXml(plain.slice(from, end));
}
function stripKanaLines(text) {
  return String(text ?? "").split("\n").filter((line) => !/^\s*\[kana:/i.test(line)).join("\n");
}
function formatTimestamp(ms) {
  const total = Math.max(Math.round(ms), 0);
  const minutes = Math.floor(total / 6e4);
  const seconds = Math.floor(total % 6e4 / 1e3);
  const millis = total % 1e3;
  return `[${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}]`;
}
function parseWords(lineStart, body) {
  const raw = [];
  const re = /\((\d+),(-?\d+)\)/g;
  let lastEnd = 0;
  let m;
  while ((m = re.exec(body)) !== null) {
    const word = body.slice(lastEnd, m.index);
    lastEnd = m.index + m[0].length;
    if (!word) continue;
    raw.push({ start: Number(m[1]), duration: Number(m[2]), word });
  }
  if (raw.length === 0) return [];
  const looksRelative = raw[0].start + 200 < lineStart;
  if (!looksRelative) return raw;
  return raw.map((w) => ({ ...w, start: lineStart + w.start }));
}
function parseLyricPlain(plain) {
  const text = String(plain ?? "").replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  if (!text.trim()) return { lyric: "" };
  const content = extractLyricContent(text);
  if (content === null && /<LyricInfo|<QrcInfos|LyricContent=/.test(text)) return { lyric: "" };
  if (content !== null && !content.trim()) return { lyric: "" };
  const body = content ?? text;
  const meta = [];
  const lrcLines = [];
  const klyric = [];
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (META_LINE.test(line)) {
      meta.push(line);
      continue;
    }
    const m = QRC_LINE.exec(line);
    if (!m) continue;
    const start = Number(m[1]);
    const duration = Number(m[2]);
    const words = parseWords(start, m[3] ?? "");
    const lineText = words.map((w) => w.word).join("").trim();
    lrcLines.push(`${formatTimestamp(start)}${lineText}`);
    if (words.length > 0) {
      klyric.push({ start, duration, words });
    }
  }
  if (lrcLines.length === 0) {
    const plainText = body.split("\n").map((l) => l.trim()).filter((l) => l && !META_LINE.test(l)).join("\n");
    return { lyric: plainText };
  }
  const lyric2 = [...meta, ...lrcLines].join("\n");
  return klyric.length > 0 ? { lyric: lyric2, klyric } : { lyric: lyric2 };
}

// src/client/settings-store.ts
var STORAGE_KEY = "qq_settings";
var DEFAULTS = {
  allowTrial: true
};
var store2 = cachedValue(STORAGE_KEY);
function getSettings() {
  const raw = store2.get();
  const v = raw && typeof raw === "object" ? raw.allowTrial : void 0;
  return { allowTrial: typeof v === "boolean" ? v : DEFAULTS.allowTrial };
}

// src/client/contract-commands.ts
function assertOk(res, action) {
  if (res.status !== 200) {
    throw new Error(`${action}\u5931\u8D25\uFF1AHTTP ${res.status}`);
  }
  const code = Number(res.body?.code);
  if (code !== 200 && code !== 0) {
    throw new Error(`${action}\u5931\u8D25\uFF1A${res.body?.msg || res.body?.message || `\u9519\u8BEF\u7801 ${code}`}`);
  }
}
async function search2(keyword, options) {
  const kw = String(keyword ?? "").trim();
  if (!kw) return { songs: [], total: 0, isEnd: true };
  const page = Math.max(Number(options?.page) || 1, 1);
  const limit = Math.max(Number(options?.pageSize) || 20, 1);
  const res = await resolveRequest(
    `/search?keywords=${encodeURIComponent(kw)}&page=${page}&limit=${limit}`
  );
  assertOk(res, "\u641C\u7D22");
  const rawSongs = Array.isArray(res.body?.songs) ? res.body.songs : [];
  const songs = rawSongs.filter((s) => s && typeof s.mid === "string" && s.mid.length > 0).map((s) => toLPSong(s));
  const total = Number(res.body?.total) || songs.length;
  const isEnd = typeof res.body?.isEnd === "boolean" ? res.body.isEnd : page * limit >= total;
  return { songs, total, isEnd };
}
async function searchSuggest(keyword) {
  const kw = String(keyword ?? "").trim();
  if (!kw) return { items: [] };
  const res = await resolveRequest(`/search/suggest?keywords=${encodeURIComponent(kw)}`);
  if (res.status !== 200) return { items: [] };
  const items = Array.isArray(res.body?.items) ? res.body.items.map(String) : [];
  return { items };
}
async function hotSearch() {
  const res = await resolveRequest("/search/hot");
  if (res.status !== 200) return { items: [] };
  const items = Array.isArray(res.body?.items) ? res.body.items.map(String) : [];
  return { items };
}
var QUALITIES = ["Standard", "HQ", "SQ", "Hi-Res", "Master"];
async function getSongLink(song, options) {
  const mid = typeof song?.id === "string" ? song.id.trim() : "";
  try {
    if (!mid) throw new Error("\u7F3A\u5C11\u6B4C\u66F2 mid\uFF0C\u65E0\u6CD5\u83B7\u53D6\u64AD\u653E\u94FE\u63A5");
    const meta = song;
    const mediaMid = meta.mediaMid || mid;
    const file = meta.file || {};
    const tiers = [];
    if ((file.size128 ?? 0) > 0) tiers.push("128");
    if ((file.size320 ?? 0) > 0) tiers.push("320");
    if ((file.sizeFlac ?? 0) > 0) tiers.push("flac");
    if ((file.sizeMaster ?? 0) > 0) tiers.push("master");
    if (tiers.length === 0) tiers.push("128");
    const requested = options?.quality && QUALITIES.includes(options.quality) ? options.quality : "Standard";
    const base = `/song/url?mid=${encodeURIComponent(mid)}&mediaMid=${encodeURIComponent(mediaMid)}`;
    const res = await resolveRequest(`${base}&tiers=${tiers.join(",")}`);
    assertOk(res, "\u83B7\u53D6\u64AD\u653E\u94FE\u63A5");
    const urls = res.body?.urls || {};
    if (Object.keys(urls).length > 0) return urls;
    if (getSettings().allowTrial) {
      const trialRes = await resolveRequest(`${base}&tiers=try`);
      const trialUrl = trialRes.body?.urls?.Standard;
      if (typeof trialUrl === "string" && trialUrl) {
        return { Standard: trialUrl };
      }
    }
    const supported = Array.isArray(song?.supportQualities) ? song.supportQualities : [];
    if (!isLogin()) {
      throw new Error(
        supported.length > 0 ? "\u8BE5\u6B4C\u66F2\u9700\u8981\u767B\u5F55 QQ \u97F3\u4E50\u540E\u624D\u80FD\u64AD\u653E\uFF08\u672A\u767B\u5F55\u65F6\u53EA\u6709\u90E8\u5206\u514D\u8D39\u6B4C\u66F2\u53EF\u7528\uFF09" : "\u672A\u767B\u5F55 QQ \u97F3\u4E50\uFF0C\u6682\u65E0\u53EF\u7528\u97F3\u6E90"
      );
    }
    if ((meta.pay?.payPlay ?? 0) > 0) throw new Error("\u8BE5\u6B4C\u66F2\u9700\u8981 QQ \u97F3\u4E50\u4F1A\u5458\u6743\u9650\u624D\u80FD\u64AD\u653E");
    throw new Error("\u8BE5\u6B4C\u66F2\u6682\u65E0\u53EF\u7528\u97F3\u6E90\uFF08\u53EF\u80FD\u5DF2\u4E0B\u67B6\u6216\u65E0\u7248\u6743\uFF09");
  } catch (err) {
    logWarn(
      `\u83B7\u53D6\u6B4C\u66F2\u94FE\u63A5\u5931\u8D25\uFF1Aid=${mid || "(\u7A7A)"} \u540D\u79F0=${song?.name || "(\u672A\u77E5)"}\uFF0C${errorText(err)}`
    );
    throw err;
  }
}
async function getSongLyric(song) {
  const mid = typeof song?.id === "string" ? song.id.trim() : "";
  if (!mid) throw new Error("\u7F3A\u5C11\u6B4C\u66F2 mid\uFF0C\u65E0\u6CD5\u83B7\u53D6\u6B4C\u8BCD");
  const encoded = encodeURIComponent(mid);
  const lrcRes = await resolveRequest(`/lyric?mid=${encoded}&qrc=0&roma=1`);
  assertOk(lrcRes, "\u83B7\u53D6\u6B4C\u8BCD");
  const result = { lyric: String(lrcRes.body?.lyric ?? "") };
  const trans = stripKanaLines(String(lrcRes.body?.tlyric ?? "")).trim();
  if (trans) result.tlyric = trans;
  const romaRaw = String(lrcRes.body?.rlyric ?? "");
  if (romaRaw.trim()) {
    const romaParsed = parseLyricPlain(romaRaw);
    const romaText = romaParsed.lyric || romaRaw;
    if (romaText.trim()) result.rlyric = romaText;
  }
  const qrcRes = await resolveRequest(`/lyric?mid=${encoded}&qrc=1`);
  if (qrcRes.status === 200) {
    const parsed = parseLyricPlain(String(qrcRes.body?.lyric ?? ""));
    if (parsed.klyric && parsed.klyric.length > 0) result.klyric = parsed.klyric;
    if (!result.lyric.trim() && parsed.lyric) result.lyric = parsed.lyric;
  }
  return result;
}

// src/index.ts
async function setup(ctx) {
  await initStorage(ctx.sdk.storage);
  ctx.registerCommand(
    "search",
    (args = {}) => search2(String(args.keyword ?? ""), { page: args.page, pageSize: args.pageSize })
  );
  ctx.registerCommand("searchSuggest", (args = {}) => searchSuggest(String(args.keyword ?? "")));
  ctx.registerCommand("hotSearch", () => hotSearch());
  ctx.registerCommand("getSongLink", async (args = {}) => {
    try {
      return await getSongLink(args.meta, {
        quality: args.quality
      });
    } catch (err) {
      ctx.logger.warn("getSongLink:", String(err instanceof Error ? err.message : err));
      return null;
    }
  });
  ctx.registerCommand(
    "getSongLyric",
    (args = {}) => getSongLyric(args.meta)
  );
  return {
    async dispose() {
      await flushStorage();
    }
  };
}
export {
  setup
};

import { encodeMfaField, parseLoginExpiry, parseQrMfa, sendVerifyCode, validateVerifyCode } from '../src/api.ts'
import { assert } from './harness.mjs'

export const name = 'mfa/parse'

export async function run() {
    assert(encodeMfaField('22') === '3737', `type 混淆错：${encodeMfaField('22')}`)
    assert(encodeMfaField('133505') === '343636303530', `验证码混淆错：${encodeMfaField('133505')}`)
    assert(encodeMfaField('012345') === '353437363130', `含 0 的验证码混淆错：${encodeMfaField('012345')}`)
    const decision = {
        account_flow: 'verify',
        error_code: 2046,
        description: '为保障你的账号安全，请完成验证',
        encrypt_uid: 'ENC-UID-123',
        user_data: { mobile: '138****5678' },
        verify_ways: [{ verify_way: 'mobile_sms_verify' }, { verify_way: 'slide_verify', enabled: false }],
        std_verify_flow_id: 'flow-1',
        std_verify_scene: 'qr_connect',
        std_verify_template: 'tpl',
        std_verify_token: 'tok-1',
        std_verify_type: '7',
        biz_params: '{"a":"b"}',
    }
    const mfa = parseQrMfa(decision, 2046)
    assert(mfa.required === true, '应识别为二次验证')
    assert(mfa.smsAvailable === true, '含 mobile_sms_verify 应可用短信验证')
    assert(mfa.encryptUid === 'ENC-UID-123', `encrypt_uid 解析错：${mfa.encryptUid}`)
    assert(mfa.mobile === '138****5678', `mobile 解析错：${mfa.mobile}`)
    assert(
        mfa.verifyWays.includes('mobile_sms_verify') && mfa.verifyWays.includes('slide_verify'),
        `verifyWays 解析错：${mfa.verifyWays.join(',')}`,
    )
    for (const key of ['std_verify_flow_id', 'std_verify_scene', 'std_verify_template', 'std_verify_token', 'std_verify_type']) {
        assert(typeof mfa.verifyParams[key] === 'string' && mfa.verifyParams[key].length > 0, `verifyParams 缺 ${key}`)
    }
    assert(!('a' in mfa.verifyParams), 'verifyParams 不应收白名单外字段')

    const onlySlide = parseQrMfa(
        { account_flow: 'verify', error_code: 2046, encrypt_uid: 'x', verify_ways: [{ verify_way: 'slide_verify' }] },
        2046,
    )
    assert(onlySlide.required === true && onlySlide.smsAvailable === false, '只有滑块验证时不应允许短信')

    const normal = parseQrMfa({ status: 'new', error_code: 0 }, 0)
    assert(normal.required === false && normal.smsAvailable === false, '正常响应不应判为二次验证')

    const nested = parseQrMfa(
        {
            account_flow: 'verify',
            error_code: 2046,
            encrypt_uid: 'u2',
            extra: 'std_verify_flow_id=f2&std_verify_scene=s2',
            pay: '{"verify_way":"mobile_sms_verify"}',
        },
        2046,
    )
    assert(nested.verifyParams.std_verify_flow_id === 'f2', `嵌套查询串 verifyParams 解析失败：${JSON.stringify(nested.verifyParams)}`)
    assert(nested.smsAvailable === true, '嵌套 JSON 里的 verify_way 应能被识别')

    const flowOnly = parseQrMfa({ account_flow: 'verify', encrypt_uid: 'u3', verify_ways: [{ verify_way: 'mobile_sms_verify' }] }, 0)
    assert(flowOnly.required === true && flowOnly.smsAvailable === true, 'account_flow=verify 应触发二次验证')

    // 验证方式各自带 std_verify_* 时：短信参数必须取 mobile_sms_verify 那一项的，不能被其它方式覆盖
    const perWay = parseQrMfa(
        {
            account_flow: 'verify',
            error_code: 2046,
            encrypt_uid: 'u4',
            verify_ticket: 'ticket-4',
            url: 'https://example.com/verify.js',
            verify_ways: [
                { verify_way: 'mobile_sms_verify', mobile: '187******98', std_verify_token: 'sms-token', std_verify_flow_id: 'sms-flow' },
                { verify_way: 'pwd_verify', std_verify_token: 'pwd-token', std_verify_flow_id: 'pwd-flow' },
            ],
        },
        2046,
    )
    assert(perWay.verifyParams.std_verify_token === 'sms-token', `方式级参数应取短信方式：${JSON.stringify(perWay.verifyParams)}`)
    assert(perWay.verifyParams.std_verify_flow_id === 'sms-flow', '方式级 flow_id 取错')
    assert(perWay.mobile === '187******98', `方式级 mobile 取错：${perWay.mobile}`)
    assert(perWay.verifyTicket === 'ticket-4', 'verify_ticket 未收集')
    assert(perWay.decisionUrl === 'https://example.com/verify.js', 'decisionUrl 未收集')
    assert(perWay.rawJson.includes('mobile_sms_verify'), 'rawJson 未保留原始决策')

    // 请求体单测：短信验证码与 type 必须按组件规则混淆，mix_mode=1，校验成功后带出 ticket
    const smsMfa = parseQrMfa(
        {
            account_flow: 'verify',
            error_code: 2046,
            encrypt_uid: 'ENC',
            verify_ways: [
                {
                    verify_way: 'mobile_sms_verify',
                    act_type: '22',
                    mobile: '187******98',
                    std_verify_token: 'sms-token',
                    std_verify_flow_id: 'sms-flow',
                    std_verify_scene: 'account_login',
                    std_verify_template: 'ato',
                    std_verify_type: 'MFA',
                    std_verify_way: '',
                },
            ],
        },
        2046,
    )
    assert(smsMfa.actType === '22', `act_type 解析错：${smsMfa.actType}`)
    const bodies = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (_url, init) => {
        bodies.push(new URLSearchParams(String(init?.body ?? '')))
        return new Response(JSON.stringify({ message: 'success', data: { ticket: 'tk-1', mobile: '187******98' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        })
    }
    try {
        const attempt = { device: { deviceId: '1', installId: '2' }, msToken: 'ms', portraitId: 'p' }
        const sendRes = await sendVerifyCode(attempt, 'passport_csrf_token=csrf1', smsMfa, 'trace-1')
        const valRes = await validateVerifyCode(attempt, 'passport_csrf_token=csrf1', smsMfa, '133505', 'trace-2')
        assert(sendRes.ok && valRes.ok && valRes.ticket === 'tk-1', `请求体单测应成功：${JSON.stringify(valRes)}`)
    } finally {
        globalThis.fetch = originalFetch
    }
    const [sendBody, valBody] = bodies
    assert(sendBody.get('type') === '3737', `发码 type 混淆错：${sendBody.get('type')}`)
    assert(sendBody.get('mix_mode') === '1', `发码 mix_mode 错：${sendBody.get('mix_mode')}`)
    assert(valBody.get('type') === '3737', `校验 type 混淆错：${valBody.get('type')}`)
    assert(valBody.get('code') === '343636303530', `校验 code 混淆错：${valBody.get('code')}`)
    assert(valBody.get('mix_mode') === '1', `校验 mix_mode 错：${valBody.get('mix_mode')}`)
    assert(valBody.get('std_verify_way') === 'mobile_sms_verify', `校验 std_verify_way 错：${valBody.get('std_verify_way')}`)
    assert(valBody.get('std_verify_token') === 'sms-token', '校验未带上方式级 std_verify_token')

    const exp = parseLoginExpiry(
        'sessionid=x; sid_guard=abc%7C1700000000%7C2592000%7CMon%2C+01-Jan-2024+00%3A00%3A00+GMT; uid_tt=u',
    )
    assert(exp && exp.expiresAt === 1702592000 && exp.ttlSeconds === 2592000, `sid_guard 解析错：${JSON.stringify(exp)}`)
    assert(parseLoginExpiry('sessionid=x') === null, '缺 sid_guard 应返回 null')
    assert(parseLoginExpiry('sid_guard=bad') === null, '坏 sid_guard 应返回 null')

    return `ways=${mfa.verifyWays.join('+')} params=${Object.keys(mfa.verifyParams).length} nested=${nested.smsAvailable} code=${valBody.get('code')} sidExp=${exp.expiresAt}`
}

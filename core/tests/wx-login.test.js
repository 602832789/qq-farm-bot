const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { WxLoginService } = require('../dist/services/wx-login/service');

test('WeChat confirm fetches user info and uses nick_name for the session nickname', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    const responses = [
        '{}',
        JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } } }),
        JSON.stringify({ code: 0, nick_name: 'wechat-nickname', head_img_url: 'https://example.test/avatar.jpg' }),
    ];

    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        const body = responses.shift();
        assert.notEqual(body, undefined);
        return {
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => Buffer.from(body),
        };
    };

    try {
        const session = {
            cookies: new Map([
                ['openid', 'openid-value'],
                ['accesstoken', 'access-token-value'],
                ['refreshtoken', 'refresh-token-value'],
            ]),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };

        await new WxLoginService().confirm(session);

        assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
            '/pc_yyb/pcyyb_oauth',
            '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth',
            '/pc_yyb/pcyyb_get_user_info',
        ]);
        assert.equal(session.nickname, 'wechat-nickname');
        const infoHeaders = calls[2].init.headers;
        const timestamp = infoHeaders.get('Ual-Access-Timestamp');
        const nonce = infoHeaders.get('Ual-Access-Nonce');
        assert.equal(infoHeaders.get('Ual-Access-Access-Token'), 'access-token-value');
        assert.equal(infoHeaders.get('Ual-Access-Openid'), 'openid-value');
        assert.equal(
            infoHeaders.get('Ual-Access-Signature'),
            crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex'),
        );
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});

test('OAuth 回调保持 GET + login_type 在 query：POST 会让 login_type 被忽略', async () => {
    // 实测矩阵（2026-12-11）：
    //   GET  ?login_type=WX             → 403 {"code":-107,"msg":"RC_NO_AUTH_ERR"}
    //   POST ?login_type=WX             → 200 {"code":-109,"msg":"RC_PARAMS_INVALID"}
    //   GET/POST ?login_type=<非WX>     → 200 -109（兜底码，连不传都一样）
    //   POST body{"login_type":"WX"}    → 403 -107
    // 也就是说：POST + query 会把 login_type 整个忽略掉，请求根本没进微信授权分支。
    // 早期把「403 变 200」当成修好了是误判，这里钉住正确的形态：GET + query。
    // 真实 code 拿不到，只能靠 mock 断言「方法 + 参数位置」。
    const originalFetch = globalThis.fetch;
    const calls = [];
    const responses = [
        JSON.stringify({
            code: 0,
            user_info: {
                openid: 'openid-from-body',
                access_token: 'accesstoken-from-body',
                refresh_token: 'refreshtoken-from-body',
                expires_in: 7200,
            },
        }),
        JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: ['login-buffer'] } } } }),
        JSON.stringify({ code: 0, nick_name: 'nick' }),
    ];

    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        const body = responses.shift();
        assert.notEqual(body, undefined);
        return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(body) };
    };

    try {
        // 关键：cookies 故意留空。回调凭据必须能从响应体 user_info 里取出来，
        // 否则「回调其实成功了」会被误报成授权失败。
        const session = { cookies: new Map(), uuid: 'uuid', oauthCode: 'oauth-code' };
        await new WxLoginService().confirm(session);

        const callbackCall = calls[0];
        const callbackUrl = new URL(callbackCall.url);
        assert.equal(callbackUrl.pathname, '/pc_yyb/pcyyb_oauth');
        // 不显式传 method 时 request() 默认 GET。
        assert.ok(
            callbackCall.init.method === undefined || callbackCall.init.method === 'GET',
            `OAuth 回调必须用 GET，实际 ${String(callbackCall.init.method)}：POST + query 会让 login_type 被忽略`,
        );
        assert.equal(callbackUrl.searchParams.get('login_type'), 'WX', 'login_type 必须放 query');
        assert.equal(callbackUrl.searchParams.get('code'), 'oauth-code');
        assert.equal(callbackCall.init.body, undefined, 'body 必须为空，带 body 会落进需要已激活 guid 的分支');

        // cookie 为空时从响应体回落取凭据。
        assert.equal(session.openid, 'openid-from-body');
        assert.equal(session.accesstoken, 'accesstoken-from-body');
        assert.equal(session.refreshtoken, 'refreshtoken-from-body');
        assert.equal(session.expires_in, 7200);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});

test('OAuth 回调业务错误原样上报：-107（鉴权层拒绝）与 -109（参数无效）不能混成「授权失败」', async () => {
    const originalFetch = globalThis.fetch;
    const cases = [
        { status: 403, payload: { code: -107, msg: 'RC_NO_AUTH_ERR' } },
        { status: 200, payload: { code: -109, msg: 'RC_PARAMS_INVALID' } },
    ];
    try {
        for (const item of cases) {
            globalThis.fetch = async () => ({
                status: item.status,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from(JSON.stringify(item.payload)),
            });
            const session = { cookies: new Map(), uuid: 'uuid', oauthCode: 'oauth-code' };
            await assert.rejects(
                () => new WxLoginService().confirm(session),
                new RegExp(`code=${item.payload.code}`),
                `业务码 ${item.payload.code} 必须原样出现在错误里，否则排查时看不到真实原因`,
            );
        }
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});

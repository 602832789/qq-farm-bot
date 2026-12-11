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

test('OAuth 回调必须走 POST 且参数放 query：GET 会被 UAL 拦成 403 RC_NO_AUTH_ERR', async () => {
    // 线上实测（2026-12）：pcyyb_oauth 的 UAL 接入层按「请求体里的 login_type」
    // 挑鉴权分支 —— body 里有 login_type:WX 就走微信授权分支并要有效 cookie；
    // GET 没有 body 时回退去读 query，于是同样落进那条分支，两条路都返回
    // 403 {"code":-107,"msg":"RC_NO_AUTH_ERR"}。POST + query + 空 body 才能过鉴权层。
    // 这个契约只能靠 mock 断言「方法 + 参数位置」来钉住，真实 code 拿不到。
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
        assert.equal(new URL(callbackCall.url).pathname, '/pc_yyb/pcyyb_oauth');
        assert.equal(callbackCall.init.method, 'POST', 'OAuth 回调必须用 POST，GET 会被 UAL 拦成 403');
        const callbackUrl = new URL(callbackCall.url);
        assert.equal(callbackUrl.searchParams.get('login_type'), 'WX', 'login_type 必须放 query');
        assert.equal(callbackUrl.searchParams.get('code'), 'oauth-code');
        assert.equal(callbackCall.init.body, undefined, 'body 必须为空，带 body 会落进微信授权分支');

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

/**
 * 守护：应用宝 guid 激活（WebSocket PING/PONG）机制本身。
 *
 * 这套机制的价值不在「能不能连上线上地址」（那个随时可能变），而在于
 * 握手协议实现是否正确：guid 格式、PING 负载形状、PONG 判定、失败归类。
 * 本地起一个同协议的 WS 服务端逐条断言，不依赖外网。
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { WebSocketServer } = require('ws');

const { createGuid, isValidGuid, registerAppStoreGuid } = require('../dist/services/wx-login/guid-registration');

const SUBSCRIBE_PATH = '/pc_yyb/subscribe';

/** 起一个最小的「应用宝网关」：只在收到合法 PING 时回 PONG。 */
function startFakeGateway({ replyPong = true } = {}) {
    const server = http.createServer((_req, res) => {
        res.writeHead(400, { 'content-type': 'text/plain' });
        res.end('Bad Request');
    });
    // autoPong 默认开启，服务端会自动回 PONG —— 那样 replyPong:false 的用例
    // 就永远测不出超时。这里关掉，让 PONG 只由下面的 'ping' 处理函数决定。
    const wss = new WebSocketServer({ noServer: true, autoPong: false });
    const received = [];
    server.on('upgrade', (req, socket, head) => {
        if (req.url !== SUBSCRIBE_PATH) {
            socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
            socket.destroy();
            return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
    wss.on('connection', (ws) => {
        ws.on('ping', (data) => {
            received.push(data.toString('utf8'));
            if (!replyPong) return;
            let parsed = null;
            try { parsed = JSON.parse(data.toString('utf8')); } catch { /* 非法负载不回 pong */ }
            if (!parsed || typeof parsed.guid !== 'string' || parsed.type !== 2) return;
            ws.pong(data);
        });
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({
                url: `ws://127.0.0.1:${port}${SUBSCRIBE_PATH}`,
                received,
                close: () => new Promise((done) => { wss.close(); server.close(done); }),
            });
        });
    });
}

test('createGuid 产出 32 位小写十六进制', () => {
    for (let i = 0; i < 50; i++) {
        const guid = createGuid();
        assert.match(guid, /^[0-9a-f]{32}$/, `guid 格式不对: ${guid}`);
        assert.equal(guid.length, 32);
        assert.equal(isValidGuid(guid), true);
    }
});

test('isValidGuid 拒绝非法格式', () => {
    assert.equal(isValidGuid(''), false);
    assert.equal(isValidGuid('web'), false);
    assert.equal(isValidGuid('A'.repeat(32)), false, '大写必须拒绝');
    assert.equal(isValidGuid('a'.repeat(31)), false, '长度不足必须拒绝');
    assert.equal(isValidGuid('a'.repeat(33)), false, '长度超出必须拒绝');
    assert.equal(isValidGuid('g'.repeat(32)), false, '非 hex 必须拒绝');
    assert.equal(isValidGuid(null), false);
    assert.equal(isValidGuid(undefined), false);
    assert.equal(isValidGuid(123), false);
});

test('registerAppStoreGuid 完成 PING/PONG 握手，负载形状严格', async () => {
    const gateway = await startFakeGateway();
    try {
        const guid = createGuid();
        const result = await registerAppStoreGuid(gateway.url, guid);

        assert.equal(result.guid, guid);
        // 服务端原样回显负载，所以 pong 里能看到客户端发出去的形状。
        assert.equal(
            gateway.received[0],
            `{"guid":"${guid}","type":2}`,
            'PING 负载必须严格为 {"guid":"<guid>","type":2}',
        );
        assert.equal(result.pong, `{"guid":"${guid}","type":2}`);
    } finally {
        await gateway.close();
    }
});

test('收到 PONG 即判激活成功（不校验负载内容）', async () => {
    const gateway = await startFakeGateway();
    try {
        const guid = createGuid();
        const result = await registerAppStoreGuid(gateway.url, guid);
        assert.equal(result.guid, guid);
        assert.equal(typeof result.pong, 'string');
    } finally {
        await gateway.close();
    }
});

test('服务端不回 PONG 时超时，错误可归类为 did not receive pong', async () => {
    const gateway = await startFakeGateway({ replyPong: false });
    try {
        const guid = createGuid();
        await assert.rejects(
            () => registerAppStoreGuid(gateway.url, guid, { timeoutMs: 800 }),
            /WeChat client GUID registration did not receive pong/,
        );
    } finally {
        await gateway.close();
    }
});

test('路径不存在时错误可归类为 rejected', async () => {
    const gateway = await startFakeGateway();
    try {
        const guid = createGuid();
        const wrongUrl = gateway.url.replace(SUBSCRIBE_PATH, '/pc_yyb/not-exists');
        await assert.rejects(
            () => registerAppStoreGuid(wrongUrl, guid, { timeoutMs: 3000 }),
            /WeChat client GUID registration (rejected|failed|did not receive pong)/,
        );
    } finally {
        await gateway.close();
    }
});

test('连不上时错误可归类为 failed', async () => {
    const guid = createGuid();
    await assert.rejects(
        () => registerAppStoreGuid('ws://127.0.0.1:1/pc_yyb/subscribe', guid, { timeoutMs: 1500 }),
        /WeChat client GUID registration failed/,
    );
});

test('非法 guid 直接拒绝，不发请求', async () => {
    await assert.rejects(
        () => registerAppStoreGuid('ws://127.0.0.1:1/pc_yyb/subscribe', 'web'),
        /invalid guid/,
    );
    await assert.rejects(
        () => registerAppStoreGuid('ws://127.0.0.1:1/pc_yyb/subscribe', 'A'.repeat(32)),
        /invalid guid/,
    );
});

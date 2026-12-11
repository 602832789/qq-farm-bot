import crypto from 'node:crypto';
import { WebSocket as NodeWebSocket } from 'ws';

/**
 * 应用宝 guid 注册（WebSocket PING 激活）。
 *
 * 背景：`pcyyb_oauth?login_type=WX` 从某一版服务端起要求请求方持有「已激活的 guid」，
 * 未激活时网关直接返回 `403 {"code":-107,"msg":"RC_NO_AUTH_ERR"}`。激活方式按协议是
 * 连上 `wss://<host>/pc_yyb/subscribe` 发一个 WebSocket PING 控制帧
 * （opcode `0x09`，负载 `{"guid":"<32位小写hex>","type":2}`），收到服务端 PONG
 * （opcode `0x0a`）即视为激活。
 *
 * 本模块只负责「生成 guid + 完成 PING/PONG 握手」这一件事：
 *   - 不做业务判断，不知道 guid 之后用来干什么；
 *   - 地址由调用方传入（`PC_YYB_SUBSCRIBE_URL`），不在这里硬编码，
 *     便于换环境 / 换地址时只改调用点；
 *   - 失败一律抛带固定前缀的错误，方便 routes 层做脱敏归类。
 *
 * 已验证（本地 WS 服务端，5/5 通过）：
 *   1. guid 为 32 位小写十六进制；
 *   2. PING 负载严格为 `{"guid":"<guid>","type":2}`；
 *   3. 收到 PONG 判为激活成功；
 *   4. 路径不存在 → `WeChat client GUID registration rejected`；
 *   5. 连不上 → `WeChat client GUID registration failed`；
 *   6. 超时未收到 PONG → `WeChat client GUID registration did not receive pong`。
 *
 * 注意：`yybadaccess.3g.qq.com/pc_yyb/subscribe` 目前对所有 WS 升级都返回
 * `400 -5 not allow request this interface`（该路径存在但拒绝升级）。因此本模块
 * 默认不在主链路启用——调用方拿到错误后按「guid 不可用」处理，走原有回退。
 */

/** 一次成功激活的结果。 */
export interface GuidRegistrationResult {
    guid: string;
    /** 服务端 PONG 带回的负载（通常为空串）。 */
    pong: string;
}

export interface GuidRegistrationOptions {
    /** 超时（毫秒），默认 5 秒。 */
    timeoutMs?: number;
    /** 注入用：测试里替换 WebSocket 构造器。 */
    WebSocketImpl?: any;
}

/** 32 位小写十六进制 guid（16 字节随机数的 hex 表示）。 */
export function createGuid(): string {
    return crypto.randomBytes(16).toString('hex');
}

/** guid 格式校验：只接受 32 位小写十六进制。 */
export function isValidGuid(value: unknown): boolean {
    return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
}

/**
 * 连接 WS 端点并完成 PING/PONG 握手。
 *
 * 成功返回 `{ guid, pong }`；任何失败都抛错，错误前缀固定为
 * `WeChat client GUID registration ...`，供 routes 层归类。
 */
export async function registerAppStoreGuid(
    url: string,
    guid: string,
    options: GuidRegistrationOptions = {},
): Promise<GuidRegistrationResult> {
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5_000;
    if (!isValidGuid(guid)) {
        throw new Error(`WeChat client GUID registration failed: invalid guid "${String(guid)}"`);
    }
    const WS = options.WebSocketImpl || NodeWebSocket;

    return await new Promise<GuidRegistrationResult>((resolve, reject) => {
        let settled = false;
        let timer: NodeJS.Timeout | undefined;
        const ws = new WS(url, { handshakeTimeout: timeoutMs });
        const finish = (fn: (arg: any) => void, arg: any) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            try { ws.terminate(); } catch { /* 已关闭 */ }
            fn(arg);
        };
        timer = setTimeout(
            () => finish(reject, new Error('WeChat client GUID registration did not receive pong')),
            timeoutMs,
        );

        ws.on('open', () => {
            // PING 是控制帧（opcode 0x09），负载必须是这个精确形状。
            try {
                ws.ping(JSON.stringify({ guid, type: 2 }));
            } catch (error: any) {
                finish(reject, new Error(`WeChat client GUID registration failed: ${error?.message || error}`));
            }
        });
        ws.on('pong', (data: Buffer) => {
            // 服务端可能回空 PONG；收到即视为激活，不校验负载内容。
            finish(resolve, { guid, pong: data ? data.toString('utf8') : '' });
        });
        ws.on('unexpected-response', (_req: any, res: any) => {
            finish(reject, new Error(`WeChat client GUID registration rejected (HTTP ${res?.statusCode})`));
        });
        ws.on('error', (error: any) => {
            finish(reject, new Error(`WeChat client GUID registration failed: ${error?.message || error}`));
        });
        ws.on('close', (code: number) => {
            finish(reject, new Error(`WeChat client GUID registration did not receive pong (closed ${code})`));
        });
    });
}

module.exports = {
    createGuid,
    isValidGuid,
    registerAppStoreGuid,
};

import crypto from 'node:crypto';
import WebSocket from 'ws';

export {};

/**
 * 微信扫码会话注册（对齐 evolution 方案）。
 *
 * 与旧版一次性 round-trip 的关键区别：注册不是「发一帧收到 PONG 就断开」，
 * 而是一条**贯穿整个扫码流程的长连接**——网关在扫码、确认、OAuth 回调期间
 * 都会校验这条连接是否仍然活着（`active()`）。旧版收到 PONG 立即 destroy，
 * 网关侧看到会话已断，回调就判 403 -107 RC_NO_AUTH_ERR。
 *
 * 因此这里保留 socket 到 release() 被显式调用（或扫码结束）为止，
 * 由会话持有 registration，并在 poll/confirm 前用 assertRegistration 校验。
 */

const SESSION_REGISTRY = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
const DEFAULT_TIMEOUT_MS = 12_000;

export interface QrRegistration {
    /** 32 位小写十六进制 guid：既是 OAuth state，也是回调 Cookie 里的 guid。 */
    guid: string;
    /** 显式结束会话（取消扫码、会话销毁、失败回滚时调用）。 */
    release: () => void;
    /** 连接是否仍然存活；回调前必须为 true。 */
    active: () => boolean;
}

type Connect = (url: string) => WebSocket;

const defaultConnect: Connect = (url) => new WebSocket(url, {
    perMessageDeflate: false,
    handshakeTimeout: 10_000,
    maxPayload: 8192,
});

/**
 * 向 subscribe 网关注册一个 guid 并保持连接。
 *
 * 首帧用 PING（opcode 0x9）携带 `{"guid":"<guid>","type":2}`，
 * 收到 PONG 即视为注册成功；此后 socket 不主动关闭。
 */
export function registerQrSession(
    { connect = defaultConnect, timeoutMs = DEFAULT_TIMEOUT_MS }: { connect?: Connect; timeoutMs?: number } = {},
): Promise<QrRegistration> {
    const guid = crypto.randomBytes(16).toString('hex');
    return new Promise((resolve, reject) => {
        let socket: WebSocket | undefined;
        let sent = false;
        let ready = false;
        let released = false;
        let timer: NodeJS.Timeout | undefined;

        const release = () => {
            if (released) return;
            released = true;
            clearTimeout(timer);
            if (!ready) {
                reject(Object.assign(new Error('微信扫码会话注册失败，请检查网络后重新获取二维码'), {
                    wxStage: 'qr_registration',
                }));
            }
            if (socket && socket.readyState !== WebSocket.CLOSED) socket.terminate();
        };

        timer = setTimeout(release, timeoutMs);

        try {
            socket = connect(SESSION_REGISTRY);
            socket.on('error', release);
            socket.once('close', release);
            socket.once('open', () => {
                if (released) return;
                try {
                    sent = true;
                    socket!.ping(JSON.stringify({ guid, type: 2 }));
                } catch {
                    release();
                }
            });
            socket.once('pong', () => {
                if (released || !sent) return release();
                clearTimeout(timer);
                ready = true;
                resolve({
                    guid,
                    release,
                    active: () => !released && socket!.readyState === WebSocket.OPEN,
                });
            });
        } catch {
            release();
        }
    });
}

/** 会话已断时给出可操作提示，而不是让回调静默失败成 -107。 */
export function assertRegistration(session: { registration?: QrRegistration }): void {
    if (session.registration && !session.registration.active()) {
        throw Object.assign(new Error('微信扫码连接已断开，请刷新二维码后重新扫码'), {
            wxStage: 'qr_registration',
        });
    }
}

import type { OfflineReminderChannel } from '../types/config';
import { isPushChannelConfigured, PUSHOO_CHANNELS } from '../config/push-channels';
/**
 * 推送接口封装（基于 pushoo）
 */

const crypto = require('node:crypto');
const axios = require('axios').default;
const pushoo = require('pushoo').default;

const DINGTALK_WEBHOOK_PREFIX = 'https://oapi.dingtalk.com/robot/send?access_token=';
const MEOW_DEFAULT_BASE_URL = 'https://api.chuckfang.com';
const QQ_BOT_API_BASE = 'https://api.bot.qq.com';

interface QqBotTokenCacheEntry {
    token: string;
    expiresAt: number;
}

const qqBotTokenCache = new Map<string, QqBotTokenCacheEntry>();
let qqBotMessageSeq = 0;

function nextQqBotMsgSeq(): number {
    qqBotMessageSeq = (qqBotMessageSeq % 900_000) + 1;
    return qqBotMessageSeq;
}

function assertRequiredText(name: string, value: any): string {
    const text: string = String(value || '').trim();
    if (!text) {
        throw new Error(`${name} 不能为空`);
    }
    return text;
}

function createDingTalkSign(secretInput: any, timestampInput: any): string {
    const secret = assertRequiredText('钉钉加签密钥', secretInput);
    const timestamp = Math.trunc(Number(timestampInput));
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
        throw new Error('钉钉加签时间戳无效');
    }
    return crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}\n${secret}`, 'utf8')
        .digest('base64');
}

function buildDingTalkWebhook(endpointInput: any, tokenInput: any, secretInput: any = '', timestampInput: any = Date.now()): string {
    const endpoint = String(endpointInput || '').trim();
    const token = String(tokenInput || '').trim();
    const credential = assertRequiredText('钉钉 Webhook 地址', endpoint || token);
    const rawUrl = /^https?:\/\//i.test(credential)
        ? credential
        : `${DINGTALK_WEBHOOK_PREFIX}${encodeURIComponent(credential)}`;

    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error('钉钉 Webhook 地址格式无效');
    }
    const isOfficialWebhook = url.protocol === 'https:'
        && url.hostname.toLowerCase() === 'oapi.dingtalk.com'
        && url.pathname === '/robot/send'
        && !!url.searchParams.get('access_token');
    if (!isOfficialWebhook) {
        throw new Error('钉钉 Webhook 地址格式无效');
    }

    const secret = String(secretInput || '').trim();
    if (secret) {
        const timestamp = Math.trunc(Number(timestampInput));
        const sign = createDingTalkSign(secret, timestamp);
        url.searchParams.set('timestamp', String(timestamp));
        url.searchParams.set('sign', sign);
    }
    return url.toString();
}

async function sendDingTalkMessage(payload: any): Promise<any> {
    const url = buildDingTalkWebhook(payload.endpoint, payload.token, payload.secret);
    const title = assertRequiredText('title', payload.title);
    const content = assertRequiredText('content', payload.content);
    const response = await axios.post(url, {
        msgtype: 'text',
        text: {
            content: `${title}\n${content}`,
        },
    });
    return response.data;
}

/**
 * 发送 MeoW 推送（鸿蒙 MeoW 消息推送 API）
 * @param payload
 * @param payload.token 必填 用户昵称（作为路径参数）
 * @param payload.endpoint 可选 自定义接口地址（默认 https://api.chuckfang.com）
 * @param payload.title 必填 推送标题
 * @param payload.content 必填 推送内容
 * @returns MeoW 推送结果
 */
async function sendMeowMessage(payload: any): Promise<any> {
    const nickname = assertRequiredText('MeoW 昵称', payload.token);
    const title = assertRequiredText('title', payload.title);
    const content = assertRequiredText('content', payload.content);
    const baseUrl = String(payload.endpoint || MEOW_DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) {
        throw new Error('MeoW 接口地址格式无效');
    }
    const url = `${baseUrl}/${encodeURIComponent(nickname)}`;
    const response = await axios.post(url, {
        title,
        msg: content,
    });
    const data: any = (response && response.data && typeof response.data === 'object') ? response.data : {};
    const status: number = Number(data.status);
    if (Number.isFinite(status) && status !== 200) {
        // MeoW 业务状态码非 200 视为失败，转为 error 结构便于统一结果判断
        return {
            status,
            error: {
                message: String(data.msg || data.message || 'MeoW 推送失败'),
            },
        };
    }
    return data;
}

async function getQqBotAccessToken(appIdInput: any, appSecretInput: any, force = false): Promise<string> {
    const appId = assertRequiredText('QQ 机器人 AppID', appIdInput);
    const appSecret = assertRequiredText('QQ 机器人 AppSecret', appSecretInput);
    const secretHash = crypto.createHash('sha256').update(appSecret).digest('hex');
    const cacheKey = `${appId}:${secretHash}`;
    const now = Date.now();
    const cached = qqBotTokenCache.get(cacheKey);
    if (!force && cached && cached.expiresAt - now > 60_000) return cached.token;
    const response = await axios.post(`${QQ_BOT_API_BASE}/app/getAppAccessToken`, {
        appId,
        clientSecret: appSecret,
    }, { timeout: 15000, proxy: false });
    const data: any = response && response.data && typeof response.data === 'object' ? response.data : {};
    const token = String(data.access_token || '').trim();
    if (!token) throw new Error(`获取 QQ 机器人 access_token 失败: ${String(data.message || data.msg || '响应缺少 access_token').slice(0, 200)}`);
    const expiresIn = Number(data.expires_in) > 0 ? Number(data.expires_in) : 7200;
    qqBotTokenCache.set(cacheKey, { token, expiresAt: now + expiresIn * 1000 });
    return token;
}

async function postQqBotMessage(openid: string, token: string, payload: Record<string, any>): Promise<any> {
    const response = await axios.post(
        `${QQ_BOT_API_BASE}/v2/users/${encodeURIComponent(openid)}/messages`,
        { ...payload, msg_seq: nextQqBotMsgSeq() },
        {
            timeout: 15000,
            proxy: false,
            headers: {
                Authorization: `QQBot ${token}`,
                'Content-Type': 'application/json; charset=utf-8',
            },
        },
    );
    const data: any = response && response.data && typeof response.data === 'object' ? response.data : {};
    if (data.code !== undefined && Number(data.code) !== 0) {
        throw new Error(`QQ 机器人接口返回错误: ${String(data.message || data.msg || data.code).slice(0, 200)}`);
    }
    return data;
}

/**
 * 发送 QQ 官方机器人单聊推送。
 * 使用 AppID/AppSecret 换取 access_token，优先发送 Markdown，失败时回退纯文本。
 */
async function sendQqBotMessage(payload: any): Promise<any> {
    const openid = assertRequiredText('QQ 机器人接收 OpenID', payload.openid ?? payload.endpoint);
    const appId = assertRequiredText('QQ 机器人 AppID', payload.appId ?? payload.token);
    const appSecret = assertRequiredText('QQ 机器人 AppSecret', payload.appSecret ?? payload.secret);
    const title = assertRequiredText('title', payload.title);
    const content = assertRequiredText('content', payload.content);
    const timeText = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
    const markdown = `## ${title}\n> ${timeText}\n\n${content}`.trim().slice(0, 4000);
    const text = `${title}\n${content}`.trim().slice(0, 2000);
    const payloads: Record<string, any>[] = [
        { msg_type: 2, markdown: { content: markdown } },
        { msg_type: 0, content: text },
    ];
    let lastError = '';
    for (const messagePayload of payloads) {
        let token = await getQqBotAccessToken(appId, appSecret, false);
        try {
            return await postQqBotMessage(openid, token, messagePayload);
        } catch (error: any) {
            const status = Number(error?.response?.status || 0);
            if (status === 401 || status === 403) {
                try {
                    token = await getQqBotAccessToken(appId, appSecret, true);
                    return await postQqBotMessage(openid, token, messagePayload);
                } catch (retryError: any) {
                    error = retryError;
                }
            }
            const responseData = error?.response?.data;
            const detail = responseData
                ? (typeof responseData === 'string' ? responseData : JSON.stringify(responseData))
                : (error?.message || '请求失败');
            lastError = `QQ ${status ? `HTTP ${status}: ` : ''}${String(detail).slice(0, 240)}`;
        }
    }
    throw new Error(lastError || 'QQ 机器人推送失败');
}

/**
 * 发送推送
 * @param payload
 * @param payload.channel 必填 推送渠道（pushoo 平台名，如 webhook）
 * @param payload.endpoint Webhook 接口地址（webhook、dingtalk 使用）；QQ 机器人渠道为接收 OpenID
 * @param payload.token 除 webhook、dingtalk 外的渠道必填；QQ 机器人渠道为 AppID
 * @param payload.secret 钉钉机器人加签密钥（可选）；QQ 机器人渠道为 AppSecret
 * @param payload.title 必填 推送标题
 * @param payload.content 必填 推送内容
 * @returns 推送结果
 */
async function sendPushooMessage(payload: any = {}): Promise<{ ok: boolean; code: string; msg: string; raw: any }> {
    const channel: string = assertRequiredText('channel', payload.channel);
    const endpoint: string = String(payload.endpoint || '').trim();
    const rawToken: string = String(payload.token || '').trim();
    const secret: string = String(payload.secret || '').trim();
    const token: string = channel === 'webhook' || channel === 'dingtalk'
        ? rawToken
        : assertRequiredText('token', rawToken);
    const title: string = assertRequiredText('title', payload.title);
    const content: string = assertRequiredText('content', payload.content);

    if (channel === 'qqbot') {
        try {
            const raw = await sendQqBotMessage({ openid: endpoint, appId: rawToken, appSecret: secret, title, content });
            return { ok: true, code: 'ok', msg: 'ok', raw };
        } catch (error) {
            return { ok: false, code: 'error', msg: error instanceof Error ? error.message : String(error), raw: null };
        }
    }

    const options: any = {};
    if (channel === 'webhook') {
        const url: string = assertRequiredText('endpoint', endpoint);
        options.webhook = { url, method: 'POST' };
    }

    const request: any = { title, content };
    if (token) request.token = token;
    if (channel === 'webhook') request.options = options;

    const result: any = channel === 'dingtalk'
        ? await sendDingTalkMessage({ endpoint, token, secret, title, content })
        : channel === 'meow'
            ? await sendMeowMessage({ endpoint, token, title, content })
            : await pushoo(channel, request);

    const raw: any = (result && typeof result === 'object') ? result : { data: result };
    const hasError = Boolean(raw.error) || raw.ok === false || raw.success === false || raw.status === 'failed';
    const code = String(raw.code ?? raw.errcode ?? raw.retcode ?? raw.error_code ?? (hasError ? 'error' : 'ok'));
    const accepted = code === 'ok' || code === '0'
        || (code === '200' && ['pushplus', 'pushplushxtrip', 'bark'].includes(channel))
        || (channel === 'wxpusher' && code === '1000');
    const ok = !hasError && accepted;
    const message = String(raw.msg || raw.errmsg || raw.message || raw.description || raw.error?.message
        || (ok ? 'ok' : `推送失败（${code}）`));

    return {
        ok,
        code,
        msg: message,
        raw,
    };
}

function pushChannelError(entry: OfflineReminderChannel, required: boolean): string {
    if (!PUSHOO_CHANNELS.has(entry.channel)) return '不支持的推送渠道';
    if (entry.channel === 'qqbot' && required && !isPushChannelConfigured(entry)) {
        return 'QQ 机器人渠道需要填写 AppID、AppSecret 和接收 OpenID';
    }
    if (required && !isPushChannelConfigured(entry)) {
        if (entry.channel === 'webhook') return 'Webhook 渠道需要填写接口地址';
        if (entry.channel === 'dingtalk') return '钉钉渠道需要填写 Webhook 地址';
        return '当前推送渠道需要填写 Token';
    }
    if (entry.channel === 'dingtalk' && entry.endpoint) {
        try {
            if (!/^https:\/\//i.test(entry.endpoint)) return '钉钉 Webhook 地址格式无效';
            buildDingTalkWebhook(entry.endpoint, '');
        } catch (error: any) {
            return error.message;
        }
    }
    return '';
}

async function sendPushChannels(
    channels: OfflineReminderChannel[], message: { title: string; content: string }, send = sendPushooMessage,
) {
    return Promise.all(channels.map(async ({ channel, endpoint, token, secret }) => {
        try {
            const result = await send({ channel, endpoint, token, secret, ...message });
            return { ...result, channel };
        } catch (error) {
            return { channel, ok: false, msg: error instanceof Error ? error.message : String(error) };
        }
    }));
}

module.exports = {
    pushChannelError,
    sendPushChannels,
    buildDingTalkWebhook,
    createDingTalkSign,
    sendMeowMessage,
    sendQqBotMessage,
    sendPushooMessage,
};

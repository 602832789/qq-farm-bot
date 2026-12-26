export {};
/**
 * 当日事件日志（移植自 evolution `services/daily-events.js`）。
 *
 * 重要事件一条条记流水（带时间/级别/摘要），只保留当天；与 winston 运行日志互补：
 * 那个是全量排查用，这个是给人看的「今天发生了什么」。
 * 落盘 `<data>/daily-events-<accountId>.json`，跨日自动清空。
 *
 * 与 evolution 的差异：
 * - 不依赖 operation-quote / evolution-issue-inbox / business-state；
 * - 自动化动作改为从 3007 自己的运行日志 meta.event 识别（observeAutomationLog）。
 */
const fs = require('node:fs');
const path = require('node:path');
const { getDataFile } = require('../config/runtime-paths');

const MAX_EVENTS = 500;

const accounts = new Map<string, { date: string, events: any[] }>();

/** 自动化动作分类（与前端 AUTOMATION_CATEGORY_LABELS 对齐）。 */
const AUTOMATION_CATEGORIES = new Set(['farm', 'task', 'rewards', 'warehouse', 'fertilizer', 'land', 'shop', 'friend', 'activity', 'ranch', 'login']);

/**
 * 3007 运行日志事件 → 自动化动作分类。
 * 只记录「已确认执行」的动作，查询/跳过类事件不进当日事件。
 */
const ACTION_CATEGORIES: Record<string, string> = {
    // 农场
    '收获作物': 'farm', '施肥后收获作物': 'farm', '种植种子': 'farm', '铲除植物': 'farm', '2x2催熟': 'farm',
    // 任务 / 奖励
    '领取任务': 'task', '每日任务': 'task', '领取活跃奖励': 'task', '图鉴奖励': 'task', 'illustrated_claim': 'task',
    '自动领取奖励': 'rewards', '领取同气连枝礼包': 'rewards', '同气连枝礼包': 'rewards', 'charity_settlement_gift_open': 'rewards',
    'ranch_daily_share': 'rewards', 'ranch_task_claim': 'rewards',
    // 化肥
    '施肥': 'fertilizer', '多季节施肥': 'fertilizer', '开启化肥礼包': 'fertilizer', '购买化肥': 'fertilizer', 'fertilizer_refill': 'fertilizer',
    // 土地
    '解锁土地': 'land', '升级土地': 'land',
    // 出售 / 商城
    '收获后出售': 'warehouse', '偷菜后出售': 'warehouse',
    '神秘商人自动购买': 'shop', '稀有商店自动购买': 'shop', '自动购买未点亮种子': 'shop',
    // 好友
    '照顾好友': 'friend', '放置黄金虫': 'friend',
    // 活动 / 牧场
    'activity_automation': 'activity', '节令日历自动': 'activity', '宠物旅行自动': 'activity', '川蜀纪行自动': 'activity', '牧歌初启自动任务': 'activity',
    'ranch_automation': 'ranch', 'ranch_friend': 'ranch', 'ranch_feed': 'ranch',
};

/** 结果字段为这些值时视为未执行，不记录。 */
const NEGATIVE_RESULTS = new Set(['fail', 'failed', 'error', 'skip', 'skipped', 'timeout']);

function todayKey(): string {
    const d = new Date(Date.now() + 8 * 3600 * 1000); // 北京时间跨日
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function filePath(accountId: string): string {
    const safeId = String(accountId || 'default').replace(/[^\w-]/g, '_').slice(0, 80) || 'default';
    return getDataFile(`daily-events-${safeId}.json`);
}

function persist(accountId: string, state: { date: string, events: any[] }): void {
    try {
        const p = filePath(accountId);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, JSON.stringify(state, null, 2));
    } catch { /* 落盘失败只丢历史，不影响主流程 */ }
}

function load(accountId: string): { date: string, events: any[] } {
    const key = String(accountId || 'default');
    const state = accounts.get(key);
    if (state && state.date === todayKey()) return state;
    try {
        const raw = JSON.parse(fs.readFileSync(filePath(key), 'utf8'));
        if (raw && raw.date === todayKey() && Array.isArray(raw.events)) {
            const restored = { date: raw.date, events: raw.events.slice(-MAX_EVENTS) };
            accounts.set(key, restored);
            return restored;
        }
    } catch { /* 无文件或损坏 → 新的一天 */ }
    const fresh = { date: todayKey(), events: [] };
    accounts.set(key, fresh);
    persist(key, fresh);
    return fresh;
}

/**
 * 记录一条当日事件
 * @param accountId 账号 id
 * @param level info | warn | error
 * @param type 事件类型（kickout/slowdown/harvest_failed/...）
 * @param message 人话摘要
 */
function recordEvent(accountId: string, level: string, type: string, message: string): void {
    const state = load(accountId);
    const last = state.events[state.events.length - 1];
    const entry: any = {
        at: Date.now(),
        level: level === 'warn' || level === 'error' ? level : 'info',
        type: String(type || 'event').slice(0, 40),
        message: String(message || '').slice(0, 300),
    };
    // 同类型同文案 30 秒内去重（防同错误刷屏）
    if (last && last.type === entry.type && last.message === entry.message
        && entry.at - last.at < 30_000) {
        last.count = (last.count || 1) + 1;
        last.at = entry.at;
    } else {
        state.events.push(entry);
        if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
    }
    persist(String(accountId || 'default'), state);
}

/** 自动化动作：带分类，前端按分类筛选。 */
function recordAutomationEvent(accountId: string, category: string, message: string, level: string = 'info'): boolean {
    if (!AUTOMATION_CATEGORIES.has(category)) return false;
    const state = load(accountId);
    const last = state.events[state.events.length - 1];
    const type = `auto_${category}`;
    const entry: any = {
        id: cryptoRandomId(),
        at: Date.now(),
        level: level === 'warn' || level === 'error' ? level : 'info',
        type,
        category,
        message: String(message || '').slice(0, 300),
    };
    if (last && last.type === entry.type && last.message === entry.message
        && entry.at - last.at < 30_000) {
        last.count = (last.count || 1) + 1;
        last.at = entry.at;
    } else {
        state.events.push(entry);
        if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
    }
    persist(String(accountId || 'default'), state);
    return true;
}

function cryptoRandomId(): string {
    try {
        return require('node:crypto').randomUUID();
    } catch {
        return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
    }
}

/**
 * 从 3007 运行日志里识别已确认的自动化动作并记入当日事件。
 * 在 worker 的 setLogHook 里对每条日志调用；失败不能影响原日志。
 */
function observeAutomationLog(accountId: string, tag: string, msg: string, isWarn: boolean, meta: any = {}): boolean {
    try {
        const event = String(meta?.event || '');
        const category = ACTION_CATEGORIES[event];
        if (!category) return false;
        const result = String(meta?.result || 'ok').toLowerCase();
        if (NEGATIVE_RESULTS.has(result) || isWarn) return false;
        if (meta?.logKind === 'query' || meta?.replayed === true) return false;
        return recordAutomationEvent(accountId, category, redactExternalText(String(msg || '')).slice(0, 280));
    } catch {
        return false;
    }
}

function getTodayEvents(accountId: string): any[] {
    return load(accountId).events.slice();
}

/** Worker 不在（被踢/断线）时读它退出前已落盘的当日事件。 */
function readPersistedTodayEvents(accountId: string): any[] {
    try {
        const raw = JSON.parse(fs.readFileSync(filePath(accountId), 'utf8'));
        if (raw && raw.date === todayKey() && Array.isArray(raw.events)) {
            return raw.events.slice(-MAX_EVENTS);
        }
    } catch { /* 无文件 */ }
    return [];
}

/** 去掉 URL、凭据与账号标识，用于可分享文本。 */
function redactExternalText(value: string): string {
    return String(value || '')
        .replace(/https?:\/\/\S+/gi, '[URL]')
        .replace(/\b(gid|openid|uin|wxid)\s*[:=：]\s*[\w-]+/gi, '$1=[IDENTIFIER]')
        .replace(/([?&](?:code|token|ticket|password)=)[^&\s]+/gi, '$1[REDACTED]');
}

function sanitizeShareableMessage(event: any): string {
    const type = String(event && event.type || 'event').slice(0, 40);
    let message = redactExternalText(String(event && event.message || ''));
    // 偷菜事件的旧记录直接包含好友昵称；即使昵称尚未进入本机 denylist，也不能外发。
    if (type === 'steal' && message.startsWith('偷取 ')) {
        const countMatch = message.match(/\s(\d+) 个/u);
        if (countMatch && Number.isInteger(countMatch.index)) {
            const suffix = message.slice(countMatch.index + countMatch[0].length);
            message = `偷取 好友 ${countMatch[1]} 个${suffix}`;
        }
    }
    return message
        .replace(/\b[\w.%+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 500);
}

/** 诊断偷菜问题时保留好友昵称，但凭据、网络地址和账号标识仍必须脱敏。 */
function sanitizeStealDiagnosticText(value: unknown): string {
    return redactExternalText(String(value || ''))
        .replace(/\b[\w.%+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 500);
}

function sanitizeFriendName(value: unknown): string {
    const name = String(value || '').trim();
    if (!name || /^GID\s*[:=：]/i.test(name)) return '未知好友';
    return sanitizeStealDiagnosticText(name).slice(0, 80) || '未知好友';
}

function formatShareableTime(timestamp: number): string {
    const date = new Date((Number(timestamp) || 0) + 8 * 3600 * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} `
        + `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +08:00`;
}

/** 构造可交给他人排查的脱敏文本，不包含账号 ID/名称或好友昵称。 */
function buildShareableDailyEventLog(events: any[], options: { date?: string } = {}): string {
    const date = String(options.date || todayKey());
    const rows = (Array.isArray(events) ? events : []).slice(-MAX_EVENTS).map((event) => {
        const level = event && (event.level === 'warn' || event.level === 'error') ? event.level : 'info';
        const type = String(event && event.type || 'event').replace(/[^\w-]/g, '').slice(0, 40) || 'event';
        const count = Math.max(1, Number(event && event.count) || 1);
        const repeat = count > 1 ? ` ×${count}` : '';
        return `[${formatShareableTime(event && event.at)}] [${level}] [${type}] ${sanitizeShareableMessage(event)}${repeat}`;
    });
    return [
        'QQ Farm Bot 今日事件（已脱敏）',
        `日期：${date}（北京时间）`,
        '说明：不包含账号标识、好友昵称、凭据、Token、Webhook、网址或本机地址。',
        '',
        ...(rows.length > 0 ? rows : ['今天没有记录到事件。']),
        '',
    ].join('\n');
}

/** 构造专用偷菜诊断日志：只包含本账号偷菜和别人偷本账号两类事件。 */
function buildStealDailyEventLog(events: any[], interactRecords: any[], options: { date?: string, incomingAvailable?: boolean } = {}): string {
    const date = String(options.date || todayKey());
    const incomingAvailable = options.incomingAvailable !== false;
    const rows: { at: number, direction: string, message: string, repeat: string }[] = [];

    for (const event of (Array.isArray(events) ? events : []).slice(-MAX_EVENTS)) {
        if (String(event && event.type || '') !== 'steal') continue;
        if (formatShareableTime(event && event.at).slice(0, 10) !== date) continue;
        const count = Math.max(1, Number(event && event.count) || 1);
        rows.push({
            at: Number(event && event.at) || 0,
            direction: '偷菜',
            message: sanitizeStealDiagnosticText(event && event.message),
            repeat: count > 1 ? ` ×${count}` : '',
        });
    }

    for (const record of Array.isArray(interactRecords) ? interactRecords : []) {
        if (Number(record && record.actionType) !== 1) continue;
        const at = Number(record && (record.serverTimeMs || Number(record.serverTimeSec) * 1000)) || 0;
        if (formatShareableTime(at).slice(0, 10) !== date) continue;
        const friendName = sanitizeFriendName(record && record.nick);
        const detail = sanitizeStealDiagnosticText(record && record.actionDetail) || '偷取作物';
        rows.push({ at, direction: '被偷', message: `${friendName} · ${detail}`, repeat: '' });
    }

    rows.sort((left, right) => left.at - right.at || left.direction.localeCompare(right.direction));
    const incomingStatus = incomingAvailable
        ? '被偷记录：已读取访客互动记录。'
        : '被偷记录：账号离线或接口暂不可用，本次只导出已有偷菜事件。';

    return [
        'QQ Farm Bot 偷菜/被偷事件日志',
        `日期：${date}（北京时间）`,
        '说明：仅包含偷菜与被偷事件；为便于排查会保留好友昵称，请谨慎分享。',
        '安全处理：不包含 GID、账号标识、凭据、Token、Webhook、网址或本机地址。',
        incomingStatus,
        '',
        ...(rows.length > 0
            ? rows.map(row => `[${formatShareableTime(row.at)}] [${row.direction}] ${row.message}${row.repeat}`)
            : ['今天没有记录到偷菜或被偷事件。']),
        '',
    ].join('\n');
}

/** 测试用 */
function resetForTest(): void {
    accounts.clear();
}

module.exports = {
    recordEvent,
    recordAutomationEvent,
    observeAutomationLog,
    getTodayEvents,
    readPersistedTodayEvents,
    buildShareableDailyEventLog,
    buildStealDailyEventLog,
    todayKey,
    redactExternalText,
    resetForTest,
    MAX_EVENTS,
    ACTION_CATEGORIES,
};

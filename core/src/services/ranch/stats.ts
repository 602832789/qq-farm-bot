export {};

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { getDataDir } = require('../../config/runtime-paths');
const { writeJsonFileAtomic } = require('../json-db');

/**
 * 牧场动作的当日计数。
 *
 * 牧场的动作全部走 operate()，这里只做「按天 + 按动作名」的累加，
 * 供牧场概览的「今日统计」展示。跨天自动归零，不做跨重启对齐 ——
 * 计数只是给人看的运营数据，不是结算依据。
 */

interface CurrencyDay {
    /** 当天首次观测到的余额：今日增减以此为基准。 */
    baseline: number;
    current: number;
}

interface DailyStats {
    date: string;
    actions: Record<string, number>;
    /** 金券 1007 / 松果 1008 / 便便 7002 的当日基线与最新余额。 */
    currencies?: Record<string, CurrencyDay>;
    /** 今日牧场收益（evolution 版口径）：只累加观测到的正向增加额。键：1007 金券 / 1008 松果 / 7002 便便 / 1102 牧场经验。 */
    earnings?: Record<string, string>;
}

/** 参与今日收益累计的资源。 */
const EARNING_KEYS = ['1007', '1008', '7002', '1102'] as const;
/** 进程内的牧场状态修订号：每次成功执行牧场动作 +1，前端据此决定是否自动刷新面板。 */
let ranchRevision = 0;

/** 今日收益快照：{ day, amounts, revision, yesterday? }。 */
interface DailyEarnings {
    day: string;
    amounts: Record<string, string>;
    revision: number;
    yesterday?: { day: string; amounts: Record<string, string>; revision: number } | null;
}
/** 跨天时保留上一份收益，供「昨日」展示。 */
let yesterdayEarnings: { day: string; amounts: Record<string, string>; revision: number } | null = null;
let earningsRevision = 0;

function accountId(): string {
    const id = process.env.FARM_ACCOUNT_ID;
    return id ? String(id) : '';
}

function dateKey(at = Date.now()): string {
    const d = new Date(at);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fileFor(id: string): string {
    const dir = path.join(getDataDir(), 'ranch-stats');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${createHash('sha256').update(id).digest('hex')}.json`);
}

function read(id: string): DailyStats {
    const empty: DailyStats = { date: dateKey(), actions: {}, currencies: {} };
    if (!id) return empty;
    try {
        const data = JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
        if (!data || typeof data !== 'object' || typeof data.actions !== 'object')
            return empty;
        if (data.date !== dateKey()) {
            // 跨天：把上一天的收益留作「昨日」展示，其余按新的一天归零。
            if (data.date === dateKey(Date.now() - 86400000) && data.earnings && typeof data.earnings === 'object')
                yesterdayEarnings = { day: data.date, amounts: { ...data.earnings }, revision: earningsRevision };
            return empty;
        }
        return {
            date: data.date,
            actions: { ...data.actions },
            currencies: data.currencies && typeof data.currencies === 'object' ? { ...data.currencies } : {},
            earnings: data.earnings && typeof data.earnings === 'object' ? { ...data.earnings } : {},
        };
    }
    catch {
        return empty;
    }
}

/** 牧场状态修订号：成功执行一次牧场动作 +1（手动与自动化都算）。 */
function bumpRanchRevision(): void {
    ranchRevision++;
}

function getRanchRevision(): number {
    return ranchRevision;
}

/**
 * 把一次观测到的正向增加额记入今日收益。
 * 与 evolution 版一致：只累加观测到的增加，不记减少；基线由调用方维护。
 */
function addEarning(data: DailyStats, key: string, gain: number): void {
    if (!(EARNING_KEYS as readonly string[]).includes(key) || !Number.isFinite(gain) || gain <= 0) return;
    data.earnings = data.earnings || {};
    data.earnings[key] = (BigInt(data.earnings[key] || '0') + BigInt(Math.floor(gain))).toString();
    earningsRevision++;
}

function creditEarning(key: string, gain: number): void {
    const id = accountId();
    if (!id || !(EARNING_KEYS as readonly string[]).includes(key) || !Number.isFinite(gain) || gain <= 0) return;
    const data = read(id);
    addEarning(data, key, gain);
    try {
        writeJsonFileAtomic(fileFor(id), data);
    }
    catch {
        // 统计失败不影响主流程
    }
}

function getDailyEarnings(): DailyEarnings {
    const id = accountId();
    const data = id ? read(id) : null;
    const amounts = Object.fromEntries(EARNING_KEYS.map(key => [key, String(data?.earnings?.[key] ?? '0')]));
    const previous = dateKey(Date.now() - 86400000);
    const yesterday = yesterdayEarnings?.day === previous ? yesterdayEarnings : null;
    return { day: data?.date || dateKey(), amounts, revision: earningsRevision, yesterday };
}


/** 记录一次成功执行的牧场动作。 */
function recordAction(action: string): void {
    const id = accountId();
    if (!id || !action) return;
    const data = read(id);
    data.actions[action] = (Number(data.actions[action]) || 0) + 1;
    try {
        writeJsonFileAtomic(fileFor(id), data);
    }
    catch {
        // 统计失败不影响主流程
    }
}

/** 内存里的最近一次余额指纹：没变就不写盘，避免每次拉快照都磨盘。 */
let lastCurrencyFingerprint = '';

/**
 * 本次运行（进程内）的余额基线：进程启动后第一次观测即定基线，
 * 之后只更新最新值。与农场首页资产卡的「本次」同口径 ——
 * 重启 / 重新登录后从新基线重新累计，不落盘、不跨天归零。
 */
const runBaseline: Record<string, number> = {};
const runCurrent: Record<string, number> = {};

/**
 * 记录资源余额（金券 1007 / 点券 1002 / 松果 1008 / 便便 7002）：
 * 当天第一次观测作为基线，之后每次快照更新最新值；
 * 概览页的「今日统计」用 current - baseline 展示今日增减，
 * 资产卡片的「本次」用 runBaseline / runCurrent 这一组。
 */
function recordCurrencies(balances: Record<string, number>): void {
    const id = accountId();
    if (!id) return;
    const entries = Object.entries(balances)
        .map(([key, value]) => [String(key), Number(value) || 0] as const)
        .filter(([, value]) => Number.isFinite(value));
    if (!entries.length) return;
    // 本次运行基线必须先于指纹去重落账：否则余额没变的那次快照之后，
    // 进程内基线可能永远停在上一次的值。
    for (const [key, value] of entries) {
        if (runBaseline[key] === undefined) runBaseline[key] = value;
        runCurrent[key] = value;
    }
    const fingerprint = entries.map(([key, value]) => `${key}:${value}`).join('|');
    if (fingerprint === lastCurrencyFingerprint) return;
    const data = read(id);
    data.currencies = data.currencies || {};
    for (const [key, value] of entries) {
        const day = data.currencies[key] || { baseline: value, current: value };
        // 今日收益只记正向增加（evolution 版口径），减少不计。
        addEarning(data, key, value - day.current);
        day.current = value;
        data.currencies[key] = day;
    }
    try {
        writeJsonFileAtomic(fileFor(id), data);
        lastCurrencyFingerprint = fingerprint;
    }
    catch {
        // 统计失败不影响主流程
    }
}

/**
 * 本次运行的资源增减：{ [id]: { baseline, current, delta } }。
 * 还没观测过的资源不会出现在结果里，前端据此隐藏「本次」行。
 */
function getRunCurrencies(): Record<string, { baseline: number; current: number; delta: number }> {
    const out: Record<string, { baseline: number; current: number; delta: number }> = {};
    for (const key of Object.keys(runCurrent)) {
        const baseline = runBaseline[key] ?? runCurrent[key];
        out[key] = { baseline, current: runCurrent[key], delta: runCurrent[key] - baseline };
    }
    return out;
}

/** 今日统计快照：{ date, actions, currencies }，当天没有记录时都是空对象。 */
function getToday(): DailyStats {
    return read(accountId());
}

/**
 * 本次运行的牧场经验基线：进程内首次观测起算，重启或换号后重新累计。
 * 升级预估的历史均值只用它，不用当日累计（同日重启会把速率放大几十倍）。
 */
let expRun: { id: string; baseline: number; current: number; startedAt: number } | null = null;

function recordExp(exp: number): void {
    const value = Number(exp);
    if (!Number.isFinite(value) || value < 0) return;
    const id = accountId();
    const now = Date.now();
    if (!expRun || expRun.id !== id) {
        expRun = { id, baseline: value, current: value, startedAt: now };
        return;
    }
    if (value > expRun.current)
        creditEarning('1102', value - expRun.current);
    expRun.current = Math.max(expRun.current, value);
}

function getExpRun(): { baseline: number; current: number; delta: number; elapsedSec: number } | null {
    if (!expRun) return null;
    const elapsedSec = Math.max(0, (Date.now() - expRun.startedAt) / 1000);
    return { baseline: expRun.baseline, current: expRun.current, delta: expRun.current - expRun.baseline, elapsedSec };
}

module.exports = { recordAction, recordCurrencies, getRunCurrencies, getToday, recordExp, getExpRun, getDailyEarnings, creditEarning, bumpRanchRevision, getRanchRevision };

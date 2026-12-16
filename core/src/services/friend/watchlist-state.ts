export {};

/**
 * 重点监控好友状态机：名单配置由主进程持久化，运行时暂停状态留在 Worker，
 * 通过 watchlist_state_sync 镜像回主进程。状态只影响普通基线巡查，不阻断用户
 * 明确指定的重点目标访问或成熟窗口观察。
 */
const { toNum } = require('../../utils/utils');
const { getWatchlistFriendGids, getWatchlistResetMeta } = require('../../models/store');

const STALE_ENTER_CODE = 1002002;
const STALE_ENTER_LIMIT = 3;
const rows = new Map<number, { trailingFailures: number; paused: boolean; pausedAt: number; appliedIntentOpSeq: number }>();
const epochs = new Map<number, number>();
let consumedOpSeq = 0;
let seeded = false;
let lastPush = '';

function postToMaster(payload: any): boolean {
    try {
        if (process.send) { process.send(payload); return true; }
        const { parentPort } = require('node:worker_threads');
        if (parentPort) { parentPort.postMessage(payload); return true; }
    } catch { /* 主进程退出时忽略，下一次状态变更重试 */ }
    return false;
}

function isConfigured(gid: number): boolean {
    return getWatchlistFriendGids(process.env.FARM_ACCOUNT_ID || '').some((item: any) => toNum(item) === gid);
}

function bumpEpoch(gid: number): number {
    const id = toNum(gid);
    if (!id) return 0;
    const next = (epochs.get(id) || 0) + 1;
    epochs.set(id, next);
    return next;
}

function rowFor(gid: number) {
    let row = rows.get(gid);
    if (!row) {
        row = { trailingFailures: 0, paused: false, pausedAt: 0, appliedIntentOpSeq: 0 };
        rows.set(gid, row);
    }
    return row;
}

function snapshot() {
    const out: Record<string, any> = {};
    for (const [gid, row] of rows) out[String(gid)] = { ...row };
    return { version: 1, consumedOpSeq, rows: out };
}

function pushState(): void {
    const state = snapshot();
    const serialized = JSON.stringify(state);
    if (serialized === lastPush) return;
    lastPush = postToMaster({ type: 'watchlist_state_sync', accountId: process.env.FARM_ACCOUNT_ID || '', state }) ? serialized : '';
}

export function seedWatchlistStateFromMirror(state: any): any {
    if (seeded) return snapshot();
    seeded = true;
    if (!state || typeof state !== 'object') return snapshot();
    for (const [rawGid, raw] of Object.entries(state.rows && typeof state.rows === 'object' ? state.rows : {})) {
        const gid = toNum(rawGid);
        if (!Number.isSafeInteger(gid) || gid <= 0 || !raw || typeof raw !== 'object') continue;
        const value: any = raw;
        const row = rowFor(gid);
        row.trailingFailures = Math.max(0, Math.min(STALE_ENTER_LIMIT, toNum(value.trailingFailures)));
        row.paused = value.paused === true;
        row.pausedAt = Math.max(0, toNum(value.pausedAt));
        row.appliedIntentOpSeq = Math.max(0, toNum(value.appliedIntentOpSeq));
    }
    consumedOpSeq = Math.max(0, toNum(state.consumedOpSeq));
    lastPush = '';
    return snapshot();
}

export function reconcileWatchlistIntents(): void {
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    const meta = getWatchlistResetMeta(accountId) || { opSeq: 0, intents: {} };
    let changed = false;
    for (const [rawGid, rawSeq] of Object.entries(meta.intents || {})) {
        const gid = toNum(rawGid);
        const seq = toNum(rawSeq);
        if (!gid || seq <= 0) continue;
        const row = rowFor(gid);
        if (seq <= row.appliedIntentOpSeq) continue;
        bumpEpoch(gid);
        row.trailingFailures = 0;
        row.paused = false;
        row.pausedAt = 0;
        row.appliedIntentOpSeq = seq;
        changed = true;
    }
    const configured = new Set(getWatchlistFriendGids(accountId).map(toNum));
    for (const gid of [...rows.keys()]) {
        if (!configured.has(gid)) { rows.delete(gid); bumpEpoch(gid); changed = true; }
    }
    const opSeq = toNum(meta.opSeq);
    if (opSeq > consumedOpSeq) { consumedOpSeq = opSeq; changed = true; }
    if (changed) pushState();
}

export function noteWatchlistEnterAttempt(gidInput: any): { gid: number; epoch: number } | null {
    const gid = toNum(gidInput);
    if (!gid || !isConfigured(gid)) return null;
    return { gid, epoch: bumpEpoch(gid) };
}

function consume(attempt: any): number {
    const gid = toNum(attempt?.gid);
    if (!gid || toNum(attempt?.epoch) !== epochs.get(gid)) return 0;
    bumpEpoch(gid);
    return gid;
}

export function applyWatchlistEnterSuccess(attempt: any): void {
    const gid = consume(attempt);
    if (!gid) return;
    const row = rows.get(gid);
    if (!row || (!row.paused && row.trailingFailures === 0)) return;
    row.trailingFailures = 0;
    row.paused = false;
    row.pausedAt = 0;
    pushState();
}

function errorCode(error: any): number {
    const candidates = [error?.code, error?.errorCode, error?.error_code, error?.details?.code, error?.data?.code, error?.response?.data?.code, error?.reply?.code];
    for (const candidate of candidates) {
        const code = Number(candidate);
        if (Number.isFinite(code) && code !== 0) return code;
    }
    return 0;
}

export function applyWatchlistEnterError(attempt: any, error: any): void {
    const gid = consume(attempt);
    if (!gid) return;
    const row = rowFor(gid);
    if (errorCode(error) !== STALE_ENTER_CODE) {
        if (row.trailingFailures > 0) { row.trailingFailures = 0; pushState(); }
        return;
    }
    row.trailingFailures += 1;
    if (!row.paused && row.trailingFailures >= STALE_ENTER_LIMIT) {
        row.paused = true;
        row.pausedAt = Date.now();
    }
    pushState();
}

export function isWatchlistPaused(gidInput: any): boolean {
    return rows.get(toNum(gidInput))?.paused === true;
}

export function getWatchlistStateSnapshot(): any { return snapshot(); }

export function resetWatchlistStateForTests(): void {
    rows.clear(); epochs.clear(); consumedOpSeq = 0; seeded = false; lastPush = '';
}

module.exports = {
    seedWatchlistStateFromMirror,
    reconcileWatchlistIntents,
    noteWatchlistEnterAttempt,
    applyWatchlistEnterSuccess,
    applyWatchlistEnterError,
    isWatchlistPaused,
    getWatchlistStateSnapshot,
    resetWatchlistStateForTests,
};

export {};

/**
 * 活动调度器生命周期管理器（活动级调度 + 盘查 + 销毁 / 恢复）。
 *
 * 背景：老的 activity-automation 是一个 5 分钟大循环，35+ 个操作共享 24 次预算，
 * 一轮里排在后面的奶茶 / 秋祈良愿经常整轮轮不到；某个活动持续失败也会把整轮拖慢，
 * 把其它活动的窗口错过。这里把「一个活动」变成一个独立的调度单元：
 *
 * 1. **按活动拆调度**：每个活动一条独立定时任务（`activity_sched_<key>`），
 *    独立开关判定、独立周期、独立预算、独立失败隔离。牧歌初启是 dedicated 调度，
 *    与「活动奖励巡检」完全分开，任何一侧结束/报错都不影响另一侧。
 * 2. **活动结束 / 下架自动盘查并销毁**：以 ActivityList 的本地窗口缓存为准，
 *    明确过期（endTime 已过）或未开始的，直接销毁该活动的调度任务并清理运行态
 *    （冷却记录、一次性事件唤醒），不留下一个每 5 分钟空转、还在给过期活动发请求的任务。
 * 3. **活动恢复 / 新周期自动重建**：状态从 retired 回到 running，或窗口的
 *    `beginTime/endTime` 变化（换期）时，自动重建调度器并重新排首跑。
 *
 * 安全阀：窗口缓存**没加载成功**时一律放行（判 running），绝不因为一次网络失败
 * 把全部活动调度器杀掉；只有「缓存已加载 + 该活动所有已知窗口都在区间外」才销毁。
 */
const { log, logFileOnly, getServerTimeSec, toNum } = require('../utils/utils');

/** 活动调度任务前缀；盘查时以此识别「属于本管理器」的任务。 */
const TASK_PREFIX = 'activity_sched_';
/** 低频盘查心跳：活动窗口缓存 5 分钟刷新，60 秒一次足够及时发现结束/恢复。 */
const HEARTBEAT_TASK = 'activity_audit_heartbeat';
const RECONCILE_INTERVAL_MS = 60 * 1000;
/** 新启动 / 恢复后的首跑延迟：错开登录瞬时并发，又不至于等满一个周期。 */
const RESUME_DELAY_MS = 5 * 1000;
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

type SchedulerStatus = 'running' | 'retired' | 'disabled' | 'pending' | 'unknown';

interface ActivitySchedulerDefinition {
    /** 唯一键，同时作为任务名后缀 */
    key: string;
    /** 面向用户的名称 */
    label: string;
    /** patrol=活动奖励巡检；dedicated=专属玩法调度（牧歌等） */
    kind: 'patrol' | 'dedicated';
    /** 关联的活动窗口 ID；为空表示不受活动窗口约束 */
    activityIds: string[];
    intervalMs?: number;
    /** 开关是否开启 */
    enabled: () => boolean;
    /** 会话是否就绪（未登录 / 切号中时先不重建） */
    isReady?: () => boolean;
    run: () => Promise<any>;
    /** 销毁时清理该活动的运行态（冷却、一次性唤醒、指纹等） */
    dispose?: () => void;
}

interface EntryVerdict {
    status: SchedulerStatus;
    reason: string;
    signature: string;
}

interface EntryState {
    status: SchedulerStatus;
    reason: string;
    signature: string;
    since: number;
    /** 上次看到的活动窗口签名对应的活动 ID（换期检测用） */
    windowSignature: string;
    rebuilds: number;
    destroys: number;
    lastRunAt: number;
    lastError: string;
}

const definitions = new Map<string, ActivitySchedulerDefinition>();
const states = new Map<string, EntryState>();

let builtinsLoaded = false;
let supervisor: any = null;
let activityChangedListener: (() => void) | null = null;
let lastReconcileReason = '';
let lastReconcileAt = 0;

function getAutomationSnapshot(): any {
    try {
        const store = require('../models/store');
        return store.getAutomation ? (store.getAutomation() || {}) : {};
    } catch {
        return {};
    }
}

function taskNameOf(key: string): string {
    return `${TASK_PREFIX}${key}`;
}

function isWindowOpen(window: any, nowSec: number): boolean {
    const begin = toNum(window?.beginTime);
    const end = toNum(window?.endTime);
    // 时间未知（服务端没给 begin/end）按开放处理，交给活动自身的状态守卫。
    if (begin <= 0 && end <= 0) return true;
    if (begin > 0 && nowSec < begin) return false;
    if (end > 0 && nowSec > end) return false;
    return true;
}

function isWindowEnded(window: any, nowSec: number): boolean {
    const end = toNum(window?.endTime);
    return end > 0 && nowSec > end;
}

function isWindowNotStarted(window: any, nowSec: number): boolean {
    const begin = toNum(window?.beginTime);
    return begin > 0 && nowSec < begin;
}

/**
 * 判定一个调度器当前应处的状态。
 *
 * 只做本地计算（读 ActivityList 缓存），不发任何请求。
 */
function evaluateDefinition(def: ActivitySchedulerDefinition): EntryVerdict {
    if (!def.enabled()) {
        return { status: 'disabled', reason: '相关开关未开启', signature: '' };
    }
    if (def.isReady && !def.isReady()) {
        return { status: 'pending', reason: '会话未就绪', signature: '' };
    }
    const ids = Array.isArray(def.activityIds) ? def.activityIds : [];
    if (ids.length === 0) {
        return { status: 'running', reason: '无活动窗口约束', signature: '' };
    }

    let cache: { loaded: boolean, windows: Map<string, any> } = { loaded: false, windows: new Map() };
    try {
        const { getActivityWindowCache } = require('./activity-windows');
        const snapshot = getActivityWindowCache();
        cache = { loaded: !!snapshot?.loaded, windows: snapshot?.windows || new Map() };
    } catch {
        cache = { loaded: false, windows: new Map() };
    }
    // 只有「从没加载过、也没有任何历史窗口数据」才放行。
    // 断线时 invalidateActivityWindows 会把 loaded 置 false 但保留最后一次的数据：
    // 这时要沿用旧窗口继续判定，否则掉线瞬间所有已销毁的调度会被误重建，
    // 掉线结束又被销毁，形成销毁/重建抖动与日志噪音。
    if (!cache.loaded && (!cache.windows || cache.windows.size === 0)) {
        return { status: 'running', reason: '活动窗口未加载，交给活动状态守卫', signature: '' };
    }

    const known: any[] = [];
    for (const id of ids) {
        const window = cache.windows.get(String(id));
        if (window) known.push(window);
    }
    if (known.length === 0) {
        // 服务端没下发这些活动 ID：可能是新活动、也可能是接口裁剪，不能据此判定结束。
        return { status: 'running', reason: '活动窗口未下发', signature: '' };
    }

    const nowSec = getServerTimeSec();
    const signature = known
        .map(window => `${String(window.id)}:${toNum(window.beginTime)}:${toNum(window.endTime)}`)
        .sort()
        .join('|');

    if (known.some(window => isWindowOpen(window, nowSec))) {
        return { status: 'running', reason: '活动开放中', signature };
    }
    if (known.every(window => isWindowEnded(window, nowSec))) {
        return { status: 'retired', reason: '活动已结束或下架', signature };
    }
    if (known.every(window => isWindowNotStarted(window, nowSec))) {
        return { status: 'retired', reason: '活动未开始', signature };
    }
    return { status: 'retired', reason: '活动不在开放区间', signature };
}

function readState(key: string): EntryState {
    const existed = states.get(key);
    if (existed) return existed;
    const created: EntryState = {
        status: 'unknown',
        reason: '',
        signature: '',
        since: Date.now(),
        windowSignature: '',
        rebuilds: 0,
        destroys: 0,
        lastRunAt: 0,
        lastError: '',
    };
    states.set(key, created);
    return created;
}

function schedulerHas(scheduler: any, name: string): boolean {
    if (!scheduler) return false;
    if (typeof scheduler.has === 'function') {
        try { return !!scheduler.has(name); } catch { return false; }
    }
    return false;
}

function clearTask(scheduler: any, name: string): void {
    if (!scheduler || typeof scheduler.clear !== 'function') return;
    try { scheduler.clear(name); } catch {}
}

function listTaskNames(scheduler: any): string[] {
    if (!scheduler || typeof scheduler.getTaskNames !== 'function') return [];
    try {
        const names = scheduler.getTaskNames();
        return Array.isArray(names) ? names.map(String) : [];
    } catch {
        return [];
    }
}

function runEntry(def: ActivitySchedulerDefinition): void {
    const state = readState(def.key);
    state.lastRunAt = Date.now();
    const { runExclusiveAutomationTask } = require('./automation-lock');
    runExclusiveAutomationTask(`activity_automation:${def.key}`, () => def.run())
        .catch((error: any) => {
            state.lastError = String(error?.message || error || '');
            logFileOnly('活动', `活动调度器：${def.label} 本轮执行失败（${state.lastError}）`, { event: 'activity_scheduler' });
        });
}

function startEntry(def: ActivitySchedulerDefinition, scheduler: any, reason: string, previous: EntryState, verdict: EntryVerdict): void {
    const name = taskNameOf(def.key);
    const intervalMs = Math.max(60 * 1000, toNum(def.intervalMs) || DEFAULT_INTERVAL_MS);
    scheduler.setIntervalTask(name, intervalMs, () => runEntry(def), { preventOverlap: true });
    // 首跑一次性任务用独立名字：和活动自动化的 after_save 补跑互不覆盖。
    const resumeTask = `${name}_resume`;
    if (typeof scheduler.setTimeoutTask === 'function') {
        scheduler.setTimeoutTask(resumeTask, RESUME_DELAY_MS, () => runEntry(def));
    }
    const state = readState(def.key);
    const recovered = previous.status === 'retired';
    state.status = 'running';
    state.reason = verdict.reason;
    state.signature = verdict.signature;
    state.windowSignature = verdict.signature;
    state.since = Date.now();
    state.rebuilds += 1;
    if (reason === 'new_period') {
        log('活动', `活动调度器：${def.label} 进入新周期，调度已重建`, { event: 'activity_scheduler' });
    } else if (recovered) {
        log('活动', `活动调度器：${def.label} 已恢复（${verdict.reason}），调度已重建`, { event: 'activity_scheduler' });
    } else {
        logFileOnly('活动', `活动调度器：${def.label} 已启动（${verdict.reason}）`, { event: 'activity_scheduler' });
    }
}

function stopEntry(def: ActivitySchedulerDefinition, scheduler: any, verdict: EntryVerdict): void {
    const name = taskNameOf(def.key);
    clearTask(scheduler, name);
    clearTask(scheduler, `${name}_resume`);
    try {
        def.dispose?.();
    } catch (error: any) {
        logFileOnly('活动', `活动调度器：${def.label} 运行态清理失败（${String(error?.message || error || '')}）`, { event: 'activity_scheduler' });
    }
    const state = readState(def.key);
    const changed = state.status !== verdict.status || state.reason !== verdict.reason;
    state.status = verdict.status;
    state.reason = verdict.reason;
    state.signature = verdict.signature;
    state.windowSignature = verdict.signature;
    state.destroys += 1;
    if (changed) state.since = Date.now();
    if (changed && verdict.status === 'retired') {
        log('活动', `活动调度器：${def.label} 已销毁（${verdict.reason}），该活动不再占用巡检`, { event: 'activity_scheduler' });
    } else if (changed) {
        logFileOnly('活动', `活动调度器：${def.label} 已停用（${verdict.reason}）`, { event: 'activity_scheduler' });
    }
}

/** 盘查：清掉不属于任何已知定义的 `activity_sched_*` 任务（活动定义被移除 / 账号切换残留）。 */
function pruneOrphanTasks(scheduler: any): void {
    for (const name of listTaskNames(scheduler)) {
        if (!name.startsWith(TASK_PREFIX)) continue;
        const key = name.slice(TASK_PREFIX.length).replace(/_resume$/, '');
        if (definitions.has(key)) continue;
        clearTask(scheduler, name);
        logFileOnly('活动', `活动调度器：清理无主任务 ${name}`, { event: 'activity_scheduler' });
    }
}

/**
 * 核心入口：盘查全部活动调度器，按需销毁 / 重建。
 *
 * 幂等：running 且任务已存在、窗口签名未变时什么都不做——保存设置不会把 5 分钟周期清零。
 */
function reconcileActivitySchedulers(scheduler: any = null, reason: string = 'tick'): any {
    ensureBuiltinDefinitions();
    if (scheduler) supervisor = scheduler;
    const active = scheduler || supervisor;
    lastReconcileReason = String(reason || 'tick');
    lastReconcileAt = Date.now();
    if (!active || typeof active.setIntervalTask !== 'function') {
        return getActivitySchedulerSnapshot();
    }

    pruneOrphanTasks(active);

    for (const def of definitions.values()) {
        const name = taskNameOf(def.key);
        const verdict = evaluateDefinition(def);
        const previous = readState(def.key);
        const alive = schedulerHas(active, name);

        if (verdict.status === 'running') {
            const periodChanged = alive
                && !!previous.windowSignature
                && !!verdict.signature
                && previous.windowSignature !== verdict.signature;
            if (!alive) {
                startEntry(def, active, reason, previous, verdict);
            } else if (periodChanged) {
                // 换期了：同一个活动 ID 的起止时间被服务端改写（新一期），
                // 旧周期里累积的冷却 / 指纹不能带进新一期。
                clearTask(active, name);
                clearTask(active, `${name}_resume`);
                try { def.dispose?.(); } catch {}
                startEntry(def, active, 'new_period', { ...previous, status: 'retired' }, verdict);
            } else {
                previous.status = 'running';
                previous.reason = verdict.reason;
            }
            continue;
        }

        if (alive) {
            stopEntry(def, active, verdict);
        } else {
            // 任务本来就不在（停机 clearAll / 从没建过）：只更新状态，不重复打销毁日志。
            const changed = previous.status !== verdict.status || previous.reason !== verdict.reason;
            previous.status = verdict.status;
            previous.reason = verdict.reason;
            previous.signature = verdict.signature;
            previous.windowSignature = verdict.signature;
            if (changed) previous.since = Date.now();
        }
    }

    return getActivitySchedulerSnapshot();
}

/**
 * 启动调度器管理器：注入 scheduler、挂 activitiesChanged 监听、起 60 秒盘查心跳。
 *
 * 幂等：心跳任务已存在时不重建（否则每次保存设置都会把盘查周期推后）。
 */
function startActivitySchedulerSupervisor(scheduler: any, options: { intervalMs?: number } = {}): any {
    ensureBuiltinDefinitions();
    if (!scheduler || typeof scheduler.setIntervalTask !== 'function') {
        return getActivitySchedulerSnapshot();
    }
    supervisor = scheduler;
    try {
        const { bindActivityScheduler } = require('./activity-automation');
        bindActivityScheduler(scheduler);
    } catch {}

    if (!activityChangedListener) {
        activityChangedListener = () => {
            // 活动列表变化（新活动上架 / 老活动下架）：立即盘查一次，不等 60 秒心跳。
            reconcileActivitySchedulers(supervisor, 'activities_changed');
        };
        try {
            const { networkEvents } = require('../utils/network');
            networkEvents.on('activitiesChanged', activityChangedListener);
        } catch {
            activityChangedListener = null;
        }
    }

    if (!schedulerHas(scheduler, HEARTBEAT_TASK)) {
        const intervalMs = Math.max(30 * 1000, toNum(options.intervalMs) || RECONCILE_INTERVAL_MS);
        scheduler.setIntervalTask(HEARTBEAT_TASK, intervalMs, () => {
            reconcileActivitySchedulers(supervisor, 'heartbeat');
        }, { preventOverlap: true });
    }

    return reconcileActivitySchedulers(scheduler, 'start');
}

/**
 * 停机 / 切号：销毁全部活动调度任务并清空状态。
 *
 * 只清本管理器自己的任务，不动 workerScheduler 上其它循环。
 */
function stopActivitySchedulerSupervisor(options: { dispose?: boolean } = {}): void {
    const active = supervisor;
    if (active) {
        for (const name of listTaskNames(active)) {
            if (name.startsWith(TASK_PREFIX)) clearTask(active, name);
        }
        clearTask(active, HEARTBEAT_TASK);
    }
    if (options.dispose !== false) {
        for (const def of definitions.values()) {
            try { def.dispose?.(); } catch {}
        }
    }
    states.clear();
    supervisor = null;
    // 共享读窗口属于账号级缓存：切号 / 停机必须清，不能把上一账号的活动状态带进新会话。
    try {
        require('../utils/activity-round').resetSharedActivityRounds();
    } catch {}
    if (activityChangedListener) {
        try {
            const { networkEvents } = require('../utils/network');
            networkEvents.off('activitiesChanged', activityChangedListener);
        } catch {}
        activityChangedListener = null;
    }
    lastReconcileReason = 'stopped';
    lastReconcileAt = Date.now();
}

/** 停机清场：任务已被 clearAll 清掉，这里只复位内存状态（不重复 dispose）。 */
function resetActivitySchedulerState(): void {
    states.clear();
    lastReconcileReason = 'reset';
    lastReconcileAt = Date.now();
}

/** 注册 / 覆盖一个活动调度器定义（牧歌这类专属玩法由 worker 在启动时注册）。 */
function registerActivityScheduler(def: ActivitySchedulerDefinition): boolean {
    const key = String(def?.key || '').trim();
    if (!key || typeof def.run !== 'function') return false;
    definitions.set(key, {
        key,
        label: String(def.label || key),
        kind: def.kind === 'dedicated' ? 'dedicated' : 'patrol',
        activityIds: Array.isArray(def.activityIds) ? def.activityIds.map(String) : [],
        intervalMs: def.intervalMs,
        enabled: typeof def.enabled === 'function' ? def.enabled : () => true,
        isReady: typeof def.isReady === 'function' ? def.isReady : undefined,
        run: def.run,
        dispose: typeof def.dispose === 'function' ? def.dispose : undefined,
    });
    return true;
}

/** 注销一个活动调度器：销毁任务 + dispose + 删定义。 */
function unregisterActivityScheduler(key: string): void {
    const name = String(key || '');
    const def = definitions.get(name);
    if (!def) return;
    if (supervisor) {
        clearTask(supervisor, taskNameOf(name));
        clearTask(supervisor, `${taskNameOf(name)}_resume`);
    }
    try { def.dispose?.(); } catch {}
    definitions.delete(name);
    states.delete(name);
}

/** 内置的「活动奖励巡检」分组定义（从 activity-automation 的活动分组表自动生成）。 */
function ensureBuiltinDefinitions(): void {
    if (builtinsLoaded) return;
    builtinsLoaded = true;
    try {
        const automation = require('./activity-automation');
        const groups = automation.ACTIVITY_GROUPS || {};
        for (const [key, meta] of Object.entries(groups)) {
            registerActivityScheduler({
                key,
                label: String((meta as any)?.label || key),
                kind: 'patrol',
                activityIds: Array.isArray((meta as any)?.activityIds) ? (meta as any).activityIds : [],
                enabled: () => automation.isGroupEnabled(key, getAutomationSnapshot()),
                run: () => automation.runActivityAutomationGroup(key),
                dispose: () => automation.disposeActivityGroup(key),
            });
        }
    } catch {
        // 协议实现尚未加载时保持空表，下次 reconcile 会重试。
        builtinsLoaded = false;
    }
}

/** 面板 / 测试用的调度器快照。 */
function getActivitySchedulerSnapshot(): any {
    let windowCacheLoaded = false;
    try {
        const { getActivityWindowCache } = require('./activity-windows');
        windowCacheLoaded = !!getActivityWindowCache()?.loaded;
    } catch {
        windowCacheLoaded = false;
    }
    const taskMeta = new Map<string, any>();
    try {
        const snapshot = supervisor && typeof supervisor.getSnapshot === 'function' ? supervisor.getSnapshot() : null;
        for (const task of Array.isArray(snapshot?.tasks) ? snapshot.tasks : []) {
            taskMeta.set(String(task.name), task);
        }
    } catch {}

    const entries = Array.from(definitions.values()).map((def) => {
        const state = states.get(def.key) || null;
        const name = taskNameOf(def.key);
        const meta = taskMeta.get(name);
        return {
            key: def.key,
            label: def.label,
            kind: def.kind,
            status: state?.status || 'unknown',
            reason: state?.reason || '',
            activityIds: def.activityIds,
            intervalMs: Math.max(60 * 1000, toNum(def.intervalMs) || DEFAULT_INTERVAL_MS),
            taskName: name,
            taskRegistered: !!meta,
            runCount: toNum(meta?.runCount),
            lastRunAt: toNum(meta?.lastRunAt) || toNum(state?.lastRunAt),
            nextRunAt: toNum(meta?.nextRunAt),
            rebuilds: toNum(state?.rebuilds),
            destroys: toNum(state?.destroys),
            since: toNum(state?.since),
        };
    });

    return {
        generatedAt: Date.now(),
        windowCacheLoaded,
        heartbeatRegistered: supervisor ? schedulerHas(supervisor, HEARTBEAT_TASK) : false,
        lastReconcileReason,
        lastReconcileAt,
        schedulerCount: entries.filter(entry => entry.status === 'running').length,
        entries,
    };
}

module.exports = {
    TASK_PREFIX,
    HEARTBEAT_TASK,
    RECONCILE_INTERVAL_MS,
    RESUME_DELAY_MS,
    registerActivityScheduler,
    unregisterActivityScheduler,
    reconcileActivitySchedulers,
    startActivitySchedulerSupervisor,
    stopActivitySchedulerSupervisor,
    resetActivitySchedulerState,
    getActivitySchedulerSnapshot,
    // 供单测直接校验判定规则。
    evaluateDefinition,
    ACTIVITY_GROUP_KEYS: () => Object.keys(require('./activity-automation').ACTIVITY_GROUPS || {}),
};

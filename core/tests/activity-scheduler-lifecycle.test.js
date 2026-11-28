const assert = require('node:assert/strict');
const test = require('node:test');

const registry = require('../dist/services/activity-scheduler-registry');
const activityWindows = require('../dist/services/activity-windows');
const store = require('../dist/models/store');

/** 假 scheduler：只记录任务名与回调，行为与 core/src/services/scheduler 的对外接口一致。 */
function createFakeScheduler() {
    const tasks = new Map();
    return {
        tasks,
        setIntervalTask(name, ms, fn) {
            tasks.set(name, { kind: 'interval', ms, fn, runCount: 0 });
            return name;
        },
        setTimeoutTask(name, ms, fn) {
            tasks.set(name, { kind: 'timeout', ms, fn });
            return name;
        },
        clear(name) {
            return tasks.delete(name);
        },
        has(name) {
            return tasks.has(name);
        },
        getTaskNames() {
            return Array.from(tasks.keys());
        },
        getSnapshot() {
            return {
                namespace: 'fake',
                createdAt: 0,
                taskCount: tasks.size,
                tasks: Array.from(tasks.entries()).map(([name, task]) => ({
                    name,
                    kind: task.kind,
                    delayMs: task.ms,
                    createdAt: 0,
                    nextRunAt: 0,
                    lastRunAt: 0,
                    runCount: task.runCount || 0,
                    running: false,
                    preventOverlap: true,
                })),
            };
        },
        clearAll() {
            tasks.clear();
        },
    };
}

function setWindows(rows, loaded = true) {
    const map = new Map(rows.map(row => [String(row.id), row]));
    activityWindows.getActivityWindowCache = () => ({ loaded, windows: map });
}

function setAutomation(snapshot) {
    store.getAutomation = () => snapshot;
}

const nowSec = () => Math.floor(Date.now() / 1000);

function baseDef(key, activityIds, overrides = {}) {
    return {
        key,
        label: `测试-${key}`,
        kind: 'patrol',
        activityIds,
        enabled: () => true,
        run: async () => [],
        ...overrides,
    };
}

test.beforeEach(() => {
    registry.resetActivitySchedulerState();
    setAutomation({});
});

test('活动结束时销毁该活动的调度器并清理运行态', () => {
    const scheduler = createFakeScheduler();
    let disposed = 0;
    registry.registerActivityScheduler(baseDef('t_end', ['9001'], { dispose: () => { disposed += 1; } }));

    // 先开放：调度器被建立。
    setWindows([{ id: '9001', beginTime: nowSec() - 3600, endTime: nowSec() + 3600 }]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(scheduler.has('activity_sched_t_end'), '开放中的活动应有独立调度任务');

    // 活动结束：销毁任务 + 调 dispose 清冷却。
    setWindows([{ id: '9001', beginTime: nowSec() - 7200, endTime: nowSec() - 60 }]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(!scheduler.has('activity_sched_t_end'), '活动结束后调度任务必须被销毁');
    assert.equal(disposed, 1, '销毁时必须清理该活动的运行态');

    const entry = registry.getActivitySchedulerSnapshot().entries.find(item => item.key === 't_end');
    assert.equal(entry.status, 'retired');
    assert.match(entry.reason, /已结束|下架/);
});

test('活动恢复后自动重建调度器', () => {
    const scheduler = createFakeScheduler();
    registry.registerActivityScheduler(baseDef('t_resume', ['9002']));

    setWindows([{ id: '9002', beginTime: nowSec() - 7200, endTime: nowSec() - 60 }]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(!scheduler.has('activity_sched_t_resume'), '过期活动不应有调度任务');

    // 恢复（服务端把窗口推到未来）：必须自动重建，不用等重登。
    setWindows([{ id: '9002', beginTime: nowSec() - 60, endTime: nowSec() + 3600 }]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(scheduler.has('activity_sched_t_resume'), '活动恢复后调度任务必须重建');
    const entry = registry.getActivitySchedulerSnapshot().entries.find(item => item.key === 't_resume');
    assert.equal(entry.status, 'running');
});

test('同一活动换期（起止时间变化）按新周期重建并清旧运行态', () => {
    const scheduler = createFakeScheduler();
    let disposed = 0;
    registry.registerActivityScheduler(baseDef('t_period', ['9003'], { dispose: () => { disposed += 1; } }));

    setWindows([{ id: '9003', beginTime: nowSec() - 3600, endTime: nowSec() + 600 }]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    const first = scheduler.tasks.get('activity_sched_t_period');

    setWindows([{ id: '9003', beginTime: nowSec() - 60, endTime: nowSec() + 86400 }]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    const second = scheduler.tasks.get('activity_sched_t_period');
    assert.ok(second, '换期后调度任务仍应在');
    assert.notEqual(first, second, '换期必须重建任务（旧周期不能被当成同一个调度）');
    assert.ok(disposed >= 1, '换期必须清掉旧周期的运行态');

    const entry = registry.getActivitySchedulerSnapshot().entries.find(item => item.key === 't_period');
    assert.ok(entry.rebuilds >= 1);
});

test('窗口缓存未加载时绝不销毁调度器', () => {
    const scheduler = createFakeScheduler();
    registry.registerActivityScheduler(baseDef('t_unknown_cache', ['9004']));

    setWindows([], false);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(scheduler.has('activity_sched_t_unknown_cache'), '网络失败不能导致活动调度被误杀');
});

test('断线让缓存失效但保留旧窗口时，沿用旧窗口判定（不反复销毁/重建）', () => {
    const scheduler = createFakeScheduler();
    registry.registerActivityScheduler(baseDef('t_stale_window', ['9006']));

    // 先按正常数据跑出「已结束」。
    setWindows([{ id: '9006', beginTime: nowSec() - 7200, endTime: nowSec() - 60 }], true);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(!scheduler.has('activity_sched_t_stale_window'));

    // 断线：loaded=false，但旧窗口数据还在。不能因为一次断线就把调度重建起来。
    setWindows([{ id: '9006', beginTime: nowSec() - 7200, endTime: nowSec() - 60 }], false);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(!scheduler.has('activity_sched_t_stale_window'), '断线不能把已结束活动的调度重建');
});

test('活动 ID 未下发时按未知放行，不误判结束', () => {
    const scheduler = createFakeScheduler();
    registry.registerActivityScheduler(baseDef('t_unknown_id', ['9005']));

    setWindows([{ id: '8888', beginTime: nowSec() - 60, endTime: nowSec() + 60 }]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(scheduler.has('activity_sched_t_unknown_id'), '服务端没下发的活动不能当成已结束');
});

test('一个活动结束不影响其它活动的调度（分组隔离）', () => {
    const scheduler = createFakeScheduler();
    registry.registerActivityScheduler(baseDef('t_group_a', ['9010']));
    registry.registerActivityScheduler(baseDef('t_group_b', ['9011']));

    setWindows([
        { id: '9010', beginTime: nowSec() - 7200, endTime: nowSec() - 60 },
        { id: '9011', beginTime: nowSec() - 60, endTime: nowSec() + 3600 },
    ]);
    registry.reconcileActivitySchedulers(scheduler, 'test');

    assert.ok(!scheduler.has('activity_sched_t_group_a'), '结束的活动必须销毁');
    assert.ok(scheduler.has('activity_sched_t_group_b'), '仍在开放的活动不能受牵连');
});

test('开关全关时销毁调度器，重新开启后重建', () => {
    const scheduler = createFakeScheduler();
    let on = false;
    registry.registerActivityScheduler(baseDef('t_switch', [], { enabled: () => on }));

    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(!scheduler.has('activity_sched_t_switch'), '开关关闭时不应有调度任务');

    on = true;
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(scheduler.has('activity_sched_t_switch'), '开关打开后必须自动建立调度');
});

test('重复盘查保持幂等：任务已存在时不重置周期', () => {
    const scheduler = createFakeScheduler();
    registry.registerActivityScheduler(baseDef('t_idempotent', ['9020']));
    setWindows([{ id: '9020', beginTime: nowSec() - 60, endTime: nowSec() + 3600 }]);

    registry.reconcileActivitySchedulers(scheduler, 'test');
    const first = scheduler.tasks.get('activity_sched_t_idempotent');
    registry.reconcileActivitySchedulers(scheduler, 'test');
    registry.reconcileActivitySchedulers(scheduler, 'test');
    const last = scheduler.tasks.get('activity_sched_t_idempotent');
    assert.equal(first, last, '保存设置/心跳盘查不能把 5 分钟周期清零');
});

test('盘查会清掉无主的活动调度任务', () => {
    const scheduler = createFakeScheduler();
    scheduler.setIntervalTask('activity_sched_ghost', 5000, () => null);
    scheduler.setIntervalTask('activity_sched_ghost_resume', 5000, () => null);
    scheduler.setIntervalTask('unrelated_task', 5000, () => null);

    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(!scheduler.has('activity_sched_ghost'), '没有定义的任务必须被清理');
    assert.ok(!scheduler.has('activity_sched_ghost_resume'), '无主的恢复首跑同样要清');
    assert.ok(scheduler.has('unrelated_task'), '不属于活动调度的任务不能被误清');
});

test('专属调度（牧歌）与奖励巡检互不影响', () => {
    const scheduler = createFakeScheduler();
    let mugeDisposed = 0;
    registry.registerActivityScheduler({
        key: 't_muge_like',
        label: '测试牧歌',
        kind: 'dedicated',
        activityIds: ['9030'],
        enabled: () => true,
        run: async () => [],
        dispose: () => { mugeDisposed += 1; },
    });
    registry.registerActivityScheduler(baseDef('t_patrol_like', ['9031']));

    setWindows([
        { id: '9030', beginTime: nowSec() - 3600, endTime: nowSec() + 3600 },
        { id: '9031', beginTime: nowSec() - 60, endTime: nowSec() + 3600 },
    ]);
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(scheduler.has('activity_sched_t_muge_like'));
    assert.ok(scheduler.has('activity_sched_t_patrol_like'));

    // 牧歌结束：只销毁它自己，奖励巡检照跑。
    setWindows([
        { id: '9030', beginTime: nowSec() - 7200, endTime: nowSec() - 60 },
        { id: '9031', beginTime: nowSec() - 60, endTime: nowSec() + 3600 },
    ]);
    registry.reconcileActivitySchedulers(scheduler, 'test');

    assert.ok(!scheduler.has('activity_sched_t_muge_like'));
    assert.ok(scheduler.has('activity_sched_t_patrol_like'));
    assert.equal(mugeDisposed, 1);
});

test('会话未就绪时不建立调度（切号期间不碰旧账号）', () => {
    const scheduler = createFakeScheduler();
    let ready = false;
    registry.registerActivityScheduler(baseDef('t_ready', ['9040'], { isReady: () => ready }));

    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(!scheduler.has('activity_sched_t_ready'));

    ready = true;
    registry.reconcileActivitySchedulers(scheduler, 'test');
    assert.ok(scheduler.has('activity_sched_t_ready'));
});

test('supervisor 幂等：重复启动不重建盘查心跳', () => {
    const scheduler = createFakeScheduler();
    registry.startActivitySchedulerSupervisor(scheduler);
    const first = scheduler.tasks.get('activity_audit_heartbeat');
    assert.ok(first, '必须建立 60 秒盘查心跳');
    registry.startActivitySchedulerSupervisor(scheduler);
    assert.equal(scheduler.tasks.get('activity_audit_heartbeat'), first, '重复启动不能重置盘查周期');
    registry.stopActivitySchedulerSupervisor();
});

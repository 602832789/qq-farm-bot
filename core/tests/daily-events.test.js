const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 数据目录重定向到临时目录，避免污染 core/data。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-events-'));
process.env.FARM_DATA_DIR = tmpDir;

const dailyEvents = require('../dist/services/daily-events');
const governor = require('../dist/utils/request-governor');

function resetAll() {
    dailyEvents.resetForTest();
    governor.resetGovernor();
}

test('recordEvent 同类型同文案 30 秒内去重并累加次数', () => {
    resetAll();
    dailyEvents.recordEvent('1', 'warn', 'kickout', '被踢下线');
    dailyEvents.recordEvent('1', 'warn', 'kickout', '被踢下线');
    const events = dailyEvents.getTodayEvents('1');
    assert.equal(events.length, 1);
    assert.equal(events[0].count, 2);
    assert.equal(events[0].level, 'warn');
    dailyEvents.recordEvent('1', 'info', 'slowdown', '异常降速已手动取消');
    assert.equal(dailyEvents.getTodayEvents('1').length, 2);
});

test('recordEvent 超过上限时丢弃最旧的事件', () => {
    resetAll();
    for (let i = 0; i < dailyEvents.MAX_EVENTS + 20; i++) {
        dailyEvents.recordEvent('cap', 'info', `t${i}`, `m${i}`);
    }
    const events = dailyEvents.getTodayEvents('cap');
    assert.equal(events.length, dailyEvents.MAX_EVENTS);
    assert.equal(events[0].message, 'm20');
});

test('observeAutomationLog 只记录已确认的自动化动作并带分类', () => {
    resetAll();
    assert.equal(dailyEvents.observeAutomationLog('2', '农场', '收获作物 x3', false, { module: 'farm', event: '收获作物', result: 'ok' }), true);
    assert.equal(dailyEvents.observeAutomationLog('2', '农场', '收获失败', false, { module: 'farm', event: '收获作物', result: 'fail' }), false);
    assert.equal(dailyEvents.observeAutomationLog('2', '农场', '收获异常', true, { module: 'farm', event: '收获作物', result: 'ok' }), false);
    assert.equal(dailyEvents.observeAutomationLog('2', '农场', '查询', false, { module: 'farm', event: '农场循环', result: 'ok' }), false);
    assert.equal(dailyEvents.observeAutomationLog('2', '仓库', '出售', false, { module: 'warehouse', event: '收获后出售', result: 'ok', logKind: 'query' }), false);
    const events = dailyEvents.getTodayEvents('2');
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'auto_farm');
    assert.equal(events[0].category, 'farm');
    assert.match(String(events[0].id), /^[0-9a-f-]{36}$/);
});

test('buildShareableDailyEventLog 脱敏昵称、标识与网址', () => {
    resetAll();
    dailyEvents.recordEvent('3', 'info', 'steal', '偷取 张三 5 个萝卜');
    dailyEvents.recordEvent('3', 'info', 'harvest', '收获 https://example.com/x?t=1 gid=123456');
    const text = dailyEvents.buildShareableDailyEventLog(dailyEvents.getTodayEvents('3'), { date: dailyEvents.todayKey() });
    assert.match(text, /偷取 好友 5 个萝卜/);
    assert.doesNotMatch(text, /张三/);
    assert.doesNotMatch(text, /example\.com/);
    assert.doesNotMatch(text, /123456/);
    assert.match(text, /今日事件（已脱敏）/);
});

test('buildStealDailyEventLog 只保留偷菜与被偷并保留好友昵称', () => {
    const events = [
        { at: Date.now(), level: 'info', type: 'steal', message: '偷取 李四 2 个白菜' },
        { at: Date.now(), level: 'info', type: 'harvest', message: '收获作物' },
    ];
    const records = [
        { actionType: 1, nick: '王五', serverTimeSec: Math.floor(Date.now() / 1000), actionDetail: '偷取 1 个萝卜' },
        { actionType: 2, nick: '赵六', serverTimeSec: Math.floor(Date.now() / 1000), actionDetail: '浇水' },
    ];
    const text = dailyEvents.buildStealDailyEventLog(events, records, { date: dailyEvents.todayKey() });
    assert.match(text, /偷菜\/被偷事件日志/);
    assert.match(text, /已读取访客互动记录/);
    assert.match(text, /王五 · 偷取 1 个萝卜/);
    assert.match(text, /\[偷菜\] 偷取 李四 2 个白菜/);
    assert.doesNotMatch(text, /赵六/);
    assert.doesNotMatch(text, /收获作物/);
});

test('readPersistedTodayEvents 在 Worker 不在时能读到已落盘事件', () => {
    resetAll();
    dailyEvents.recordEvent('4', 'info', 'slowdown', '异常降速已手动取消');
    const persisted = dailyEvents.readPersistedTodayEvents('4');
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].type, 'slowdown');
    assert.deepEqual(dailyEvents.readPersistedTodayEvents('missing'), []);
});

test('连续协议失败触发异常降速，心跳等保命请求不计入，clearBreaker 可取消', () => {
    resetAll();
    const now = Date.now();
    const bag = ['gamepb.itempb.ItemService', 'Bag'];
    const heartbeat = ['gamepb.userpb.UserService', 'Heartbeat'];
    for (let i = 0; i < governor.BREAKER_ERR_LIMIT; i++) {
        governor.recordSent(...heartbeat, 'critical', now);
        governor.recordOutcome(...heartbeat, false, now);
    }
    assert.equal(governor.getBreakerState(now).active, false);
    for (let i = 0; i < governor.BREAKER_ERR_LIMIT - 1; i++) {
        governor.recordSent(...bag, 'farm', now);
        governor.recordOutcome(...bag, false, now);
    }
    assert.equal(governor.getBreakerState(now).active, false);
    governor.recordSent(...bag, 'farm', now);
    const slowed = governor.recordOutcome(...bag, false, now);
    assert.equal(slowed.slowed, true);
    const state = governor.getBreakerState(now);
    assert.equal(state.active, true);
    assert.equal(state.mode, 'slowdown');
    assert.equal(state.hardBlocked, false);
    assert.equal(state.count, 1);
    assert.ok(state.remainSec > 0 && state.remainSec <= 10 * 60);
    assert.deepEqual(state.failures, [{ method: 'gamepb.itempb.ItemService.Bag', count: governor.BREAKER_ERR_LIMIT }]);
    assert.ok(governor.ordinarySlowdownFloorMs('farm') > 0);
    assert.ok(governor.ordinarySlowdownFloorMs('help') > 0);
    assert.equal(governor.ordinarySlowdownFloorMs('steal'), 0);

    const profile = governor.getRequestProfile(now);
    assert.equal(profile.policySupported, true);
    assert.equal(profile.enabled, true);
    assert.equal(profile.slowdownActive, true);
    assert.equal(profile.breakerActive, false);
    assert.ok(profile.effectiveTotalLimit > 0 && profile.perMethodLimit > 0);
    assert.ok(profile.rosterReads.farm && profile.rosterReads.ranch);

    assert.equal(governor.clearBreaker(), true);
    assert.equal(governor.getBreakerState(now).active, false);
    assert.equal(governor.ordinarySlowdownFloorMs('farm'), 0);
    assert.equal(governor.clearBreaker(), false);
});

test('画像里好友请求按 FriendService / VisitService 单独计数', () => {
    resetAll();
    const now = Date.now();
    governor.recordSent('gamepb.friendpb.FriendService', 'GetGameFriends', 'friend', now);
    governor.recordSent('gamepb.visitpb.VisitService', 'Enter', 'friend', now);
    governor.recordSent('gamepb.plantpb.PlantService', 'AllLands', 'farm', now);
    const profile = governor.getRequestProfile(now);
    assert.equal(profile.friendCount, 2);
    assert.equal(profile.windowCount, 3);
});

test('stats.farmDailyEarnings 只累计观测到的增加额并跨同日重启恢复', () => {
    const stats = require('../dist/services/stats');
    const dir = path.join(tmpDir, 'stats');
    fs.mkdirSync(dir, { recursive: true });
    for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));

    stats.initStatsWithPersistence('earn', 1000, 500, 50, 10);
    // 余额增加 → 计入收益
    let snapshot = stats.getStats({ level: 1 }, { gold: 1200, exp: 550, coupon: 50, goldBean: 10 }, true, {});
    assert.deepEqual(snapshot.farmDailyEarnings.amounts, { exp: 50, gold: 200, coupon: 0, goldBean: 0 });
    // 余额减少（消费）→ 不计负数
    snapshot = stats.getStats({ level: 1 }, { gold: 900, exp: 550, coupon: 30, goldBean: 10 }, true, {});
    assert.deepEqual(snapshot.farmDailyEarnings.amounts, { exp: 50, gold: 200, coupon: 0, goldBean: 0 });
    // 再次增加 → 继续累加（点券 30→60 观测到 +30；之前的消费不抵扣）
    snapshot = stats.getStats({ level: 1 }, { gold: 1000, exp: 600, coupon: 60, goldBean: 12 }, true, {});
    assert.deepEqual(snapshot.farmDailyEarnings.amounts, { exp: 100, gold: 300, coupon: 30, goldBean: 2 });
    assert.equal(snapshot.farmDailyEarnings.day, stats.getTodayKey());
    stats.saveStats();
    // 同日重启：从存档恢复今天的收益
    stats.initStatsWithPersistence('earn', 1000, 600, 60, 12);
    snapshot = stats.getStats({ level: 1 }, { gold: 1000, exp: 600, coupon: 60, goldBean: 12 }, true, {});
    assert.deepEqual(snapshot.farmDailyEarnings.amounts, { exp: 100, gold: 300, coupon: 30, goldBean: 2 });
    assert.equal(snapshot.farmDailyEarnings.yesterday, null);
});

test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

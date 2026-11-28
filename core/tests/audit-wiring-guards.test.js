const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.resolve(ROOT, file), 'utf8');

test('化肥自动购买定时器随配置下发重建（否则登录后打开开关永远不生效）', () => {
    const worker = read('src/core/worker.ts');
    const barreled = read('src/services/farm/index.ts');
    const scheduler = read('src/services/farm/scheduler.ts');

    assert.match(worker, /startFertilizerBuyCheckTimer/, 'worker 必须引入化肥定时器');
    const syncBlock = worker.slice(worker.indexOf('startMysteryShopTimer();', worker.lastIndexOf('hasAutomationPayload')));
    assert.match(syncBlock, /startFertilizerBuyCheckTimer\(\)/, '配置下发路径必须重建化肥定时器');
    assert.match(barreled, /startFertilizerBuyCheckTimer: scheduler\.startFertilizerBuyCheckTimer/);

    // 重建必须按「开关 + 间隔」去重：每次都重置计时会让巡检永远等不到触发
    assert.match(scheduler, /fertilizerTimerSignature/, '缺少生效签名');
    assert.match(scheduler, /if \(signature === fertilizerTimerSignature && farmScheduler\.has\('fertilizer_buy_check'\)\) return;/);
});

test('好友帮忙的经验闸门在缺少限制数据时放行，不能自锁', () => {
    const scheduler = read('src/services/friend/scheduler.ts');
    const body = scheduler.slice(
        scheduler.indexOf('export function canGetExp('),
        scheduler.indexOf('export function canOperate('),
    );
    assert.match(body, /if \(!limit\) return true;/, '没有 operation_limits 时必须放行（与 canOperate 同口径）');
    assert.doesNotMatch(body, /if \(!limit\) return false;/, '判 false 会让只开「帮忙」的配置永久自锁');
});

test('好友宠物同步遇到瞬时失败不标记当日完成', () => {
    const source = read('src/services/friend/pet-sync.ts');
    // 名单不完整（partial_list）同样不能算跑完：没确认到的好友下一轮还要补测。
    assert.match(source, /if \(deferred === 0 && failed === 0 && !deferReason\) markFullSyncDone\(\);/);
    assert.match(source, /type ProbeOutcome = 'ok' \| 'invalid' \| 'failed' \| 'yield';/);
    assert.match(source, /if \(handled\.handled\) return 'invalid';/, '已失效/已拉黑要与瞬时失败区分开');
});

test('拜访好友主路径用 finally 兜底 Leave，异常也不会留在别人农场里', () => {
    const source = read('src/services/friend/visit-strategy.ts');
    const start = source.indexOf('export async function visitFriend(');
    const body = source.slice(start, source.indexOf('\n}\n', start));
    assert.match(body, /\} finally \{[\s\S]*leaveFriendFarm\(gid\)[\s\S]*\}/, 'Leave 必须放在 finally 里');
    // Leave 只该由 finally 发一次：空快照那条早退路径也走 finally，所以全函数只剩一处调用。
    assert.equal((body.match(/await leaveFriendFarm\(gid\)/g) || []).length, 1,
        '只允许 finally 里那一处；多出来的会让同一次拜访重复 Leave');
});

test('清理过期预留组时只释放确实不合格的组，不误伤别的种子', () => {
    const source = read('src/services/farm/planting.ts');
    assert.match(source, /getLayoutClearMetrics/);
    assert.match(source, /if \(groupOccupants\.size === 0 \|\| !isQualifiedForWaiting\(metrics, nowSec\)\) \{/,
        '必须逐组用真实占用者重算后再释放');
});

test('QQ 取码写盘前比对返回的 uin，防止串号', () => {
    const source = read('src/services/qq-credential.ts');
    const guardIndex = source.indexOf('const issuedUin: string = normalizeUin(data?.uin);');
    const writeIndex = source.indexOf("store.addOrUpdateAccount({ id: String(account.id), code })");
    assert.ok(guardIndex > 0, '缺少 uin 守卫');
    assert.ok(writeIndex > guardIndex, 'uin 校验必须发生在写盘之前');
    assert.match(source, /function normalizeUin\(/, 'uin 归一化（数字 + 去前导 0）缺失');
    assert.match(source, /function maskUin\(/, '错误信息里不应带完整 QQ 号');
});

test('降级日志同样受体积上限约束', () => {
    const source = read('src/services/logger.ts');
    const body = source.slice(source.indexOf('function ensureFallbackLogDir('), source.indexOf('function appendFallbackLog('));
    assert.match(body, /startLogSizeGuard\(dir,/, 'winston 加载失败时的 appendFileSync 也必须限体积');
});

test('原子写补上 fsync，临时文件名带随机后缀', () => {
    const source = read('src/services/json-db.ts');
    const body = source.slice(source.indexOf('function writeTextFileAtomic('), source.indexOf('module.exports'));
    assert.match(body, /fs\.fsyncSync\(fd\)/, 'rename 前不 fsync 会写出 0 字节的「新」文件');
    assert.match(body, /Math\.random\(\)\.toString\(36\)/, 'pid + 毫秒在同一毫秒内会撞名');
});

test('面板状态归一化收敛负数与 Infinity', () => {
    const source = read('src/runtime/runtime-state.ts');
    assert.match(source, /Number\.isFinite\(n\) && n >= 0 \? n : 0/);
});

test('保存设置不会把活动调度 / 神秘商人的巡检周期清零', () => {
    const worker = read('src/core/worker.ts');
    const registry = read('src/services/activity-scheduler-registry.ts');

    // 活动调度已按活动拆开：worker 只调 supervisor，幂等由注册表负责。
    const activityStart = worker.slice(worker.indexOf('function startActivityAutomationTimer('));
    const activityBody = activityStart.slice(0, activityStart.indexOf('\n}\n'));
    assert.match(activityBody, /startActivitySchedulerSupervisor\(workerScheduler\)/,
        '活动调度必须走生命周期管理器，不能再自建一条大循环');
    assert.match(registry, /if \(!schedulerHas\(scheduler, HEARTBEAT_TASK\)\)/,
        '盘查心跳已注册就不要重建：setIntervalTask 会先 clear 再注册，等于每次保存都把周期推后');
    assert.match(registry, /if \(!alive\) \{\s*\n\s*startEntry\(/,
        '任务已存在时不能重建，否则保存设置会把该活动的 5 分钟周期清零');

    const mysteryStart = worker.slice(worker.indexOf('function startMysteryShopTimer('));
    const mysteryBody = mysteryStart.slice(0, mysteryStart.indexOf('\n}\n'));
    assert.match(mysteryBody, /if \(workerScheduler\.has\('mystery_shop_interval'\)\) return;/,
        '神秘商人巡查同样不能每保存一次就重置 10 分钟周期');
    // 关掉开关时必须真的停，不能被去重分支挡住
    assert.ok(mysteryBody.indexOf('stopMysteryShopTimer();') < mysteryBody.indexOf("has('mystery_shop_interval')"),
        '停用分支要在去重之前，否则关掉开关定时器还在跑');
});

test('停机 / 切号时活动调度任务与盘查心跳都会被清掉', () => {
    const registry = read('src/services/activity-scheduler-registry.ts');
    const worker = read('src/core/worker.ts');

    const stopStart = registry.indexOf('function stopActivitySchedulerSupervisor(');
    assert.ok(stopStart > 0, '找不到 stopActivitySchedulerSupervisor');
    const stopBody = registry.slice(stopStart, registry.indexOf('\n}\n', stopStart));
    assert.match(stopBody, /name\.startsWith\(TASK_PREFIX\)\) clearTask\(active, name\)/,
        '漏清活动调度任务会让停机后每个周期仍按旧账号的开关跑');
    assert.match(stopBody, /clearTask\(active, HEARTBEAT_TASK\)/,
        '盘查心跳也要停，否则会继续重建刚被销毁的调度');
    assert.match(stopBody, /states\.clear\(\)/,
        '内存状态必须一起清，否则重登会带着旧账号的 retired 判定');

    // 注册与清理成对：心跳有 setIntervalTask 就必须有 clear。
    assert.match(registry, /scheduler\.setIntervalTask\(HEARTBEAT_TASK/);
    // 停机流程必须真的调用它。
    const quiesce = worker.slice(worker.indexOf('function quiesceBot('));
    const quiesceBody = quiesce.slice(0, quiesce.indexOf('\n}\n'));
    assert.match(quiesceBody, /stopActivitySchedulerSupervisor\(\)/,
        'quiesceBot 必须停掉活动调度管理器，否则切号后旧账号的活动还在跑');
});

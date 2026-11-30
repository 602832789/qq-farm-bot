const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.resolve(ROOT, file), 'utf8');

test('定时守护提前到成熟前：worker 只提前唤醒一次，成熟后恢复抢收', () => {
    const worker = read('src/core/worker.ts');
    const guard = read('src/services/capital-mode.ts');
    const scheduler = read('src/services/farm/scheduler.ts');

    assert.match(worker, /hasGuardForMaturity\(matureAtSec\)/, 'worker 必须按成熟点去重提前唤醒');
    assert.match(worker, /nowMs \+ maturityDelayMs - leadMs/, '唤醒点应是成熟前 leadSeconds');
    assert.match(worker, /nowMs \+ maturityDelayMs \+ FARM_MATURITY_WAKE_BUFFER_MS/, '守护就位后仍按成熟点抢收');
    assert.match(guard, /guardMaturityAt/, '必须记住这次成熟已派狗');
    assert.match(guard, /attemptedMaturityAt/, '派出失败也要记账，避免 200ms 空转');
    assert.match(guard, /config\.leadSeconds \* 1000 \+ 120000/, '兜底召回要覆盖提前派出时间');
    assert.match(scheduler, /matureAtSec: ownMaturity\.getOwnFarmMaturityAtSec\(\)/, '巡田时必须把成熟墙钟传给守护模块');
});

test('静默时段默认抢收成熟作物，关掉才完全停农场', () => {
    const state = read('src/models/store/shared-state.ts');
    const account = read('src/models/store/account-config.ts');
    const scheduler = read('src/services/farm/scheduler.ts');
    const types = read('src/types/config.ts');

    assert.match(types, /harvestOnly: boolean/);
    assert.match(state, /harvestOnly: true/, '默认静默也抢收防偷');
    assert.match(account, /harvestOnly: cfg\.friendQuietHours\.harvestOnly/, '保存配置必须落下新字段');
    assert.match(scheduler, /quietHarvest \? 'harvest' : 'all'/, '静默只走收获，不种植不施肥');
    assert.match(scheduler, /canContinueFarm\(automatic\.generation, automatic\.allowQuietHarvest\)/, '收获分支要允许静默执行');
    assert.doesNotMatch(scheduler, /if \(inFarmQuietHours\(\)\) return false;\s*const generation/, '旧的整段停农场逻辑必须被替换');
});

test('抢收链路：收获排在务农之前，务农集合剔除刚收掉的地块', () => {
    const scheduler = read('src/services/farm/scheduler.ts');
    const harvestAt = scheduler.indexOf('// ===== 执行收获（必须排在务农/种植/施肥之前）=====');
    const farmingAt = scheduler.indexOf('// 执行一键务农 (除草+除虫+浇水)');
    assert.ok(harvestAt > 0 && farmingAt > 0, '收获与务农两段都要在');
    assert.ok(harvestAt < farmingAt, '收获必须在务农之前发出去，别让除草/浇水抢在抢收前面');
    assert.match(scheduler, /const harvestedSet = new Set<number>\(harvestedLandIds/, '务农集合要剔除已收地块');
    assert.match(scheduler, /harvestedSet\.has\(toNum\(id\)\)/, '剔除按地块编号比较');
});

test('抢收链路：长任务途中有作物到点必须让路，不能等整轮跑完', () => {
    const scheduler = read('src/services/farm/scheduler.ts');
    const maturity = read('src/services/farm/own-maturity.ts');
    const api = read('src/services/farm/api.ts');
    const planting = read('src/services/farm/planting.ts');

    assert.match(maturity, /export function isOwnHarvestDue\(\)/, '要能区分「没有计划」和「已到点」');
    assert.match(maturity, /export function shouldYieldForHarvest\(/, '长循环共用同一个让路判断');
    assert.match(scheduler, /const yieldForMaturity = \(\): boolean =>/, '巡田阶段边界要有成熟让路');
    assert.match(scheduler, /const shouldYieldStage = \(\): boolean => overBudget\(\) \|\| \(!!automatic && yieldForMaturity\(\)\)/, '预算与成熟共用阶段边界检查，手动操作不受影响');
    assert.match(api, /shouldYieldForHarvest\('maturity_during_fertilize'\)/, '有机肥催熟循环（最坏几分钟）必须让路');
    assert.match(planting, /shouldYieldForHarvest\('maturity_during_plant'\)/, '逐块种植循环必须让路');
    assert.match(planting, /observeOwnFarmMaturity\(latestLands, 'round'\)/, '施肥中途的新快照要顺手记成熟点');
});

test('抢收链路：成熟到点没被收掉时用秒级重试，不退回常规轮询', () => {
    const worker = read('src/core/worker.ts');
    assert.match(worker, /const FARM_HARVEST_RETRY_MS = 4000/);
    assert.match(worker, /if \(maturityDelayMs <= 0 && getOwnFarmMaturityAtSec\(\) > 0\)/, '到点但计划还在要走重试线');
    assert.match(worker, /const delayMs = Math\.max\(250, nextAt - now\)/, '定时精度要到 250ms，不能被 1 秒下限拖后');
    const scheduler = read('src/services/farm/scheduler.ts');
    assert.match(scheduler, /ownMaturity\.consumeDueOwnMaturity\(\)/, '收完要把「到点」计划消费掉，后续让路检查才不会误判');
    assert.match(scheduler, /lagSec/, '收获日志要带成熟墙钟到落袋的延迟，方便核对抢收到底晚了几秒');
});

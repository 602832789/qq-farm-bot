/**
 * v3.51.1 上游同步回归闸门：锁住本次采纳的三块上游行为，防止后续同步或重构把
 * 「面板只读接口免排队」「守护犬循环选狗」「应用宝 guid 注册」悄悄退回旧实现。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workerSrc = fs.readFileSync(path.resolve(__dirname, '../src/core/worker.ts'), 'utf8');
const travelAutoSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/travel-auto.ts'), 'utf8');
const appstoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/wx-login/channels/appstore.ts'), 'utf8');
const wsSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/wx-login/channels/ws.ts'), 'utf8');

test('面板只读接口白名单存在，且 handleApiCall 按白名单分流', () => {
    assert.match(workerSrc, /const READ_ONLY_PANEL_METHODS: ReadonlySet<string> = new Set\(\[/);
    const blockStart = workerSrc.indexOf('READ_ONLY_PANEL_METHODS');
    const block = workerSrc.slice(blockStart, workerSrc.indexOf(']);', blockStart));
    // 只读方法必须在白名单里，否则会退回全局互斥队列（面板打开要等几十秒）。
    for (const method of ['getTravelActivity', 'getPetInfo', 'getBag', 'getSchedulers', 'getActivityCenterSnapshot']) {
        assert.ok(block.includes(`'${method}'`), `${method} 应在只读白名单`);
    }
    // 写操作不能被误加进白名单
    for (const method of ['purchaseSeed', 'placeTravelItem', 'claimTravelPass', 'withdrawTravelDog']) {
        assert.ok(!block.includes(`'${method}'`), `${method} 是写操作，不能进只读白名单`);
    }
    assert.match(workerSrc, /const dispatchPanelMethod = async \(\) => \{/);
    assert.match(workerSrc, /if \(READ_ONLY_PANEL_METHODS\.has\(method\)\) \{/);
    assert.match(workerSrc, /await runExclusiveAutomationTask\(`api:\$\{method\}`, dispatchPanelMethod\)/);
});

test('旅行选狗：守护犬用 canTravelIgnoringGuard 循环挑选，不再只看第一名', () => {
    assert.match(travelAutoSrc, /export function canTravelIgnoringGuard\(/);
    assert.match(travelAutoSrc, /export function canTravel\([\s\S]{0,200}canTravelIgnoringGuard\(dog\)/);
    assert.match(travelAutoSrc, /const pickTripDog = async \(\)/);
    assert.match(travelAutoSrc, /for \(const row of rankTravelDogs\(state\?\.dogs\)\)/);
    // 上游 d54d72dd 后的循环选狗：最多 8 轮重扫，收回后按新快照重判，仍不能出游就继续下一只
    assert.match(travelAutoSrc, /const triedWithdraw = new Set<string>\(\)/);
    assert.match(travelAutoSrc, /for \(let round = 0; round < 8; round\+\+\)/);
    assert.match(travelAutoSrc, /const fresh = rankTravelDogs\(state\?\.dogs\)\.find\(\(item: any\) => String\(item\.id\) === String\(row\.id\)\)/);
    assert.match(travelAutoSrc, /if \(fresh && !canTravelIgnoringGuard\(fresh\)\)/);
    // 收回过守护狗却没能出发时，恢复守护位（不能让看守位空着）
    assert.match(travelAutoSrc, /if \(withdrawnDogId && String\(state\?\.guardDogId \|\| ''\) === ''\)/);
    // 补看护位的前置条件
    assert.match(travelAutoSrc, /if \(String\(state\?\.guardDogId \|\| ''\)\) return;/);
    assert.match(travelAutoSrc, /if \(guardBefore && !withdrawnDogId\) return;/);
});

test('结算：本轮已领过就不再拿旧状态卡住出发，出发撞 1049003 会透出 autoSettled', () => {
    assert.match(travelAutoSrc, /let settleClearedThisTick = false;/);
    assert.match(travelAutoSrc, /settleClearedThisTick = true;/);
    assert.equal((travelAutoSrc.match(/!settleClearedThisTick && \(state\?\.settlePending/g) || []).length, 2);
    assert.match(travelAutoSrc, /result\.alreadyClaimed === true/);
    assert.match(travelAutoSrc, /if \(trip\.autoSettled\)/);
});

test('川蜀纪行战令由独立活动开关和调度领取，不与常驻旅行自动化耦合', () => {
    assert.match(travelAutoSrc, /function isChuanshuAutomationEnabled\(automation: any = \{\}\)/);
    assert.match(travelAutoSrc, /automation\?\.chuanshu_auto_claim_pass === true/);
    assert.match(travelAutoSrc, /async function runChuanshuPassAutomation\(automation: any, deps: any\)/);
    assert.match(travelAutoSrc, /const claimable = Array\.isArray\(pass\?\.claimable\) \? pass\.claimable : \[\]/);
    assert.match(travelAutoSrc, /const result = await claimTravelPass\(\)/);
    assert.match(travelAutoSrc, /key: 'chuanshu'/);
    assert.match(travelAutoSrc, /activityIds: \['2026122500', '2026122501'\]/);
    assert.match(travelAutoSrc, /claimTravelPass: \(\) => service\.claimTravelPass\(\)/);
    assert.doesNotMatch(travelAutoSrc, /automation\.travel_auto_claim_pass === true/);
});

test('应用宝 guid 注册链路：subscribe 域名与 ws 客户端都在', () => {
    assert.match(appstoreSrc, /wss:\/\/yybadaccessuse\.3g\.qq\.com\/pcyyb\/subscribe/);
    assert.match(appstoreSrc, /export function newAppStoreGuid\(/);
    assert.match(appstoreSrc, /export async function registerAppStoreGuid\(/);
    assert.match(appstoreSrc, /export const guidRegistrar/);
    assert.match(wsSrc, /export function parseWsUrl\(/);
    assert.match(wsSrc, /export function wsPing\(url: string, payload: string, timeoutMs: number\): Promise<Buffer>/);
    // 域名勘误：HTTP 与 WS 不是同一主机，别把 use 写丢
    assert.ok(!appstoreSrc.includes('wss://yybadaccess.3g.qq.com'));
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * evolution 版牧场页的后端补充：
 * - 今日牧场收益（金券 / 松果 / 便便 / 经验）只累加观测到的正向增加；
 * - 牧场状态修订号每次成功执行动作 +1；
 * - 每日礼包动作 claimMallGift 已进入动作契约，报价签名按游戏日 + 商品 ID。
 */
function loadStats(dir) {
    const mock = (name, exports) => {
        const id = require.resolve(`../dist/${name}`);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    mock('config/runtime-paths', { getDataDir: () => dir });
    const statsPath = require.resolve('../dist/services/ranch/stats');
    delete require.cache[statsPath];
    return require(statsPath);
}

function withAccount(id, run) {
    const previous = process.env.FARM_ACCOUNT_ID;
    process.env.FARM_ACCOUNT_ID = id;
    try {
        return run();
    }
    finally {
        if (previous === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = previous;
    }
}

test('今日牧场收益：只记正向增加，减少与基线观测不计', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranch-earnings-'));
    try {
        withAccount('acc-earn-1', () => {
            const stats = loadStats(dir);
            stats.recordCurrencies({ 1007: 100, 1008: 8, 7002: 3 });
            let earnings = stats.getDailyEarnings();
            assert.deepEqual(earnings.amounts, { 1007: '0', 1008: '0', 7002: '0', 1102: '0' }, '首次观测只是基线');
            stats.recordCurrencies({ 1007: 130, 1008: 5, 7002: 11 });
            stats.recordExp(1000);
            stats.recordExp(1240);
            stats.recordExp(2000);
            stats.recordExp(1500);
            earnings = stats.getDailyEarnings();
            assert.equal(earnings.amounts['1007'], '30', '金券记增加额');
            assert.equal(earnings.amounts['1008'], '0', '松果减少不计');
            assert.equal(earnings.amounts['7002'], '8');
            assert.equal(earnings.amounts['1102'], '1000', '经验只累加观测到的增加，回落不计（首次观测为基线）');
            assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(earnings.day));
            assert.equal(earnings.revision > 0, true);
        });
    }
    finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('牧场状态修订号：每次成功执行动作 +1', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ranch-revision-'));
    try {
        withAccount('acc-rev-1', () => {
            const stats = loadStats(dir);
            assert.equal(stats.getRanchRevision(), 0);
            stats.bumpRanchRevision();
            stats.bumpRanchRevision();
            assert.equal(stats.getRanchRevision(), 2);
        });
    }
    finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('动作契约包含 claimMallGift，每日礼包报价签名按游戏日 + 商品 ID', () => {
    const contract = require('../dist/services/ranch/contract');
    assert.ok(contract.ACTIONS.includes('claimMallGift'));
    const mock = (name, exports) => {
        const id = require.resolve(`../dist/${name}`);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    mock('services/ranch/model', { quantity: v => String(v ?? 0), itemDto: (i) => ({ id: String(i.id), count: String(i.count) }),
        signature: (items) => JSON.stringify(items || []), error: (code, message) => Object.assign(new Error(message), { code }) });
    mock('services/ranch/transport', { rpc: async () => ({}), inScene: run => run({}) });
    mock('services/ranch/operation-state', { forCurrentAccount: () => ({ withLock: run => run(), spend: (_o, run) => run() }) });
    mock('services/ranch/daily-share', { getState: () => ({ dateKey: '2026-12-16', claimed: false }) });
    const benefit = require('../dist/services/ranch/daily-benefit');
    const sig = benefit.giftSignature();
    assert.match(sig, /^mallGift:\d{4}-\d{2}-\d{2}:\d+$/);
    assert.equal(benefit.giftSignature(), sig, '同一天签名稳定');
});

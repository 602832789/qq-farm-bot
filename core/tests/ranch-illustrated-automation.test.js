const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function harness() {
    const clock = { now: 1_000_000 };
    const auto = { ranch_illustrated: true, ranch_check_minutes: 30 };
    const quotes = [];
    const writes = [];
    const errors = [];
    const raw = { cells: { facilities: [] }, bag: {} };
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../models/store': { getAutomation: () => auto },
        './transport': { isUnlocked: () => true, inScene: fn => fn({}) },
        './state': { loadRaw: async () => raw, snapshot: () => ({ facilities: [], serverTime: clock.now }), inventory: () => [] },
        './actions': {
            prepareAction: async (_action, input) => {
                quotes.push(input.kind);
                if (clock.disableDuringQuote) auto.ranch_illustrated = false;
                return { expected: {}, label: '图鉴', costItems: [] };
            },
            operate: async (_action, input) => {
                // Model the existing persistent action guard: subsequent quotes must not resend.
                if (clock.pending) throw Object.assign(new Error('pending'), { code: 'PENDING_CONFIRMATION' });
                writes.push(input.kind);
                if (clock.unknown) { clock.pending = true; throw Object.assign(new Error('unknown'), { outcomeUnknown: true }); }
                return { status: 'confirmed' };
            },
        },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': { markTasksChanged() {} },
        './friends': { getInteractionQuotaResetAt: () => 0 },
        '../../utils/utils': { log: (...args) => errors.push(args), getServerTimeSec: () => clock.now / 1000 },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, process: { env: { FARM_ACCOUNT_ID: '1' } },
        Date: class extends Date { static now() { return clock.now; } },
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { clock, auto, quotes, writes, errors, routine: module.exports };
}

test('图鉴奖励由服务端通知驱动：noteBookReward 后才在下一轮领取两类奖励', async () => {
    const h = harness();
    // 本地语义：没有通知就一个请求都不发（上游的「每 5 分钟定期复查」本地已去掉，
    // 避免在没有奖励时反复报价）。初始状态必须是「今日无事可做」。
    assert.equal(h.routine.getRoutineState().doneToday, true);
    await h.routine.run();
    assert.deepEqual(h.quotes, []);

    assert.equal(h.routine.noteBookReward('normal', true), true, '首次通知应返回 true 并唤醒巡查');
    assert.equal(h.routine.noteBookReward('normal', true), false, '同一状态重复通知不再唤醒');
    h.routine.noteBookReward('giant', true);
    assert.equal(h.routine.getRoutineState().doneToday, false);

    await h.routine.run();
    assert.deepEqual(h.writes, ['normal', 'giant']);
    assert.equal(h.errors.some(args => args[2]?.result === 'error'), false);
    // 领完之后待办清空，再跑一轮不应重复写。
    await h.routine.run();
    assert.equal(h.writes.length, 2);
});

test('关闭图鉴开关时不报价，通知也不会写入', async () => {
    const h = harness(); h.auto.ranch_illustrated = false;
    h.routine.noteBookReward('normal', true);
    await h.routine.run(); assert.deepEqual(h.quotes, []);
    h.auto.ranch_illustrated = true; h.clock.disableDuringQuote = true;
    await h.routine.run(); assert.deepEqual(h.writes, []);
});

test('回包未知时保留待核对标记，下一轮继续受保护不重发', async () => {
    const h = harness(); h.clock.unknown = true;
    h.routine.noteBookReward('normal', true);
    await h.routine.run(); assert.deepEqual(h.writes, ['normal']);
    await h.routine.run(); assert.deepEqual(h.writes, ['normal']);
    assert.equal(h.clock.pending, true);
    // 服务端回报已领（available=false）才清除待办。
    h.routine.noteBookReward('normal', false);
    assert.equal(h.routine.getRoutineState().doneToday, true);
});

function benefitHarness(goodsList) {
    const filename = require.resolve('../dist/services/ranch/daily-benefit');
    const realRequire = createRequire(filename);
    const buys = [];
    const modules = {
        './transport': {
            rpc: async (route, input) => {
                if (route === 'canShop') return { goods_list: goodsList };
                if (route === 'buyCan') {
                    buys.push(input);
                    return {
                        success: true,
                        goods_id: input.goods_id,
                        reward_items: [{ id: 80021, count: 5 }],
                        purchase_limit: { limit_type: 1, bought_count: 1 },
                    };
                }
                throw new Error(route);
            },
            inScene: fn => fn({}),
        },
        './model': {
            quantity: value => String(value ?? ''),
            itemDto: item => ({ id: String(item?.id ?? ''), count: String(item?.count ?? '') }),
            signature: items => JSON.stringify((items || []).map(item => [String(item?.id), String(item?.count)])),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        './operation-state': {
            forCurrentAccount: () => ({
                withLock: fn => fn(),
                spend: (_quote, fn) => fn(),
            }),
        },
        './daily-share': { getState: () => ({ dateKey: '2026-12-07' }) },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports,
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { benefit: module.exports, buys };
}

function dailyGift(goodsId) {
    return {
        goods_id: goodsId,
        name: '每日福利',
        is_free: true,
        price: { id: 1004, count: 0 },
        purchase_limit: { limit_type: 1, limit_count: 1, bought_count: 0 },
        is_available: true,
        is_owned: false,
        ad_only: false,
        share: { share_only: false },
        reward_items: [{ id: 80021, count: 5 }],
    };
}

test('牧场每日福利：现网 goods_id=2013 可识别并按 2013 领取', async () => {
    const h = benefitHarness([dailyGift('2013'), dailyGift('2002')]);
    const state = await h.benefit.read();
    assert.equal(state.goodsId, '2013');
    assert.equal(state.available, true);
    assert.equal(state.reason, '');
    const claimed = await h.benefit.claim();
    assert.equal(claimed.claimed, true);
    assert.deepEqual(h.buys.map(buy => [buy.goods_id, buy.count]), [['2013', 1]]);
});

test('牧场每日福利：列表只有已下线的 2001 时不识别，也不发购买请求', async () => {
    const h = benefitHarness([dailyGift('2001')]);
    const state = await h.benefit.read();
    assert.equal(state.hasGift, false);
    assert.equal(state.available, false);
    const claimed = await h.benefit.claim();
    assert.equal(claimed.skipped, true);
    assert.deepEqual(h.buys, []);
});

test('牧场每日福利：找不到商品时日志只提示 2013，不再提及 2001', async () => {
    const h = benefitHarness([dailyGift('2002')]);
    const state = await h.benefit.read();
    assert.match(state.reason, /goods_id=2013/);
    assert.doesNotMatch(state.reason, /2001/);
    assert.equal(state.available, false);
});

function bookHarness(claimReply) {
    const filename = require.resolve('../dist/services/ranch/book');
    const realRequire = createRequire(filename);
    const replies = [];
    const modules = {
        './transport': { rpc: async (route, input) => {
            replies.push(route);
            // 本地定制：巨大图鉴领取只发 claimWeight，领取后不再发 weightBook 回读（见 CHANGELOG v3.50.x）。
            if (route === 'claimWeight') return typeof claimReply === 'function' ? claimReply(input) : claimReply;
            throw new Error(route);
        } },
        './model': { mutationMap: new Map(), quantity: String, signature: JSON.stringify,
            error: (code, message) => Object.assign(new Error(message), { code }) },
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports,
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { book: module.exports, replies };
}
const plan = { kind: 'giant', ids: [1], count: 1, levels: [{ id: 1, rewards: [{ id: 1002, count: 300 }] }] };
const giantOkReply = { claimed_ids: [1], rewards: [{ id: 1002, count: 300 }] };

test('giant claim 只发 claimWeight，不做 weightBook 回读', async () => {
    const h = bookHarness(giantOkReply);
    assert.equal((await h.book.claimBook(plan)).completed, 1);
    assert.deepEqual(h.replies, ['claimWeight']);
});

test('giant claim rejects when the reply ids or rewards do not match', async () => {
    await assert.rejects(bookHarness({ claimed_ids: [2], rewards: giantOkReply.rewards }).book.claimBook(plan), { code: 'RANCH_RESULT_UNKNOWN' });
    await assert.rejects(bookHarness({ claimed_ids: [1], rewards: [{ id: 1002, count: 1 }] }).book.claimBook(plan), { code: 'RANCH_RESULT_UNKNOWN' });
});

const assert = require('node:assert/strict');
const test = require('node:test');

const automation = require('../dist/services/activity-automation');

const EXPECTED_GROUP = {
    star_passport_claim: 'general',
    star_solar_claim: 'general',
    star_solar_quiz_claim: 'general',
    mall_coupon_gift_buy: 'general',
    qingmei_seed_claim: 'qingmei',
    qingmei_wine_brew: 'qingmei',
    qixi_bridge_build: 'qixi',
    qixi_sachet_gift: 'qixi',
    charity_flower_donate: 'charity',
    share_reward_share: 'share',
    share_reward_daily: 'share',
    share_reward_milestones: 'share',
    pet_diary_adopt: 'pet',
    pet_diary_feed: 'pet',
    pet_diary_draw: 'pet',
    pet_diary_seed_claim: 'pet',
    pet_diary_treasure_open: 'pet',
    rain_poem_bottle_buy: 'rain',
    rain_poem_summon_use: 'rain',
    milk_tea_cashier: 'milk',
    milk_tea_wages: 'milk',
    milk_tea_upgrade: 'milk',
    milk_tea_craft: 'milk',
    milk_tea_boost: 'milk',
    milk_tea_hire: 'milk',
    wish_sign_draw: 'wish',
    wish_sign_claim: 'wish',
};

test('活动操作按活动正确分组（一个活动一条调度，互不挤占预算）', () => {
    const ops = automation.buildOps();
    assert.ok(ops.length >= 27, `操作数异常：${ops.length}`);
    for (const op of ops) {
        const expected = EXPECTED_GROUP[op.key];
        if (!expected) continue;
        assert.equal(automation.groupForOp(op), expected, `${op.key} 应归到 ${expected}`);
    }
});

test('每个分组都能独立取到自己的操作表，分组之间没有交叉', () => {
    const keys = Object.keys(automation.ACTIVITY_GROUPS);
    const seen = new Map();
    for (const group of keys) {
        const ops = automation.buildOpsForGroup(group);
        for (const op of ops) {
            assert.equal(automation.groupForOp(op), group, `${op.key} 出现在错误分组 ${group}`);
            assert.ok(!seen.has(op.key), `${op.key} 同时属于 ${seen.get(op.key)} 与 ${group}`);
            seen.set(op.key, group);
        }
    }
    // 所有操作都必须有归属，不能因为漏配而从巡检里消失。
    const all = automation.buildOps().map(op => op.key);
    for (const key of all) assert.ok(seen.has(key), `${key} 没有归入任何分组`);
});

test('分组开关判定只看本组开关，关掉一个活动不影响其它活动', () => {
    const milkKeys = automation.automationKeysForGroup('milk');
    assert.ok(milkKeys.includes('milk_tea_cashier'));
    assert.ok(milkKeys.every(key => key.startsWith('milk_tea_')), 'milk 组不应混入别的活动开关');

    const snapshot = { milk_tea_cashier: true, qixi_bridge_build: true };
    assert.equal(automation.isGroupEnabled('milk', snapshot), true);
    assert.equal(automation.isGroupEnabled('qixi', snapshot), true);
    assert.equal(automation.isGroupEnabled('pet', snapshot), false);
    assert.equal(automation.isGroupEnabled('pet', {}), false);
});

test('秋祈良愿带上了活动窗口 ID，活动结束能被销毁', () => {
    const wishOps = automation.buildOpsForGroup('wish');
    assert.ok(wishOps.length > 0);
    for (const op of wishOps) {
        assert.ok(Array.isArray(op.activityIds) && op.activityIds.length > 0,
            `${op.key} 缺 activityIds，活动结束后无法自动销毁调度`);
    }
});

test('活动分组表与窗口 ID 一一对应（不会两个活动抢同一个窗口）', () => {
    const owner = new Map();
    for (const [group, meta] of Object.entries(automation.ACTIVITY_GROUPS)) {
        for (const id of meta.activityIds || []) {
            const existed = owner.get(id);
            assert.ok(!existed || existed === group, `窗口 ${id} 同时属于 ${existed} 与 ${group}`);
            owner.set(id, group);
        }
    }
});

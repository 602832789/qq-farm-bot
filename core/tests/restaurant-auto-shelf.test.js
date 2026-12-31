const test = require('node:test');
const assert = require('node:assert/strict');

const { planShelfKind } = require('../dist/services/restaurant/auto-shelf');

// 便捷构造：dish(id, kind, {level, exp, price, profit, available})
function dish(id, kind, opts = {}) {
    return {
        id, kind,
        level: opts.level ?? 1,
        exp: opts.exp ?? 0,
        price: opts.price ?? 0,
        profit: opts.profit ?? 0,
        available: opts.available ?? true,
    };
}

function slot(slotId, dishId, opts = {}) {
    return {
        slotId,
        dishId,
        remaining: opts.remaining ?? 0,
        capacity: opts.capacity ?? 10,
        unlocked: opts.unlocked ?? true,
        kind: opts.kind ?? 1,
    };
}

const baseOptions = { strategy: 'level', fallbackStrategy: 'level', preferredId: 0, allowStockLoss: false };

function dishMapOf(...dishes) {
    const map = new Map();
    for (const d of dishes) map.set(d.id, d);
    return map;
}

test('空槽按等级策略上架最优菜', () => {
    const slots = [slot(1, 0, { remaining: 0 })];
    const candidates = [
        dish(101, 1, { level: 3 }),
        dish(102, 1, { level: 9 }),
        dish(103, 1, { level: 5 }),
    ];
    const plan = planShelfKind(slots, candidates, new Set(), baseOptions, dishMapOf(...candidates));
    assert.ok(plan, '应产生上架计划');
    assert.equal(plan.slotId, 1);
    assert.equal(plan.fromDishId, 0);
    assert.equal(plan.toDishId, 102, '等级最高（9）应被选中');
    assert.match(plan.reason, /空槽上架/);
});

test('多槽时只作用于售价最低的槽（ReplaceDish 规则）', () => {
    // 槽1 当前售价 100（贵），槽2 当前售价 20（低）→ 目标应为槽2
    const cur1 = dish(201, 1, { level: 2, price: 100 });
    const cur2 = dish(202, 1, { level: 2, price: 20 });
    const best = dish(203, 1, { level: 8, price: 50 });
    const slots = [
        slot(1, 201, { kind: 1, remaining: 0 }),
        slot(2, 202, { kind: 1, remaining: 0 }),
    ];
    const candidates = [cur1, cur2, best];
    const plan = planShelfKind(slots, candidates, new Set([201, 202]), baseOptions, dishMapOf(...candidates));
    assert.ok(plan);
    assert.equal(plan.slotId, 2, '应换售价最低槽（20）');
    assert.equal(plan.toDishId, 203);
});

test('有库存且未允许带库存换菜时不换', () => {
    const cur = dish(301, 1, { level: 2, price: 30 });
    const best = dish(302, 1, { level: 9, price: 60 });
    const slots = [slot(1, 301, { remaining: 5 })];
    const plan = planShelfKind(slots, [cur, best], new Set([301]), baseOptions, dishMapOf(cur, best));
    assert.equal(plan, null, '库存未售完不应换菜');
});

test('允许带库存换菜时强换', () => {
    const cur = dish(301, 1, { level: 2, price: 30 });
    const best = dish(302, 1, { level: 9, price: 60 });
    const slots = [slot(1, 301, { remaining: 5 })];
    const opts = { ...baseOptions, allowStockLoss: true };
    const plan = planShelfKind(slots, [cur, best], new Set([301]), opts, dishMapOf(cur, best));
    assert.ok(plan);
    assert.equal(plan.fromDishId, 301);
    assert.equal(plan.toDishId, 302);
});

test('售罄后换成严格更优菜', () => {
    const cur = dish(401, 1, { level: 2, price: 30 });
    const best = dish(402, 1, { level: 9, price: 60 });
    const slots = [slot(1, 401, { remaining: 0 })];
    const plan = planShelfKind(slots, [cur, best], new Set([401]), baseOptions, dishMapOf(cur, best));
    assert.ok(plan);
    assert.equal(plan.toDishId, 402);
});

test('售罄但候选并不更优时不换（避免无意义来回换）', () => {
    const cur = dish(501, 1, { level: 9, price: 60 });
    const worse = dish(502, 1, { level: 2, price: 30 });
    const slots = [slot(1, 501, { remaining: 0 })];
    const plan = planShelfKind(slots, [cur, worse], new Set([501]), baseOptions, dishMapOf(cur, worse));
    assert.equal(plan, null);
});

test('preferred 策略优先放置指定菜品', () => {
    const best = dish(602, 1, { level: 9, price: 60 });
    const preferred = dish(601, 1, { level: 1, price: 10 });
    const slots = [slot(1, 0, { remaining: 0 })];
    const opts = { strategy: 'preferred', fallbackStrategy: 'level', preferredId: 601, allowStockLoss: false };
    const plan = planShelfKind(slots, [best, preferred], new Set(), opts, dishMapOf(best, preferred));
    assert.ok(plan);
    assert.equal(plan.toDishId, 601);
});

test('preferred 指定菜不可用时回退到评分策略', () => {
    const best = dish(602, 1, { level: 9, price: 60 });
    const slots = [slot(1, 0, { remaining: 0 })];
    const opts = { strategy: 'preferred', fallbackStrategy: 'level', preferredId: 999, allowStockLoss: false };
    const plan = planShelfKind(slots, [best], new Set(), opts, dishMapOf(best));
    assert.ok(plan);
    assert.equal(plan.toDishId, 602, '指定菜不在候选时回退按等级选最优');
});

test('未知在售菜品时整类跳过（不猜次低槽）', () => {
    // 槽1 菜品未出现在 dishById（未知），应整类跳过
    const slots = [slot(1, 777, { remaining: 0 })];
    const cand = dish(801, 1, { level: 9, price: 60 });
    const plan = planShelfKind(slots, [cand], new Set([777]), baseOptions, dishMapOf(cand));
    assert.equal(plan, null, '存在未知在售菜品时必须保守跳过');
});

test('仅同类候选参与，配餐不被主餐槽选中', () => {
    const main = dish(901, 1, { level: 9, price: 60 });
    const side = dish(902, 2, { level: 9, price: 60 });
    const slots = [slot(1, 0, { kind: 1, remaining: 0 })];
    const plan = planShelfKind(slots, [main, side], new Set(), baseOptions, dishMapOf(main, side));
    assert.ok(plan);
    assert.equal(plan.toDishId, 901, '主餐槽只能上架主餐');
});

test('未解锁槽位不参与规划', () => {
    const cand = dish(1001, 1, { level: 9, price: 60 });
    const slots = [slot(1, 0, { unlocked: false, remaining: 0 })];
    const plan = planShelfKind(slots, [cand], new Set(), baseOptions, dishMapOf(cand));
    assert.equal(plan, null);
});

test('新增上架配置项通过归一化且进入白名单', () => {
    const { normalizeRestaurantSetting } = require('../dist/config/restaurant-automation');
    const { ALLOWED_AUTOMATION_KEYS } = require('../dist/models/store/shared-state');
    assert.equal(normalizeRestaurantSetting('restaurant_dish_strategy', 'profit'), 'profit');
    assert.equal(normalizeRestaurantSetting('restaurant_fallback_strategy', 'exp'), 'exp');
    assert.equal(normalizeRestaurantSetting('restaurant_main_dish', '123'), 123);
    assert.equal(normalizeRestaurantSetting('restaurant_side_dish', ''), 0);
    assert.throws(() => normalizeRestaurantSetting('restaurant_dish_strategy', 'bad'));
    assert.throws(() => normalizeRestaurantSetting('restaurant_main_dish', '-1'));
    for (const key of ['restaurant_auto_shelf', 'restaurant_auto_recycle', 'restaurant_dish_strategy', 'restaurant_fallback_strategy',
        'restaurant_main_dish', 'restaurant_side_dish', 'restaurant_allow_stock_loss']) {
        assert.ok(ALLOWED_AUTOMATION_KEYS.has(key), `白名单缺 ${key}`);
    }
});

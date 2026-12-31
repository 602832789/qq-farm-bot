const test = require('node:test');
const assert = require('node:assert/strict');

const { activeStudyTaskTargets } = require('../dist/services/restaurant/study-targets');
const {
    countStoves,
    computeHireRoleTargets,
    computeRebalanceRoleTargets,
    planStaffRoleRebalance,
} = require('../dist/services/restaurant/staff-roles');

// ============ 定向偷师目标解析 ============

const DISHES = [
    { dish_id: 1001, name: '糖醋里脊' },
    { dish_id: 1002, name: '宫保鸡丁' },
    { dish_id: 1003, name: '蛋炒饭' },
    { dish_id: 1004, name: '酸辣汤' },
];

test('从任务 params 解析定向偷师：菜谱 ID + 好友 GID', () => {
    const tasks = [{
        desc: '在好友 29309 的餐厅偷师『糖醋里脊』',
        params: ['29309', '1001', '1'],
        progress: 0,
        total_progress: 1,
        is_claimed: false,
        is_unlocked: true,
    }];
    const targets = activeStudyTaskTargets(tasks, DISHES);
    assert.equal(targets.length, 1);
    assert.deepEqual(targets[0], { gid: '29309', recipeId: 1001, recipeName: '糖醋里脊' });
});

test('旧回包无结构化 params 时从描述识别菜名与 GID', () => {
    const tasks = [{
        desc: '在好友 GID: 887766 的餐厅偷师「宫保鸡丁」',
        params: [],
        progress: 0,
        total_progress: 1,
        is_claimed: false,
        is_unlocked: true,
    }];
    const targets = activeStudyTaskTargets(tasks, DISHES);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].gid, '887766');
    assert.equal(targets[0].recipeId, 1002);
});

test('camelCase 任务字段（toObject 结果）同样可解析', () => {
    const tasks = [{
        desc: '在好友 55667 的餐厅偷师『蛋炒饭』',
        params: ['1003', '55667'],
        progress: 0,
        totalProgress: 1,
        isClaimed: false,
        isUnlocked: true,
    }];
    const targets = activeStudyTaskTargets(tasks, DISHES);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].gid, '55667');
    assert.equal(targets[0].recipeId, 1003);
});

test('已领取 / 未解锁 / 已完成 / 非偷师任务均跳过', () => {
    const base = { desc: '在好友 29309 的餐厅偷师『糖醋里脊』', params: ['29309', '1001'], total_progress: 1, is_unlocked: true };
    const tasks = [
        { ...base, is_claimed: true, progress: 0 },
        { ...base, is_unlocked: false, progress: 0 },
        { ...base, progress: 1 },
        { desc: '在好友 29309 的餐厅消费 100 金币', params: ['29309'], progress: 0, total_progress: 1, is_unlocked: true },
        { desc: '去好友餐厅偷师', params: [], progress: 0, total_progress: 1, is_unlocked: true },
        null,
    ];
    assert.deepEqual(activeStudyTaskTargets(tasks, DISHES), []);
});

test('同一 gid+菜谱 去重，多目标保留顺序', () => {
    const tasks = [
        { desc: '在好友 11 的餐厅偷师『糖醋里脊』', params: ['11', '1001'], progress: 0, total_progress: 1, is_unlocked: true },
        { desc: '在好友 11 的餐厅偷师『糖醋里脊』', params: ['11', '1001'], progress: 0, total_progress: 2, is_unlocked: true },
        { desc: '在好友 22 的餐厅偷师『酸辣汤』', params: ['22', '1004'], progress: 0, total_progress: 1, is_unlocked: true },
    ];
    const targets = activeStudyTaskTargets(tasks, DISHES);
    assert.deepEqual(targets.map(t => `${t.gid}:${t.recipeId}`), ['11:1001', '22:1004']);
});

// ============ 员工岗位配比 ============

const cfg = require('../dist/config/restaurantConfig');
const STOVE_ITEM_ID = cfg.furniture.find(f => f.furniture_type === '灶台').id;
const TABLE_ITEM_ID = cfg.furniture.find(f => f.furniture_type === '桌椅').id;

function restaurantWithStoves(n) {
    const furnitures = [];
    for (let i = 0; i < n; i++) furnitures.push({ instance_id: i + 1, item_id: STOVE_ITEM_ID });
    furnitures.push({ instance_id: 100, item_id: TABLE_ITEM_ID });
    return { layout: { furnitures } };
}

function overviewWith(opts = {}) {
    const capacity = opts.capacity ?? 6;
    const staffs = (opts.jobs || []).map((job, idx) => ({
        employment_id: 1000 + idx,
        job,
        can_change_job: true,
        profile: { name: `员工${idx + 1}` },
        buffs: [],
    }));
    const quotas = opts.quotas || [
        { job: 1, count: 0, max: 0 },
        { job: 2, count: 0, max: 0 },
        { job: 3, count: 0, max: 1 },
    ];
    return { employer_state: { staffs, max_staffs: capacity, quotas } };
}

test('countStoves 只统计灶台；布局缺失返回 null', () => {
    assert.equal(countStoves(restaurantWithStoves(3)), 3);
    assert.equal(countStoves({ layout: { furnitures: [{ item_id: TABLE_ITEM_ID }] } }), 0);
    assert.equal(countStoves({}), null);
    assert.equal(countStoves(null), null);
});

test('雇佣目标：厨师=灶台数、安保=1、服务员=剩余名额', () => {
    const targets = computeHireRoleTargets(overviewWith({ capacity: 6 }), restaurantWithStoves(3));
    assert.ok(targets);
    assert.equal(targets.stoveCount, 3);
    assert.equal(targets[1], 3, '厨师 = 灶台数');
    assert.equal(targets[3], 1, '安保 1 人');
    assert.equal(targets[2], 2, '服务员 = 6 - 3 - 1');
});

test('灶台数超容量时厨师上限被容量与安保预留压缩', () => {
    const targets = computeHireRoleTargets(overviewWith({ capacity: 3 }), restaurantWithStoves(5));
    assert.equal(targets[1], 2, '容量 3 预留 1 名安保后厨师最多 2');
    assert.equal(targets[3], 1);
    assert.equal(targets[2], 0);
});

test('quota.max=0 视为无单岗上限、max>0 生效封顶', () => {
    const quotas = [
        { job: 1, count: 0, max: 0 },
        { job: 2, count: 0, max: 1 },
        { job: 3, count: 0, max: 0 },
    ];
    const targets = computeHireRoleTargets(overviewWith({ capacity: 6, quotas }), restaurantWithStoves(3));
    assert.equal(targets[3], 1, 'quota.max=0 视为无单岗上限，安保仍为 1');
    assert.equal(targets[2], 1, '服务员受 max=1 封顶');
});

test('已超配的厨师不计入服务员可用名额（reservedChef 取现有与目标较大值）', () => {
    // 现有 4 名厨师（灶台只有 2 个），容量 6 → 安保 1，服务员 = 6 - 4 - 1 = 1
    const targets = computeHireRoleTargets(overviewWith({ capacity: 6, jobs: [1, 1, 1, 1] }), restaurantWithStoves(2));
    assert.equal(targets[1], 2);
    assert.equal(targets[2], 1);
});

test('换岗目标：未勾选岗位保留现有员工，只在勾选岗位间分配剩余容量', () => {
    // 允许 1/2 号岗位，现有 1 名安保（未勾选 → 固定占 1 席），容量 5 → 剩余 4
    const targets = computeRebalanceRoleTargets(
        overviewWith({ capacity: 5, jobs: [3, 1, 2] }),
        restaurantWithStoves(2),
        [1, 2],
    );
    assert.equal(targets[3], 0, '未勾选岗位目标为 0，不参与再分配');
    assert.equal(targets[1], 2, '厨师 = 灶台数 2');
    assert.equal(targets[2], 2, '剩余 4 - 厨师 2 = 服务员 2');
});

test('换岗计划：超配厨师转岗到缺人的服务员，按特长择岗', () => {
    // 灶台 1 个，容量 3 → 厨师 1、安保 1、服务员 1；现有 3 名厨师（1 个带服务员特长）
    const overview = overviewWith({ capacity: 3, jobs: [1, 1, 1] });
    overview.employer_state.quotas = [
        { job: 1, count: 0, max: 0 },
        { job: 2, count: 0, max: 0 },
        { job: 3, count: 0, max: 1 },
    ];
    // 第三名厨师带「服务员」专属特长
    overview.employer_state.staffs[2].buffs = [{ type: 1, grade: 2, effect_value: 50, scope_kind: 2, scope_role: 2 }];
    overview.employer_state.staffs[2].profile.name = '小服';
    const plans = planStaffRoleRebalance(overview, restaurantWithStoves(1));
    assert.equal(plans.length, 2, '超配的 2 名厨师应被调出');
    const special = plans.find(p => p.name === '小服');
    assert.ok(special, '带服务员特长的员工必须进入换岗计划');
    assert.equal(special.to, 2, '按特长优先调去服务员');
    const outro = plans.find(p => p.name !== '小服');
    assert.equal(outro.to, 3, '另一名无特长厨师补安保');
});

test('can_change_job=false 的员工不参与换岗', () => {
    const overview = overviewWith({ capacity: 3, jobs: [1, 1, 1] });
    for (const staff of overview.employer_state.staffs) staff.can_change_job = false;
    assert.deepEqual(planStaffRoleRebalance(overview, restaurantWithStoves(1)), []);
});

test('布局不可读时不产生换岗计划（不影响旧行为）', () => {
    assert.equal(computeHireRoleTargets(overviewWith({ capacity: 6 }), {}), null);
    assert.deepEqual(planStaffRoleRebalance(overviewWith({ capacity: 3, jobs: [1, 1, 1] }), null), []);
});

test('配置项 restaurant_auto_rebalance_staff 归一化且进入白名单', () => {
    const { normalizeRestaurantSetting, RESTAURANT_OWN_SWITCH_KEYS } = require('../dist/config/restaurant-automation');
    const { ALLOWED_AUTOMATION_KEYS } = require('../dist/models/store/shared-state');
    assert.equal(normalizeRestaurantSetting('restaurant_auto_rebalance_staff', true), true);
    assert.equal(normalizeRestaurantSetting('restaurant_auto_rebalance_staff', 0), false);
    assert.ok(RESTAURANT_OWN_SWITCH_KEYS.includes('restaurant_auto_rebalance_staff'));
    assert.ok(ALLOWED_AUTOMATION_KEYS.has('restaurant_auto_rebalance_staff'));
});

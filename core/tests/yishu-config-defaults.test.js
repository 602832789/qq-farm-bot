/**
 * 以薯换福面板配置项的归一化闸门。
 *
 * 为什么单独一组：这批字段是照新版面板（脚本配置 v1.0.2）补的，
 * 默认值一旦被 cloneAccountConfig 吞掉，界面显示「23:00」而后端实际是「不限时段」，
 * 排查时完全看不出问题——所以默认值、显式空值、脏值三种情况都钉在这里。
 */
const assert = require('node:assert/strict');
const test = require('node:test');

const { cloneAccountConfig, DEFAULT_ACCOUNT_CONFIG } = require('../dist/models/store/shared-state');
const { applyConfigSnapshot } = require('../dist/models/store/account-config');

function yishu(config = {}) {
    return cloneAccountConfig(config).automation;
}

test('空配置取新面板的默认值', () => {
    const a = yishu({});
    assert.equal(a.yishu_claim_seed, true);
    assert.equal(a.yishu_share, true);
    assert.equal(a.yishu_claim_commission, true);
    assert.equal(a.yishu_auto_sell, true);
    assert.equal(a.yishu_commission_interval_hours, 6);
    assert.equal(a.yishu_scan_interval_minutes, 120);
    assert.equal(a.yishu_sell_min_gain, 1);
    assert.equal(a.yishu_sell_keep_count, 0);
    assert.equal(a.yishu_sell_after_time, '23:00');
    assert.equal(a.yishu_sell_fallback_own, true);
    assert.equal(a.yishu_scan_friend_limit, 50);
    assert.equal(a.yishu_sell_min_count, 1);
});

test('对齐上游后已删除的键不再出现在默认配置里', () => {
    const a = yishu({});
    for (const key of ['yishu_enabled', 'yishu_scan_enabled', 'yishu_quick_sell_enabled', 'yishu_quick_sell_price', 'yishu_scan_interval_hours'])
        assert.equal(Object.hasOwn(a, key), false, `${key} 已按对齐上游删除，不应再留在默认配置里`);
});

// ---------- 存量迁移：老默认 20 抬到 50，只做一次 ----------

test('存量配置里的老默认值 20 抬到 50，并打上迁移标记', () => {
    const a = yishu({ automation: { yishu_scan_friend_limit: 20 } });
    assert.equal(a.yishu_scan_friend_limit, 50, '老默认 20 应抬到 50');
    assert.equal(a.yishu_scan_limit_migrated, true, '迁移完必须留标记，否则下次还会再抬一次');
});

test('已迁移过的账号显式设置 20 不会被再次抬到 50', () => {
    const a = yishu({ automation: { yishu_scan_friend_limit: 20, yishu_scan_limit_migrated: true } });
    assert.equal(a.yishu_scan_friend_limit, 20, '用户主动改回 20 必须保留');
});

test('非默认值（如 30）不动，避免把用户自定义值当成老默认', () => {
    const a = yishu({ automation: { yishu_scan_friend_limit: 30 } });
    assert.equal(a.yishu_scan_friend_limit, 30);
});

// ---------- 比价间隔折算：本地旧 hours 一次性折进 minutes ----------

test('旧配置的比价间隔按 hours * 60 折算进分钟字段，hours 被删掉', () => {
    const a = yishu({ automation: { yishu_scan_interval_hours: 2 } });
    assert.equal(a.yishu_scan_interval_minutes, 120, '2 小时应折算成 120 分钟');
    assert.equal(Object.hasOwn(a, 'yishu_scan_interval_hours'), false, 'hours 字段应被迁移删除');
});

test('用户自定义的比价小时数同样按实际值折算，不回落到默认', () => {
    const a = yishu({ automation: { yishu_scan_interval_hours: 3 } });
    assert.equal(a.yishu_scan_interval_minutes, 180, '3 小时应折算成 180 分钟，不能被默认 120 覆盖');
});

test('折算结果超界时按分钟区间夹取', () => {
    // 48 小时 = 2880 分钟 > 720 上限，应夹到 720。
    const a = yishu({ automation: { yishu_scan_interval_hours: 48 } });
    assert.equal(a.yishu_scan_interval_minutes, 720);
});

test('没有 hours 的配置保留原有分钟值', () => {
    const a = yishu({ automation: { yishu_scan_interval_minutes: 45 } });
    assert.equal(a.yishu_scan_interval_minutes, 45);
});

test('显式留空的出售时间保持不限时段', () => {
    const a = yishu({ automation: { yishu_sell_after_time: '' } });
    assert.equal(a.yishu_sell_after_time, '');
});

test('出售时间的脏值归一成 HH:MM，非法值退化为不限时段', () => {
    assert.equal(yishu({ automation: { yishu_sell_after_time: '7:5' } }).yishu_sell_after_time, '07:05');
    assert.equal(yishu({ automation: { yishu_sell_after_time: '25:99' } }).yishu_sell_after_time, '23:59');
    assert.equal(yishu({ automation: { yishu_sell_after_time: 'abc' } }).yishu_sell_after_time, '');
});

test('数值项超界被夹回区间，不会把间隔算成 0', () => {
    const a = yishu({
        automation: {
            yishu_commission_interval_hours: 999,
            yishu_scan_interval_minutes: '0',
            yishu_sell_min_gain: 'abc',
            yishu_sell_keep_count: -5,
            yishu_scan_friend_limit: 1000,
        },
    });
    assert.equal(a.yishu_commission_interval_hours, 48);
    assert.equal(a.yishu_scan_interval_minutes, 5);
    // 'abc' 解析不出数字时退回区间下限 0（前端输入框清空就是这种值）。
    assert.equal(a.yishu_sell_min_gain, 0);
    assert.equal(a.yishu_sell_keep_count, 0);
    assert.equal(a.yishu_scan_friend_limit, 200);
});

test('默认配置对象本身与归一化结果一致（防止只改一处）', () => {
    const defaults = DEFAULT_ACCOUNT_CONFIG.automation;
    const cloned = yishu({});
    for (const key of Object.keys(defaults)) {
        if (!key.startsWith('yishu_')) continue;
        assert.deepEqual(cloned[key], defaults[key], `默认值不一致: ${key}`);
    }
});

// ---------- 保存链路：applyConfigSnapshot 的兜底分支会把未知键当布尔 ----------

test('保存快照后出售时间仍是字符串，数值项仍是数字（不会被 !!v 变成 true）', () => {
    const saved = applyConfigSnapshot({
        automation: {
            yishu_sell_after_time: '22:30',
            yishu_commission_interval_hours: 12,
            yishu_scan_interval_minutes: 180,
            yishu_sell_min_gain: 5,
            yishu_sell_keep_count: 7,
            yishu_scan_friend_limit: 30,
            yishu_sell_min_count: 2,
        },
    }, { persist: false, accountId: '' });
    const a = saved.automation;
    assert.equal(a.yishu_sell_after_time, '22:30');
    assert.equal(typeof a.yishu_sell_after_time, 'string');
    assert.equal(a.yishu_commission_interval_hours, 12);
    assert.equal(a.yishu_scan_interval_minutes, 180);
    assert.equal(a.yishu_sell_min_gain, 5);
    assert.equal(a.yishu_sell_keep_count, 7);
    assert.equal(a.yishu_scan_friend_limit, 30);
    assert.equal(a.yishu_sell_min_count, 2);
});

test('保存时显式留空的出售时间不会被默认值改回 23:00', () => {
    const saved = applyConfigSnapshot({
        automation: { yishu_sell_after_time: '' },
    }, { persist: false, accountId: '' });
    assert.equal(saved.automation.yishu_sell_after_time, '');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sharedState = require('../dist/models/store/shared-state');
const { normalizeAutomationValue, normalizeAccountConfig, DEFAULT_ACCOUNT_CONFIG } = sharedState;

test('同游邀请 / 接受白名单是数组键：保存与读档两条链路都保持字符串数组，不会被 !!v 折成 true', () => {
    for (const key of ['travel_auto_invite_uids', 'travel_auto_accept_uids']) {
        assert.deepEqual(normalizeAutomationValue(key, ['10001', '10002', '10001', '12', 'abc', ''], []), ['10001', '10002']);
        assert.deepEqual(normalizeAutomationValue(key, true, []), [], `${key} 非数组输入回到空数组`);
        assert.deepEqual(normalizeAutomationValue(key, undefined, []), []);
        // 读档链路（normalizeAccountConfig）有自己的分支表，同样不能折成布尔
        const cfg = normalizeAccountConfig({ automation: { [key]: ['10001', '10001', 'bad'] } });
        assert.deepEqual(cfg.automation[key], ['10001'], `${key} 读档后仍是数组`);
        const empty = normalizeAccountConfig({ automation: { [key]: true } });
        assert.deepEqual(empty.automation[key], [], `${key} 非法存档回到空数组`);
    }
});

test('旅行自动化开关集合与上游 li 一致：本地定制键与川蜀独立开关已移除', () => {
    const automation = DEFAULT_ACCOUNT_CONFIG.automation;
    for (const key of [
        'travel_auto_enabled',
        'travel_auto_claim_letter',
        'travel_auto_claim_settle',
        'travel_auto_claim_pass',
        'travel_auto_claim_initial',
        'travel_auto_claim_card',
        'travel_auto_invite',
        'travel_auto_accept_invite',
        'travel_auto_invite_uids',
        'travel_auto_accept_uids',
    ])
        assert.ok(key in automation, `默认配置缺少 ${key}`);
    for (const gone of [
        'chuanshu_auto_claim_pass',
        'travel_auto_unlock_cards',
        'travel_auto_prioritize_owned_food',
        'travel_auto_carry_valuable_toy',
    ])
        assert.ok(!(gone in automation), `默认配置不应再含 ${gone}`);
    assert.deepEqual(automation.travel_auto_invite_uids, []);
    assert.deepEqual(automation.travel_auto_accept_uids, []);
});

test('worker 只由旅行自动化调度器驱动战令领取，不再启动川蜀独立调度器', () => {
    const worker = fs.readFileSync(path.join(__dirname, '../src/core/worker.ts'), 'utf8');
    assert.ok(!worker.includes('startChuanshuAutomationTimer'), '川蜀独立调度器调用点应已删除');
    assert.match(worker, /require\('\.\.\/services\/travel-auto'\)/);
    assert.ok((worker.match(/startTravelTimer\(/g) || []).length >= 1, '旅行自动化调度器仍由 worker 启动');
});

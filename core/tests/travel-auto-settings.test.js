const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sharedState = require('../dist/models/store/shared-state');
const { normalizeAutomationValue, normalizeAccountConfig, DEFAULT_ACCOUNT_CONFIG } = sharedState;

 test('同游邀请 / 接受白名单保存并读回后仍为数组', () => {
    const accountConfig = require('../dist/models/store/account-config');
    for (const key of ['travel_auto_invite_uids', 'travel_auto_accept_uids']) {
        assert.deepEqual(normalizeAutomationValue(key, ['10001', '10002', '10001', '12', 'abc', ''], []), ['10001', '10002']);
        assert.deepEqual(normalizeAutomationValue(key, true, []), []);
        const saved = accountConfig.applyConfigSnapshot({ automation: { [key]: ['10001', '10002'] } }, { persist: false, accountId: '' });
        assert.deepEqual(saved.automation[key], ['10001', '10002'], `${key} 设置保存后保留数组`);
        const loaded = normalizeAccountConfig({ automation: { [key]: ['10001', '10001', 'bad'] } });
        assert.deepEqual(loaded.automation[key], ['10001'], `${key} 读档后仍是数组`);
        assert.deepEqual(normalizeAccountConfig({ automation: { [key]: true } }).automation[key], []);
    }
});

test('同游白名单默认配置为数组；川蜀战令为独立活动开关', () => {
    const automation = DEFAULT_ACCOUNT_CONFIG.automation;
    assert.deepEqual(automation.travel_auto_invite_uids, []);
    assert.deepEqual(automation.travel_auto_accept_uids, []);
    assert.equal(automation.chuanshu_auto_claim_pass, true);
});

test('川蜀战令调度与领取受独立开关控制，不依赖旅行总开关', async () => {
    const { isChuanshuAutomationEnabled, runChuanshuPassAutomation } = require('../dist/services/travel-auto');
    assert.equal(isChuanshuAutomationEnabled({ chuanshu_auto_claim_pass: true, travel_auto_enabled: false }), true);
    assert.equal(isChuanshuAutomationEnabled({ chuanshu_auto_claim_pass: false, travel_auto_enabled: true }), false);

    let reads = 0;
    let claims = 0;
    const logs = [];
    const deps = {
        getTravelPass: async () => { reads++; return { claimable: [1, 2] }; },
        claimTravelPass: async () => { claims++; return { ok: true, claimed: [1, 2] }; },
        log: (...args) => logs.push(args),
    };
    const disabled = await runChuanshuPassAutomation({ chuanshu_auto_claim_pass: false }, deps);
    assert.equal(disabled.reason, 'disabled');
    assert.equal(reads, 0);
    const enabled = await runChuanshuPassAutomation({ chuanshu_auto_claim_pass: true, travel_auto_enabled: false }, deps);
    assert.equal(enabled.claimed, 1);
    assert.equal(enabled.tiers, 2);
    assert.equal(reads, 1);
    assert.equal(claims, 1);
    assert.equal(logs.at(-1)[2].event, '川蜀纪行自动');
});

test('活动模块有川蜀战令入口，好友选择含搜索和已选名单展示', () => {
    const panel = fs.readFileSync(path.join(__dirname, '../../web/src/components/settings/AccountFeatureSettings.vue'), 'utf8');
    assert.match(panel, /'chuanshu_auto_claim_pass'/);
    assert.match(panel, /v-model="automation\.automation\.chuanshu_auto_claim_pass"/);
    assert.match(panel, /friendFilter/);
    assert.match(panel, /selectedInteractionFriends/);
    assert.match(panel, /selectedInviteFriends/);
    assert.match(panel, /selectedAcceptFriends/);
});

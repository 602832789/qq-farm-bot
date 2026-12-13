import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const automationForm = read('../src/components/settings/AutomationSettingsForm.vue')
const settingsPage = read('../src/views/Settings.vue')
const settingStore = read('../src/stores/setting.ts')
const petPage = read('../src/views/Pet.vue')
const dataProvider = read('../../core/src/runtime/data-provider.ts')
const accountRoutes = read('../../core/src/controllers/admin/account-routes.ts')
const accountConfig = read('../../core/src/models/store/account-config.ts')
const sharedState = read('../../core/src/models/store/shared-state.ts')
const configTypes = read('../../core/src/types/config.ts')

// v3.53.0 上游重构：设置页 automation 模块由 AutomationSettingsForm 渲染
// （AccountFeatureSettings 已删），川蜀纪行战令领取并入常驻旅行循环——
// 键位从活动面板的 chuanshu_auto_claim_pass 收敛为 travel_auto_claim_pass。
test('automation 模块链路完整：旅行开关在上游表单里可达，战令键位收敛为 travel_auto_claim_pass', () => {
  for (const marker of [
    'automation.travel_auto_enabled',
    'automation.travel_auto_claim_letter',
    'automation.travel_auto_claim_settle',
    'automation.travel_auto_claim_pass',
    'automation.travel_auto_claim_initial',
    'automation.travel_auto_claim_card',
    'automation.travel_auto_guard_swap',
    'automation.travel_auto_buy_food',
    'automation.travel_auto_buy_allow_gold',
    'automation.travel_auto_buy_allow_coupon',
    'automation.travel_auto_buy_allow_diamond',
    'automation.travel_auto_invite',
    'automation.travel_auto_accept_invite',
    'automation.travel_auto_prioritize_owned_food',
    'automation.travel_auto_carry_valuable_toy',
    'automation.travel_auto_unlock_cards',
  ])
    assert.ok(automationForm.includes(marker), `AutomationSettingsForm 缺少 ${marker}`)

  // 旧键不再出现在任何一端（上游 1a33b5b2 已删 chuanshu_auto_claim_pass 独立调度）
  assert.ok(!automationForm.includes('chuanshu_auto_claim_pass'), '旧键 chuanshu_auto_claim_pass 不能再出现在设置表单')
  assert.ok(!settingStore.includes('chuanshu_auto_claim_pass'), '旧键不能再出现在前端类型')
  assert.ok(!configTypes.includes('chuanshu_auto_claim_pass'), '旧键不能再出现在后端类型')
  assert.ok(sharedState.includes('travel_auto_claim_pass: true'), '旅行战令开关进入 automation 默认配置（并入常驻旅行循环，默认开）')
  assert.ok(configTypes.includes('travel_auto_claim_pass: boolean'), '后端配置类型含旅行战令开关')
  assert.ok(settingStore.includes('travel_auto_claim_pass?: boolean'), '前端配置类型含旅行战令开关')
})

// 回归：黄金虫「保留数量 / 单轮上限」两个输入框此前只在 UI 上存在，
// 前后端白名单、默认值、GET 接口全都没有这两个键，填了刷新就回到默认。
test('黄金虫策略与邮箱时刻的设置链路前后端完整接线（本地定制）', () => {
  for (const [name, source] of [
    ['config types', configTypes],
    ['shared-state', sharedState],
    ['account-config', accountConfig],
    ['data-provider', dataProvider],
    ['account-routes', accountRoutes],
    ['setting store', settingStore],
    ['settings page', settingsPage],
  ]) {
    assert.ok(source.includes('goldenBugKeepCount'), `${name} 缺少 goldenBugKeepCount`)
    assert.ok(source.includes('goldenBugRoundLimit'), `${name} 缺少 goldenBugRoundLimit`)
  }
  // 三个关键白名单/快照节点必须真的把字段写进去，而不只是出现在注释里
  assert.ok(settingStore.includes(`'goldenBugKeepCount',`))
  assert.ok(dataProvider.includes(`'goldenBugRoundLimit',`))
  assert.ok(accountConfig.includes('goldenBugKeepCount: Math.max'))
  assert.ok(sharedState.includes('goldenBugRoundLimit: 24'))
  // GET /api/settings 必须下发邮箱时刻，否则刷新页面输入框会退回默认 10 点
  assert.ok(accountRoutes.includes('emailClaimHour, goldenBugKeepCount, goldenBugRoundLimit } });'))
  assert.ok(settingStore.includes('goldenBugKeepCount: data.goldenBugKeepCount'))
  assert.ok(settingsPage.includes('localAutomationSettings.value.goldenBugRoundLimit'))
})

test('自动化保存走上游 saveAutomationSettings，静默开关不弹窗', () => {
  assert.ok(settingsPage.includes('async function saveAutomationSettings()'))
  // AutomationSettingsForm 的卡片开关 emit('save') 后直接调 saveAutomationSettings；
  // 上游形态里没有 quiet 参数，弹窗逻辑由表单自身控制。
  assert.ok(settingsPage.includes('@save="saveAutomationSettings"'))
})

test('切页签不覆盖资本模式草稿，设置保存不冲掉下线提醒草稿', () => {
  assert.doesNotMatch(petPage, /watch\(\[currentAccountId, tab\], load\)/)
  assert.ok(petPage.includes('watch(currentAccountId, load)'))
  assert.ok(petPage.includes('watch(tab, (next) =>'))
  // 上游重写后 watch 目标是全量 settings（deep），草稿保护移进 syncLocalOfflineSettings：
  // 非 force 且快照有差异时只同步渠道连接字段，不整体覆盖 localOffline 草稿。
  assert.ok(settingsPage.includes('function syncLocalOfflineSettings(force = false)'))
  assert.ok(settingsPage.includes('if (!force && savedOfflineSnapshot.value && getOfflineGeneralSnapshot(localOffline.value) !== savedOfflineSnapshot.value)'), '草稿有未保存修改时不整体覆盖')
  assert.ok(settingsPage.includes('...localOffline.value,'), '保护分支只同步渠道字段')
})

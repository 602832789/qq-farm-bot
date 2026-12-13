import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const repo = new URL('../../', import.meta.url)
const read = file => readFileSync(new URL(file, repo), 'utf8')

const defaults = read('core/src/models/store/shared-state.ts')
const config = read('core/src/types/config.ts')
const settingTypes = read('web/src/stores/setting.ts')
// AccountFeatureSettings 已删除，开关入口统一迁到 AutomationSettingsForm.vue。
const modules = read('web/src/components/settings/AutomationSettingsForm.vue')
const panel = read('web/src/components/IllustratedPanel.vue')
const switches = read('web/src/components/illustrated/IllustratedAutomationSwitches.vue')
const service = read('core/src/services/illustrated-auto.ts')
const worker = read('core/src/core/worker.ts')

test('三个图鉴开关进入配置白名单与类型定义', () => {
  for (const key of ['illustrated_auto_claim_rewards', 'illustrated_auto_buy_missing_seeds', 'illustrated_buy_skip_bag']) {
    assert.match(defaults, new RegExp(`${key}:`), `${key} 在默认配置里`)
    assert.match(config, new RegExp(`${key}: boolean;`), `${key} 在后端类型里`)
    assert.match(settingTypes, new RegExp(`${key}\\?: boolean`), `${key} 在前端类型里`)
  }
  assert.match(defaults, /illustrated_buy_skip_bag: true,/, '一键购买默认跳过背包已有种子')
  assert.match(defaults, /illustrated_auto_buy_missing_seeds: false,/, '自动购买默认关闭，避免误花金币')
})

test('设置表单提供四个图鉴开关与两条链路的说明', () => {
  assert.match(modules, /收藏图鉴|图鉴/)
  // 总开关：illustrated-automation.ts 只认 farm_illustrated，默认 true、每 5 分钟巡检一次。
  assert.match(modules, /v-model="settings\.automation\.farm_illustrated" label="自动领取图鉴奖励"/)
  assert.match(modules, /v-model="settings\.automation\.illustrated_auto_claim_rewards" label="每日自动领取图鉴奖励"/)
  assert.match(modules, /v-model="settings\.automation\.illustrated_auto_buy_missing_seeds" label="自动购买未点亮种子"/)
  assert.match(modules, /v-model="settings\.automation\.illustrated_buy_skip_bag" label="一键购买跳过背包已有"/)
  // 两条链路必须分开呈现：高频巡检（farm_illustrated）≠ 每日一次性任务（illustrated_*）。
  assert.match(modules, /两条链路互不替代/)
})

test('图鉴开关挂在真渲染的设置表单里', () => {
  const settings = read('web/src/views/Settings.vue')
  const ranchStrategy = read('web/src/views/RanchStrategy.vue')
  // Settings.vue 引用 AutomationSettingsForm（上游架构：设置页自动化表单唯一入口）。
  assert.match(settings, /AutomationSettingsForm/, 'Settings.vue 引用真渲染组件')
  // RanchStrategy 调用时传 in-ranch；表单里 farm 区开关在 !inRanch 分支正常渲染。
  assert.match(ranchStrategy, /in-ranch/, 'RanchStrategy 调用时传 in-ranch')
  assert.match(modules, /farm_illustrated/, '真渲染组件必须有图鉴总开关入口')
})

test('奖励详情弹窗内也能直接切换开关，且改完立即保存', () => {
  assert.match(panel, /<IllustratedAutomationSwitches \/>/)
  for (const key of ['illustrated_auto_claim_rewards', 'illustrated_auto_buy_missing_seeds', 'illustrated_buy_skip_bag'])
    assert.match(switches, new RegExp(`model\\('${key}'\\)`), `${key} 在奖励详情里可切换`)
  assert.match(switches, /saveSettings\(id, \{ automation: snapshot \}\)/)
  assert.match(switches, /loadedAccountId\.value/, '避免重复读取设置')
})

test('一键购买按背包过滤，读取失败时停止购买而不是重复下单', () => {
  assert.match(panel, /api\.get\('\/api\/bag\/seeds'/)
  assert.match(panel, /const bagSeedIds = ref<Set<number>>/)
  assert.match(panel, /skipBagExisting\.value && !bagSeedsReady\.value/)
  assert.match(panel, /!skipBagExisting\.value \|\| !bagSeedIds\.value\.has\(Number\(item\.seedId\)\)/)
  assert.match(panel, /已按背包跳过 <b>\{\{ bagSeedSkippedCount \}\}/)
  assert.match(panel, /背包读取失败，暂时不能一键购买/)
})

test('后台每天检查一次：自动领奖 + 自动补种，开关打开后可立即检查', () => {
  assert.match(service, /lastRunDate === today/, '同一天去重')
  assert.match(service, /purchaseSeed\(target\.goodsId, 1\)/, '每种只买 1 个')
  assert.match(service, /getClaimableBookTypes/, '作物与超变两本都领')
  assert.match(worker, /await runIllustratedDailyAutomation\(\)/, '挂在每日例行')
  assert.match(worker, /illustrated_auto_after_save/, '开关由关变开 2 秒后立即检查')
})

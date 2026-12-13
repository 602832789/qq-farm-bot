import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

// v3.53.0 上游重构：设置页 automation 模块由 AutomationSettingsForm 渲染，
// AccountFeatureSettings.vue 已删除——活动可见性判定收敛进 utils/activity-visibility.ts
// 与活动目录 store，不再有「组件里逐个挂 v-if」的形态。本文件只锁工具函数本身：
//   1. 判定走统一工具函数（目录 endTime 优先、硬编码窗口兜底）；
//   2. 上游下线的以薯换福自动化（yishu_*）不再出现在设置表单；
//   3. 活动目录懒加载入口仍在（ActivityDirectoryPage 侧）。

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const visibility = read('../src/utils/activity-visibility.ts')
const windows = read('../src/constants/activity-windows.ts')
const automationForm = read('../src/components/settings/AutomationSettingsForm.vue')
const settingsPage = read('../src/views/Settings.vue')

test('AccountFeatureSettings 已删除，可见性判定只活在工具函数里', () => {
  assert.equal(existsSync(new URL('../src/components/settings/AccountFeatureSettings.vue', import.meta.url)), false)
  assert.match(visibility, /export function isActivityGameplayEnded/)
  // 组件层不应再有裸的时间比较：全部收敛进工具函数。
  assert.doesNotMatch(settingsPage, /Date\.now\(\) > SHARE_REWARD_ACTIVITY_WINDOW\.endMs/)
  assert.doesNotMatch(settingsPage, /Date\.now\(\) > MILK_TEA_ACTIVITY_WINDOW\.endMs/)
})

test('工具函数优先读目录 endTime，目录缺失才退回兜底窗口', () => {
  // 目录命中分支
  assert.match(visibility, /activity\.gameplayKey === gameplayKey/)
  assert.match(visibility, /validEnds\.length === matched\.length/)
  // 兜底分支
  assert.match(visibility, /fallback\.endMs/)
  // 两者都没有时视为未结束（宁可多显示，不误藏）
  assert.match(visibility, /return false/)
})

test('上游下线的以薯换福自动化不再出现在设置表单，旧键不复活', () => {
  assert.ok(!automationForm.includes('yishu_'), 'yishu_* 自动化键已随上游 67a61bba 下线，不得回流设置表单')
  assert.ok(!settingsPage.includes('yishu_scan_friend_limit'), '旧 yishu 扫好友键不应出现在设置页')
  // 川蜀纪行战令键位已收敛为 travel_auto_claim_pass
  assert.ok(!automationForm.includes('chuanshu_auto_claim_pass'))
})

test('兜底窗口常量仍然保留，只用于目录不可用', () => {
  assert.match(windows, /SHARE_REWARD_ACTIVITY_WINDOW/)
  assert.match(windows, /MILK_TEA_ACTIVITY_WINDOW/)
})

test('活动目录懒加载入口仍在（目录状态决定可见性）', () => {
  assert.match(visibility, /ActivityDirectoryEntry|gameplayKey/)
  const directoryPage = read('../src/views/activity-center/ActivityDirectoryPage.vue')
  assert.match(directoryPage, /ActivityDirectory/)
})

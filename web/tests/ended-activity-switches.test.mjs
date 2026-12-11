import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// 设置页「日常与活动」里，已结束活动的自动化开关必须隐藏：
// 留着一个怎么点都不会生效的开关，用户会以为打开了却什么都不发生。
//
// 判定来源在 v3.50.24 从「纯硬编码时间窗常量」改成「读活动目录的真实 endTime」，
// 硬编码常量降级为目录不可用时的兜底。这里锁住三件事：
//   1. 判定走统一工具函数，不再在组件里逐个写 Date.now() > XXX_WINDOW.endMs；
//   2. 五个活动（快乐不独享 / 奶茶 / 牧歌 / 以薯换福 / 川蜀纪行）都挂上了隐藏条件；
//   3. 快乐不独享与奶茶保留硬编码兜底；牧歌、以薯换福、川蜀纪行按目录严格隐藏。

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const settings = read('../src/components/settings/AccountFeatureSettings.vue')
const visibility = read('../src/utils/activity-visibility.ts')
const windows = read('../src/constants/activity-windows.ts')

test('判定统一走 activity-visibility 工具，组件里不再直接比 endMs', () => {
  assert.match(settings, /from '@\/utils\/activity-visibility'/)
  assert.match(settings, /isActivityGameplayEnded/)
  // 组件里不应再有裸的时间比较：全部收敛进工具函数。
  assert.doesNotMatch(settings, /Date\.now\(\) > SHARE_REWARD_ACTIVITY_WINDOW\.endMs/)
  assert.doesNotMatch(settings, /Date\.now\(\) > MILK_TEA_ACTIVITY_WINDOW\.endMs/)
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

test('五个活动都挂上了隐藏条件', () => {
  assert.match(settings, /v-if="!shareRewardEnded"/)
  assert.match(settings, /<MilkTeaActivityPanel v-if="!milkTeaEnded"/)
  assert.match(settings, /<section v-if="!mugeEnded"/)
  assert.match(settings, /<YishuHuanfuActivityPanel v-if="!yishuEnded"/)
  assert.match(settings, /<section v-if="!chuanshuEnded"/)
  // 目录旧版/缺 gameplayKey 时，按活动 ID 与活动名识别；目录加载完成仍找不到就隐藏。
  assert.match(settings, /activityIds: \['2026111700', '2026111702', '2026111703', '2026111704', '2026111705'\]/)
  assert.match(settings, /activityIds: \['2026111707', '2026111708', '2026111709'\]/)
  assert.match(settings, /activityIds: \['2026122500', '2026122501'\]/)
  assert.match(settings, /names: \['川蜀纪行'\]/)
  assert.match(settings, /unknownIsEnded: true/)
  assert.match(settings, /!activityDirectoryReady\.value \|\| activityEnded/)
})

test('兜底窗口常量仍然保留，只用于目录不可用', () => {
  assert.match(windows, /SHARE_REWARD_ACTIVITY_WINDOW/)
  assert.match(windows, /MILK_TEA_ACTIVITY_WINDOW/)
  assert.match(settings, /ACTIVITY_FALLBACK_WINDOWS/)
  assert.match(settings, /happy: SHARE_REWARD_ACTIVITY_WINDOW/)
  assert.match(settings, /milk: MILK_TEA_ACTIVITY_WINDOW/)
})

test('设置页会懒加载活动目录，否则动态判定永远拿不到数据', () => {
  assert.match(settings, /useActivityCenterStore/)
  assert.match(settings, /lazyLoad\(accountId\)/)
  assert.match(settings, /ensureActivityDirectory/)
})

test('「已开 N 项」只统计仍然可见的开关', () => {
  assert.match(settings, /const visibleActivityKeys = computed\(\(\) => activityKeys\.value\.filter\(activityKeyVisible\)\)/)
  assert.match(settings, /activityEnabledCount = computed\(\(\) => visibleActivityKeys\.value\.filter/)
  // 五个活动的键都要能被过滤掉
  assert.match(settings, /shareRewardEnded\.value && key\.startsWith\('share_reward_'\)/)
  assert.match(settings, /mugeEnded\.value && mugeSettings\.some/)
  assert.match(settings, /yishuEnded\.value && key\.startsWith\('yishu_'\)/)
  assert.match(settings, /chuanshuEnded\.value && key\.startsWith\('chuanshu_'\)/)
})

test('往期活动的介绍标签与面板共用可见性，不读取隐藏开关残留值', () => {
  assert.match(settings, /!mugeEnded\.value && mugeSettings\.some[^}]*&& '牧歌初启'/)
  assert.match(settings, /!yishuEnded\.value && \[[^\]]+\][\s\S]*?&& '以薯换福'/)
  assert.match(settings, /!chuanshuEnded\.value && automation\.value\.automation\.chuanshu_auto_claim_pass && '川蜀纪行'/)
  assert.doesNotMatch(settings, /automation\.value\.automation\.travel_auto_enabled && '宠物旅行'/)
})

test('永久活动（节令小札、收藏图鉴、日常任务）不会被隐藏', () => {
  assert.match(settings, /star_solar_claim/)
  assert.match(settings, /illustrated_auto_claim_rewards/)
  assert.match(settings, /automation\.automation\.task/)
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const panel = read('components/settings/YishuHuanfuActivityPanel.vue')
const automationForm = read('components/settings/AutomationSettingsForm.vue')

// 面板必须覆盖的键：少一个用户就没法在界面上改，后端默认值会永远生效。
// 对齐上游后没有总开关 / 定时比价开关 / 高价立即卖出，故比价间隔只剩分钟字段。
const YISHU_KEYS = [
  'yishu_claim_seed',
  'yishu_share',
  'yishu_claim_commission',
  'yishu_commission_interval_hours',
  'yishu_scan_interval_minutes',
  'yishu_auto_sell',
  'yishu_sell_after_time',
  'yishu_sell_min_gain',
  'yishu_sell_keep_count',
  'yishu_scan_friend_limit',
  'yishu_sell_min_count',
  'yishu_sell_fallback_own',
]

// 本地曾有过、按「完全对齐上游」删掉的键：再出现就是回退。
const REMOVED_KEYS = [
  'yishu_enabled',
  'yishu_scan_enabled',
  'yishu_quick_sell_enabled',
  'yishu_quick_sell_price',
  'yishu_scan_interval_hours',
]

test('对齐上游后，自动化设置页除挂载点外不得再出现以薯换福开关', () => {
  // 自动化表单里 yishu_* 只能出现在：面板挂载分区（id="auto-yishu"）与目录可见性判定里。
  const mountStart = automationForm.indexOf('id="auto-yishu"')
  assert.ok(mountStart > 0, '自动化设置页缺少以薯换福挂载分区')
  const mountEnd = automationForm.indexOf('</SettingsSection>', mountStart)
  const mount = automationForm.slice(mountStart, mountEnd)
  assert.ok(mount.includes('<YishuHuanfuActivityPanel'), '以薯换福分区未挂面板')

  // 挂载分区之外不应出现 yishu_ 键（可见性判定 yishuEnded 除外）。
  const outside = automationForm.slice(0, mountStart) + automationForm.slice(mountEnd)
  const violating = [...outside.matchAll(/yishu_\w+/g)]
    .map(match => match[0])
    .filter(key => !['yishuEnded'].includes(key))
  assert.deepEqual(violating, [], `挂载分区外出现以薯换福开关：${[...new Set(violating)].join(', ')}`)
})

test('活动卡片里的以薯换福面板覆盖全部配置键', () => {
  for (const key of YISHU_KEYS)
    assert.ok(panel.includes(key), `以薯换福面板缺少 ${key}`)
})

test('对齐上游后，已删除的开关不得再出现在面板里', () => {
  for (const key of REMOVED_KEYS)
    assert.ok(!panel.includes(key), `以薯换福面板不应再出现 ${key}（已按对齐上游删除）`)
})

test('目录可见性判定含以薯换福，结束自动隐藏分区', () => {
  assert.match(automationForm, /const yishuEnded = computed\(/, 'yishuEnded 判定存在')
  assert.match(automationForm, /'yishuhuanfu'/, '按目录玩法键判定')
  assert.match(automationForm, /unknownIsEnded: true/, '目录匹配不到按已结束处理')
  assert.match(automationForm, /v-if="!inRanch && !yishuEnded"/, '分区随判定隐藏')
})

test('面板自带开关行样式（父组件是 scoped，样式不会穿透）', () => {
  assert.match(panel, /<style scoped>/)
  assert.ok(panel.includes('.automation-setting-item'), '缺少 automation-setting-item 样式，开关行会失去边框')
})

test('活动卡片内用统一的中性背景，不再给以薯换福单独上色', () => {
  assert.doesNotMatch(panel, /bg-rose-/, '不应出现 rose 背景/边框，和活动弹窗里其他卡片保持同一底色')
  assert.match(panel, /border-gray-100 rounded-lg p-4 space-y-3 dark:border-gray-700/, '应与节令小札卡片的容器样式一致')
})

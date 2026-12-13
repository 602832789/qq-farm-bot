import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

// AccountFeatureSettings 已删除，施肥开关迁到 AutomationSettingsForm.vue；
// 间距意图不变：开关网格容器显式控制间距，全站 .base-switch 内部间距保持 8px。
const settings = readFileSync(new URL('../src/components/settings/AutomationSettingsForm.vue', import.meta.url), 'utf8')
const globalCss = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')

/** 取施肥参数区里 多季补肥 / 2x2催熟 这一组开关所在的网格容器。 */
function fertilizerGrid() {
  const anchor = settings.indexOf('fertilizer_multi_season')
  assert.ok(anchor > 0, '模板里应有多季补肥开关')
  const gridStart = settings.lastIndexOf('<div class="automation-grid">', anchor)
  assert.ok(gridStart > 0, '施肥区应有 automation-grid 网格容器')
  const segment = settings.slice(gridStart, anchor + 800)
  const block = segment
  assert.ok(block.includes('fertilizer_multi_season') && block.includes('fertilizer_2x2_ripen'), '多季补肥与 2x2催熟应在同一网格里')
  return block
}

test('施肥开关组用网格容器显式控制间距', () => {
  const block = fertilizerGrid()
  assert.ok(block.includes('automation-grid'), '开关组在 automation-grid 网格容器里（统一间距体系）')
})

test('间距体系不改变两个开关的绑定，全站开关内部间距保持 8px', () => {
  const block = fertilizerGrid()
  assert.match(block, /v-model="settings\.automation\.fertilizer_multi_season"/, '多季补肥绑定不变')
  assert.match(block, /v-model="settings\.automation\.fertilizer_2x2_ripen"/, '2x2催熟绑定不变（本地独有键，后端 scheduler 仍驱动）')

  const gridRule = settings.match(/\.automation-grid \{([\s\S]*?)\}/)?.[1] || ''
  assert.match(gridRule, /gap:\s*8px/, '网格容器横向 8px 间距')

  const baseRule = globalCss.match(/\.base-switch \{([\s\S]*?)\}/)?.[1] || ''
  assert.match(baseRule, /gap:\s*8px/, '全站 .base-switch 的开关与文字间距保持 8px')
})

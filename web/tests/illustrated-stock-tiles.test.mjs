import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const dashboard = readFileSync(new URL('../src/views/Dashboard.vue', import.meta.url), 'utf8')
const balances = readFileSync(new URL('../src/components/overview/ResourceBalances.vue', import.meta.url), 'utf8')

test('农场库存：作物图鉴 / 超变图鉴显示「已解锁 / 总条目」', () => {
  assert.match(dashboard, /label: '作物图鉴', value: cropIllustratedFraction\.value/)
  assert.match(dashboard, /label: '超变图鉴', value: mutantIllustratedFraction\.value/)
  assert.doesNotMatch(dashboard, /普通收藏点|典藏收藏点/, '旧标签不能再出现')
  assert.doesNotMatch(balances, /普通收藏点|典藏收藏点/, '资产卡库存区不再显示收藏点')
  assert.match(dashboard, /:extras="inventoryExtras"/, '图鉴分数通过 extras 交给资产卡')
  assert.match(balances, /\.\.\.\(props\.extras \|\| \[\]\)/, '库存区接在化肥之后')
})

test('农场图鉴分数按 items.unlocked 统计，数据来自 /api/illustrated', () => {
  assert.match(dashboard, /useIllustratedStore/)
  assert.match(dashboard, /illustratedFraction\(book: any\): string/)
  assert.match(dashboard, /item\.unlocked === true\)\.length\}\/\$\{items\.length\}/, '格式为 已解锁/总数')
  assert.match(dashboard, /illustratedData\.value\?\.crop/)
  assert.match(dashboard, /illustratedData\.value\?\.mutant/)
  assert.match(dashboard, /await illustratedStore\.fetch\(String\(id\)\)/, '首页要主动拉一次图鉴')
  assert.match(dashboard, /now - lastIllustratedFetchAt < 60000/, '60 秒节流，避免每 10 秒打重接口')
})

// 川蜀纪行活动页与战令面板的展示契约：
// 1) 战令协议一档只有一条 reward（GrowthFundTierView.reward = 3），不得渲染成「免费 / 进阶」双轨；
// 2) 奖励图标必须接素材映射，不能再用首字占位；
// 3) 页头与概览必须用上已验收的 110 张川蜀素材。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const read = rel => fs.readFileSync(path.join(webRoot, rel), 'utf8').replace(/\r\n/g, '\n')

const PASS = 'src/components/activity/gameplays/chuanshu/ChuanshuPassTab.vue'
const PAGE = 'src/views/activity-center/ChuanShuActivityPage.vue'
const SUMMARY = 'src/components/activity/gameplays/chuanshu/pass-summary.ts'
const ASSETS = 'src/components/activity/gameplays/chuanshu/assets.ts'

test('战令协议是单轨奖励：不再出现免费 / 进阶双 lane', () => {
  const src = read(PASS)
  assert.ok(!src.includes('lane--free'), '不应再有「免费」轨')
  assert.ok(!src.includes('lane--paid'), '不应再有「进阶」轨')
  // 同一个 rewards 数组只能被遍历一次，双轨的典型症状就是两处 v-for 同一集合
  const loops = src.match(/v-for="\(item, index\) in tier\.rewards"/g) || []
  assert.equal(loops.length, 1, `tier.rewards 只允许渲染一次，实际 ${loops.length} 处`)
})

test('战令档位状态与门槛走统一派生函数', () => {
  const summary = read(SUMMARY)
  assert.match(summary, /export function summarizePass/, '必须导出 summarizePass')
  assert.match(summary, /state === 2/, '可领取按 state=2 判定')
  assert.match(summary, /state === 3/, '已领取按 state=3 判定')
  assert.match(summary, /row\.target > 0/, '门槛取 conditions 里 target > 0 的条件')

  const src = read(PASS)
  assert.match(src, /from '\.\/pass-summary'/, '面板必须复用 pass-summary')
  assert.match(src, /summarizePass\(props\.pass\)/)
  // 面板自己再算一遍门槛会与概览对不上
  assert.ok(!/function target\(/.test(src), '面板内不应重复定义 target()')
})

test('奖励图标接素材映射，不再用首字占位兜底主路径', () => {
  const assets = read(ASSETS)
  assert.match(assets, /export function travelItemIcon/, 'assets.ts 必须导出 travelItemIcon')
  assert.match(assets, /'1001'|1001: 'game-config\/resource-icons\/gold\.png'/, '金币图标要映射到 resource-icons')
  assert.match(assets, /icon_petTravel_cardChip/, '卡牌碎片用川蜀素材里的碎片图')

  const src = read(PASS)
  assert.match(src, /travelItemIcon\(/, '面板必须调用 travelItemIcon')
  assert.match(src, /@error="markLootFailed/, '图标加载失败要有回落，不能留裂图')
})

test('活动页接入川蜀素材底图', () => {
  const src = read(PAGE)
  assert.match(src, /travelAsset\('img_petTravelRecord_topBg'\)/, '页头必须用官方场景底图')
  assert.match(src, /--hero-art/, '底图要通过 CSS 变量交给样式层')
  assert.ok(src.includes('url("${travelAsset'), '底图以 url() 形式注入')
})

test('活动页正文是滚动容器且子项不被压扁', () => {
  const src = read(PAGE)
  const start = src.indexOf('.chuanshu__body {')
  assert.ok(start > 0, '缺少 .chuanshu__body 样式')
  const end = src.indexOf('}', start)
  const body = src.slice(start, end)
  assert.match(body, /overflow-y:\s*auto/, '活动详情态外层 overflow:hidden，滚动必须由页面自己承担')
  assert.match(body, /min-height:\s*0/, '必须允许收缩到 0')
  // 子项不收缩：找「.chuanshu__body > *」规则体里的 flex: none
  const childStart = src.indexOf('.chuanshu__body > * {')
  assert.ok(childStart > 0, '缺少滚动容器子项规则')
  const childBody = src.slice(childStart, src.indexOf('}', childStart))
  assert.match(childBody, /flex:\s*none/, '滚动容器子项不能收缩')
})

test('季情概览只读真实活动数据，缺数据不渲染空壳', () => {
  const src = read(PAGE)
  assert.match(src, /const seasonTiles = computed/, '季情概览必须由活动数据派生')
  assert.ok(src.includes('if (!data)'), '没有活动数据时提前返回')
  assert.ok(src.includes('return []'), '没有活动数据时返回空数组')
  assert.match(src, /v-if="seasonTiles\.length"/, '空数组时整块隐藏')
})

test('战令页不再重复统计：积分与档位只由面板负责', () => {
  const src = read(PAGE)
  // 页头只保留 summary 的三个徽标，档位网格属于面板
  assert.ok(!src.includes('tier.rewards'), '活动页不应直接渲染档位奖励')
  assert.ok(!src.includes('v-for="tier in'), '档位列表只在面板里')
})

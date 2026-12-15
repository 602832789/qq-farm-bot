// 川蜀纪行活动页与战令面板的展示契约 —— 与上游 li（muyuewang/qq-farm-bot-li）方案一致：
// 1) 战令每档渲染「免费 / 进阶」双 lane，同一 tier.rewards 各渲染一次，进阶轨按 pass.unlocked 标记锁定；
// 2) 档位状态与门槛在面板内派生：state=2 可领取 / state=3 已领取，门槛取 conditions 里 target > 0 的条件；
// 3) 素材路径由 assets.ts 按图名前缀还原目录，不再有本地 travelItemIcon / pass-summary；
// 4) 活动页只保留战令 pass，正文是滚动容器。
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
const SUMMARY = path.join(webRoot, 'src/components/activity/gameplays/chuanshu/pass-summary.ts')
const ASSETS = 'src/components/activity/gameplays/chuanshu/assets.ts'

test('战令每档渲染免费 / 进阶双 lane，同一 rewards 各渲染一次', () => {
  const src = read(PASS)
  assert.match(src, /class="lane lane--free"/)
  assert.match(src, /class="lane lane--paid" :class="\{ 'lane--locked': !unlocked \}"/, '进阶轨按 pass.unlocked 锁定')
  const loops = src.match(/v-for="\(item, index\) in tier\.rewards"/g) || []
  assert.equal(loops.length, 2, `tier.rewards 应在两条 lane 各渲染一次，实际 ${loops.length} 处`)
  assert.match(src, /:key="`\$\{tier\.id\}-f-\$\{index\}`"/)
  assert.match(src, /:key="`\$\{tier\.id\}-p-\$\{index\}`"/)
  assert.match(src, /v-if="!tier\.rewards\.length" class="lane__empty"/, '空档位要有占位')
  assert.match(src, /\{\{ unlocked \? stateLabel\(tier\) : '未解锁' \}\}/, '未解锁时进阶轨显示未解锁')
  assert.match(src, /进阶奖励需解锁后领取/, '未解锁时给出提示')
})

test('战令档位状态与门槛在面板内派生', () => {
  const src = read(PASS)
  assert.match(src, /tier\.state === 3[\s\S]*?'已领取'/, '已领取按 state=3 判定')
  assert.match(src, /tier\.state === 2[\s\S]*?'可领取'/, '可领取按 state=2 判定')
  assert.match(src, /row\.target > 0/, '门槛取 conditions 里 target > 0 的条件')
  assert.match(src, /tiers\.filter\(tier => tier\.state === 3\)\.length/, '底部统计已领取档位')
  assert.match(src, /:disabled="pending \|\| !claimable\.size"/, '无档位可领或请求中时禁用领取')
  assert.match(src, /@click="emit\('claim'\)"/, '领取事件交给页面')
  assert.ok(!fs.existsSync(SUMMARY), '本地 pass-summary.ts 已随上游移除，状态派生回归面板')
  assert.match(src, /from '@\/stores\/travel'/, 'DTO 直接复用 travel store 类型')
})

test('素材路径由 assets.ts 按图名前缀还原目录', () => {
  const assets = read(ASSETS)
  assert.match(assets, /export function travelAsset/)
  assert.match(assets, /\['icon_petTravel_cardChip', 'icon'\]/, '卡牌碎片用川蜀素材里的碎片图')
  assert.match(assets, /activity-assets\/chuanshu\/\$\{dir\}\/\$\{key\}\.png/)
  assert.match(assets, /import\.meta\.env\.BASE_URL/)
  assert.match(assets, /export const GRAY_FILTER/, '灰态用 CSS 滤镜')
  assert.doesNotMatch(assets, /travelItemIcon/, '本地 travelItemIcon 映射已随上游移除')
})

test('活动页只保留战令 pass，正文是滚动容器', () => {
  const src = read(PAGE)
  assert.match(src, /<ActivityShell theme="day">/)
  assert.match(src, /<ChuanshuPassTab[\s\S]*?:pass="pass"[\s\S]*?@claim="claimPass"/, '页面直接挂战令面板')
  assert.match(src, /travelStore\.loadPass\(id\)/)
  assert.match(src, /travelStore\.claimPass\(accountId\(\)\)/)
  assert.match(src, /:pending="pendingMap\.claimPass"/)

  const start = src.indexOf('.chuanshu__body {')
  assert.ok(start > 0, '缺少 .chuanshu__body 样式')
  const body = src.slice(start, src.indexOf('}', start))
  assert.match(body, /overflow-y:\s*auto/, '活动详情态外层 overflow:hidden，滚动必须由页面自己承担')
  assert.match(body, /min-height:\s*0/, '必须允许收缩到 0')

  assert.ok(!src.includes('tier.rewards'), '活动页不应直接渲染档位奖励')
  assert.ok(!src.includes('v-for="tier in'), '档位列表只在面板里')
  assert.doesNotMatch(src, /seasonTiles|--hero-art|travelAsset\(/, '季情概览与底图已随上游移除')
})

// 2026-11-28 实机回归：
//   1) 首次打开农场/牧场首页日志区空白，要等 WS 推送或 10s 轮询才出现；
//   2) 手机端日志默认停在最旧一条，不是最新；
//   3) 设置页右上角「已开启 N / M 项」是继承父级的灰色小字，看不清；
//   4) 手机端「管理推送渠道」弹窗超过视口后整层无法下滑；
//   5) PC 端从牧场侧边栏进牧歌初启无法下滑（农场侧边栏正常）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const read = rel => fs.readFileSync(path.join(webRoot, rel), 'utf8').replace(/\r\n/g, '\n')

const panel = read('src/components/RunLogPanel.vue')
const layout = read('src/layouts/DefaultLayout.vue')
const featureSettings = read('src/components/settings/AccountFeatureSettings.vue')
const pushManager = read('src/components/settings/PushChannelsManager.vue')
const globalCss = read('src/style.css')

test('日志首次进入立即强制拉取，不依赖实时连接是否已建立', () => {
  // 原来 onMounted 只在「实时未连接 / 有筛选」时走 HTTP；连接已建立但 store 还空时
  // 会一直显示「暂无日志」，直到下一条 WS 或 10s 轮询。
  assert.match(panel, /await loadLogs\(true\)/, '挂载时必须强制拉一次日志')
  assert.doesNotMatch(panel, /const filteredBefore = !realtimeLogsEnabled/, '旧的按连接状态决定是否拉取的逻辑必须移除')
})

test('日志默认滚到最新：挂载补两次 + 容器尺寸变化时重新贴底', () => {
  assert.match(panel, /autoScroll\.value = true/, '挂载时重置自动贴底')
  assert.match(panel, /function settleToBottom\(\)/, '需要布局稳定后的补滚')
  assert.match(panel, /setTimeout\([\s\S]{0,120}scrollToBottom\(\)/, '补滚要调用 scrollToBottom')
  assert.match(panel, /new ResizeObserver/, '首屏高度变化后要重新贴底')
  assert.match(panel, /watch\(logGroups,/, '聚合后行高变化也要贴底')
})

test('活动详情布局同时覆盖农场与牧场路由', () => {
  assert.match(layout, /route\.name === 'activity-center'/, '农场活动仍走详情布局')
  assert.match(layout, /route\.name === 'ranch-activity'/, '牧场活动路由也必须进入 is-activity-detail')
  assert.match(layout, /is-activity-detail/, '布局类仍要挂到内容区')
})

test('设置页计数文本用统一高对比胶囊，同类型计数全部复用', () => {
  assert.match(featureSettings, /class="settings-count-badge ml-auto"[\s\S]{0,120}已开启/, '已开启计数要用胶囊样式')
  assert.match(featureSettings, /class="settings-count-badge ml-auto"[\s\S]{0,80}个模块/, '同类型的模块数也要复用')
  assert.match(globalCss, /\.settings-count-badge \{/, '胶囊样式必须定义在全局样式里')
  const start = globalCss.indexOf('.settings-count-badge {')
  const block = globalCss.slice(start, globalCss.indexOf('}', start))
  assert.match(block, /border:/, '胶囊要有边框才不与背景糊在一起')
  assert.match(block, /color:\s*var\(--ui-ink\)/, '文字要用主文本色')
  assert.match(globalCss, /\.settings-count-badge strong \{[\s\S]{0,120}var\(--ui-primary\)/, '数字用主题色强调')
})

test('推送渠道弹窗限高并让内容区自己滚（手机端可下滑）', () => {
  const start = pushManager.indexOf('.push-modal-card {')
  assert.ok(start >= 0, '缺少 .push-modal-card 样式')
  const card = pushManager.slice(start, pushManager.indexOf('}', start))
  assert.match(card, /max-height:\s*min\(86dvh/, '弹窗必须限制最大高度')
  assert.match(card, /display:\s*flex/, '弹窗内部按纵向 flex 排布')
  assert.match(card, /flex-direction:\s*column/, '弹窗内部按纵向 flex 排布')
  assert.match(pushManager, /:deep\(\.n-card__content\)[\s\S]{0,160}overflow-y:\s*auto/, '内容区必须可滚动')
  assert.match(pushManager, /:deep\(\.n-card__header\)[\s\S]{0,80}flex:\s*none/, '头部固定不压缩')
})

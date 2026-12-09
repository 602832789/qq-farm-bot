import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * 前后端功能对齐回归闸门（本轮整体审计产出的两处真缺口）。
 *
 * 1. 密友申请已读：后端 `/api/close-friend/applications/viewed` 一直注册着，
 *    但前端从来没调过，面板「N 条未读」永久累积。锁死「store 有封装 + 面板会调」。
 * 2. 天气页跳好友页带 `?interactionItem=`：Friends.vue 以前完全不读这个参数，
 *    青蛙 / 乌云 / 引雷三个按钮点过去是空选择。锁死「Friends.vue 读 query 并预选」。
 */

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8')

test('密友申请已读：store 暴露 markApplicationsViewed 且打到正确路由', () => {
  const src = read('../src/stores/close-friend.ts')
  assert.match(src, /function markApplicationsViewed\(/, 'store 必须有申请已读封装')
  assert.match(src, /\/api\/close-friend\/applications\/viewed/, '必须打后端真实注册的路由')
  assert.match(src, /markApplicationsViewed,[^}]*\}/, '必须出现在 defineStore 的 return 里')
  // 后端 list.length === 0 直接抛「需要至少一个 GID」，前端必须先挡掉空数组。
  assert.match(src, /if \(list\.length === 0\)[^)]*?return Promise\.resolve\(\)/, '空 gid 列表不能发请求')
})

test('密友申请已读：面板加载后会把未读申请标为已读', () => {
  const src = read('../src/components/CloseFriendPanel.vue')
  assert.match(src, /function markApplicationsViewedIfNeeded\(/, '面板必须有自动标记函数')
  assert.match(src, /closeFriendStore\.markApplicationsViewed\(unreadGids\)/, '必须真的调用 store')
  const loadIdx = src.indexOf('async function load(force = false)')
  assert.ok(loadIdx > 0, '找到面板 load 入口')
  const seg = src.slice(loadIdx, loadIdx + 900)
  assert.match(seg, /void markApplicationsViewedIfNeeded\(\)/, 'load 里要触发，否则永远不执行')
  // 未读数归零前不能反复打：按账号 + gid 集合签名去重。
  assert.match(src, /const signature = `\$\{acc\}:\$\{unreadGids/, '必须按账号 + gid 集合去重')
})

test('天气页跳好友页：Friends.vue 读 interactionItem 并预选道具', () => {
  const src = read('../src/views/Friends.vue')
  assert.match(src, /import \{ useRoute \} from 'vue-router'/, '需要拿到路由')
  assert.match(src, /const route = useRoute\(\)/, '需要实例化 route')
  assert.match(src, /route\.query\.interactionItem/, '必须读 query 参数')
  const watchIdx = src.indexOf('watch(interactionItems')
  assert.ok(watchIdx > 0, '找到道具列表 watch')
  const seg = src.slice(watchIdx, watchIdx + 800)
  assert.match(seg, /selectedInteractionItemId\.value = requestedItemId/, '命中后要预选')
  assert.match(seg, /items\.some\(item => String\(item\.itemId\) === requestedItemId\)/, '背包没有该道具时不能硬选')
})

test('天气页三个道具按钮的跳转目标在路由表里真实存在', () => {
  const view = read('../src/components/activity/gameplays/weather/WeatherActivityView.vue')
  const targets = [...view.matchAll(/openInteractionItem\('(\/[^']+)',\s*'(\d+)'\)/g)]
    .map(m => ({ path: m[1], itemId: m[2] }))
  assert.ok(targets.length >= 4, `天气页应有 4 个道具跳转，实际 ${targets.length}`)

  const menu = read('../src/router/menu.ts')
  const paths = new Set([...menu.matchAll(/path: '([^']+)'/g)].map(m => `/${m[1]}`))
  for (const target of targets) {
    assert.ok(paths.has(target.path), `跳转目标 ${target.path} 必须在菜单路由里（道具 ${target.itemId}）`)
  }
})

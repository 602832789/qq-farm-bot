import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const repo = new URL('../../', import.meta.url)
const read = file => readFileSync(new URL(file, repo), 'utf8')

const analytics = read('web/src/views/Analytics.vue')
const blacklistStore = read('web/src/stores/plant-blacklist.ts')

// 黑名单是按账号存的：后端 /api/plant-blacklist 一律带 x-account-id 区分。
// 踩过的坑（v3.50.11 修）：Analytics.vue 的 watch([currentAccountId, sortKey]) 里
// 重拉了 analytics 与 settings，唯独漏了 fetchBlacklist —— 切账号后「禁止种植」
// 列表还是上一个号的，用户会以为新号也拉黑了这些种子。

test('切账号时必须重新拉取黑名单，不能沿用上一个号的列表', () => {
  const watchBlock = analytics.match(/watch\(\[currentAccountId, sortKey\][\s\S]*?\n\}\)/)
  assert.ok(watchBlock, 'Analytics.vue 应有按账号重拉的 watch')
  assert.match(watchBlock[0], /fetchBlacklist\(\)/, '切账号后必须重拉黑名单')
  // 同一块里其它两个重拉也要在，避免以后只删一个
  assert.match(watchBlock[0], /loadAnalytics\(\)/, '切账号后重拉统计数据')
  assert.match(watchBlock[0], /settingStore\.fetchSettings/, '切账号后重拉设置')
})

test('黑名单 store 的每个写操作都校验「响应回来时账号是否还是原来那个」', () => {
  // 后端慢响应 + 用户切账号 = A 号的数据覆盖到 B 号。所有写 blacklist 的地方都要过 applyIfCurrent。
  assert.match(blacklistStore, /let activeAccountId = ''/, '要有「最近一次发起请求的账号」记录')
  assert.match(blacklistStore, /function applyIfCurrent\(accountId: string, data: unknown\)/, '要有统一的账号校验写入口')
  assert.match(blacklistStore, /if \(activeAccountId !== accountId\)[^\n]*\n[^\n]*return/, '账号不匹配时丢弃响应')

  // 逐个方法确认：不能再出现裸的 blacklist.value = res.data.data
  const naked = blacklistStore.match(/blacklist\.value = res\.data\.data/g) || []
  assert.equal(naked.length, 0, '不能有绕过 applyIfCurrent 的裸赋值')

  // 每个会写状态的异步方法都要先记 activeAccountId
  const asyncFns = [...blacklistStore.matchAll(/async function (\w+)\(/g)].map(m => m[1])
  for (const fn of asyncFns) {
    const body = blacklistStore.match(new RegExp(`async function ${fn}\\([\\s\\S]*?\\n {2}\\}`))
    if (!body)
      continue
    if (!/applyIfCurrent|loading\.value/.test(body[0]))
      continue
    assert.match(body[0], /activeAccountId = accountId/, `${fn} 必须先记录发起请求的账号`)
  }
})

test('清空黑名单也走同一套账号校验，不会抹掉新账号的名单', () => {
  const clearFn = blacklistStore.match(/async function clearBlacklist\(\)[\s\S]*?\n {2}\}/)
  assert.ok(clearFn, 'clearBlacklist 应存在')
  assert.match(clearFn[0], /applyIfCurrent\(accountId, res\.data\.data\)/, '清空后也要按账号校验再写')
  // 后端清空接口固定回 data: []，前端不应写死 blacklist.value = []
  assert.doesNotMatch(clearFn[0], /blacklist\.value = \[\]/, '不能绕过 applyIfCurrent 直接清空')
})

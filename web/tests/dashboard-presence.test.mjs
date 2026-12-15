import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const source = read('../src/views/Dashboard.vue')
const header = read('../src/components/overview/FarmHeader.vue')

// 2026-12 起概览页整体移植 evolution：账号头改为 FarmHeader（风景卡 + 状态指示 + 提示槽），
// 旧的 ov-avatar / ov-presence 头像与状态行已退役；下面保留的是仍需成立的行为约束。

test('账号头使用 FarmHeader，运行信息放在提示槽并允许换行', () => {
  assert.match(source, /import FarmHeader from '@\/components\/overview\/FarmHeader\.vue'/)
  assert.match(source, /<FarmHeader :title="displayName" :level="status\?\.status\?\.level" :state="accountState" :active="connected">/)
  assert.match(source, /<template #hint>[\s\S]*?已运行 \{\{ formatDuration\(localUptime\) \}\}/)
  assert.match(header, /<div class="flex flex-wrap items-center gap-x-2 gap-y-1\.5">/, '提示槽容器允许换行')
  for (const legacy of ['ov-presence__digit', 'ov-presence__uptime', 'ov-presence__platform', 'class="ov-presence"'])
    assert.doesNotMatch(source, new RegExp(legacy), `旧状态行实现不应残留：${legacy}`)
})

test('「已运行」与平台标签恢复按数据显隐', () => {
  assert.match(source, /<span v-if="connected" class="runtime inline-flex items-center gap-1\.5 whitespace-nowrap text-xs tabular-nums">\s*<span class="i-carbon-time" \/>已运行/)
  assert.match(source, /<span v-if="platformLabel" class="runtime inline-flex items-center gap-1\.5 text-xs">\{\{ platformLabel \}\}<\/span>/)
})

test('已运行时长单调递增：不再用每秒自增 + 整包覆盖的双写', () => {
  assert.doesNotMatch(source, /localUptime\.value\+\+/, '不能再用每秒 ++ 覆盖 computed')
  assert.match(source, /const localUptime = computed\(/, 'localUptime 应为 computed（锚点 + 本地时间差）')
  assert.match(source, /uptimeAnchorSec/, '需要有服务端锚点')
  assert.match(source, /uptimeAnchorAt/, '需要记录锚点接收时刻')
  assert.match(source, /countdownNow\.value = Date\.now\(\)/, '每秒只更新本地时钟')
})

test('账号重启导致 uptime 归零时必须允许重新锚定', () => {
  assert.match(source, /rolledBack/, '需要区分抖动回退与重启归零')
  assert.match(source, /next \+ 60 < projected/, '大幅回退（重启）应重新锚定，而不是被单调保护挡住')
  assert.match(source, /if \(!rolledBack && next \+ 0\.5 < projected\)\s*return/, '小幅抖动直接忽略')
})

test('平台标签缓存：账号列表刷新失败的瞬间不闪掉', () => {
  assert.match(source, /const platformLabel = ref\(''\)/, '平台标签应缓存为 ref，而不是直接 computed')
  assert.doesNotMatch(source, /const platformLabel = computed\(/, '重复定义会与缓存版冲突')
})

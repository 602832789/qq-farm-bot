import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const settings = readFileSync(new URL('../src/views/Settings.vue', import.meta.url), 'utf8')

/** 取某个样式规则块（到第一个右花括号为止），允许媒体查询内的缩进。 */
function rule(source, selector) {
  const pattern = new RegExp(`\\n[ \\t]*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*\\{`)
  const match = pattern.exec(source)
  assert.ok(match, `样式块 ${selector} 不存在`)
  const open = match.index + match[0].length
  return source.slice(match.index, source.indexOf('}', open) + 1)
}

// 新版设置页导航：窄屏是页首横向 pill 标签（settings-nav 横向滚动），
// 宽屏（@container >= 1080px 且存在分区时）退化为左侧 sticky 侧栏。
// 旧版「三列网格 + 图标盒」已被该设计有意取代，守护意图改为：
// 窄屏标签必须横向滚动、单元格不伸缩换行，标签不被裁切。

test('窄屏设置入口是横向滚动标签条，不换行不按内容挤爆布局', () => {
  const nav = rule(settings, '.settings-nav')
  assert.match(nav, /display:\s*flex/, '标签条用 flex 排布')
  assert.match(nav, /overflow-x:\s*auto/, '窄屏必须横向滚动而不是换行堆叠')
  assert.match(nav, /scrollbar-width:\s*none/, '滚动条视觉隐藏，滚动能力保留')

  const item = rule(settings, '.settings-nav__item')
  assert.match(item, /flex:\s*none/, '单元格不允许按内容伸缩')
  assert.match(item, /white-space:\s*nowrap/, '标签不换行，配合横向滚动')
})

test('滚动条隐藏配套 webkit 规则，Firefox 与 Chromium 行为一致', () => {
  const scrollbar = rule(settings, '.settings-nav::-webkit-scrollbar')
  assert.match(scrollbar, /display:\s*none/, 'webkit 内核同样隐藏滚动条')
})

test('模板给标签套了单独的 span，标签文本与徽标分离', () => {
  assert.match(settings, /<span class="settings-nav__label">\{\{ item\.label \}\}<\/span>/)
  assert.match(settings, /class="settings-nav__badge"/, '徽标独立元素，可按分区条件渲染')
})

test('宽屏目录退化为左侧 sticky 侧栏，当前分区用主色竖线标出', () => {
  const block = settings.slice(settings.indexOf('@container (min-width: 1080px)'))
  // 直接对整个 @container 块做断言：取块内从开头到版本更新注释前的内容。
  const end = block.indexOf('/* ==================== 版本更新')
  const containerBlock = block.slice(0, end)
  assert.match(containerBlock, /grid-template-columns:\s*148px minmax\(0, 1fr\)/, '侧栏定宽 148px')
  assert.match(containerBlock, /position:\s*sticky/, '目录贴顶跟随滚动')
  assert.match(containerBlock, /border-left-color:\s*var\(--ui-primary\)/, '当前分区左侧主色竖线')
  assert.ok(containerBlock.includes('settings-nav__item'), '断言对象包含导航条目样式')
})

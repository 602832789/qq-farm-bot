import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const modal = read('../src/components/AccountCareerModal.vue')
const dashboard = read('../src/views/Dashboard.vue')
const topMenu = read('../src/components/TopAccountMenu.vue')

test('移植的个人页弹窗保留老版本全部数据区与状态', () => {
  assert.match(modal, /历史累计收获/)
  assert.match(modal, /摘取好友作物/)
  assert.match(modal, /官方生涯统计/)
  assert.match(modal, /收获明细/)
  assert.match(modal, /暂无收获记录/)
  assert.match(modal, /topItems = computed\(\(\) => harvestedItems\.value\.slice\(0, 3\)\)/)
  assert.match(modal, /totalHarvestCount/)
  assert.match(modal, /totalStealCount/)
  assert.match(modal, /角色编号：/)
  assert.match(modal, /Lv\.\{\{ level \}\}/)
  assert.match(modal, /经验 \{\{ formatNumber\(exp\) \}\}/)
  assert.match(modal, /正在读取角色生涯\.\.\./)
  assert.match(modal, /重新加载/)
  assert.match(modal, /@click="emit\('refresh'\)"/)
  assert.match(modal, /useModalFocus\(\(\) => props\.show, modalSurface, \(\) => emit\('close'\)\)/)
  assert.match(modal, /src="\/game-config\/career\/harvest\.png"/)
  assert.match(modal, /src="\/game-config\/career\/steal\.png"/)
  assert.ok(existsSync(new URL('../public/game-config/career/harvest.png', import.meta.url)))
  assert.ok(existsSync(new URL('../public/game-config/career/steal.png', import.meta.url)))
})

test('入口只绑定首页头部「生涯记录」按钮，右上角账号菜单不再打开个人页', () => {
  assert.match(dashboard, /import AccountCareerModal from '@\/components\/AccountCareerModal\.vue'/)
  assert.match(dashboard, /<AccountCareerModal[\s\S]*?:show="showCareerModal"/)
  assert.match(dashboard, /:account="currentAccount"/)
  assert.match(dashboard, /:profile="careerProfile"/)
  assert.match(dashboard, /:items="careerItems"/)
  assert.match(dashboard, /@refresh="loadCareer"/)
  assert.match(dashboard, /api\.get\('\/api\/career'\)/)
  assert.match(dashboard, /watch\(currentAccountId, \(\) => \{[\s\S]*?loadCareer\(\)/)

  const button = /<button[^>]*type="button"[^>]*@click="openCareer"[\s\S]*?<\/button>/.exec(dashboard)
  assert.ok(button, '首页头部应有可点击的「生涯记录」按钮')
  assert.match(button[0], /title="查看角色生涯记录"/)
  assert.match(button[0], /生涯记录/)

  assert.doesNotMatch(topMenu, /AccountCareerModal/)
  assert.doesNotMatch(topMenu, /openCareer/)
  assert.doesNotMatch(topMenu, /\/api\/career/)
  assert.match(topMenu, /aria-label="选择和管理账号"/, '右上角仍只负责切换账号')
})

test('账号头由 evolution 风格的 FarmHeader 承载，旧头像实现已退役', () => {
  assert.match(dashboard, /import FarmHeader from '@\/components\/overview\/FarmHeader\.vue'/)
  for (const legacy of ['ov-avatar', 'ov-farm-entry', 'ov-account__head'])
    assert.doesNotMatch(dashboard, new RegExp(legacy), `不应再有 ${legacy}`)
})

// 牧场首页要和农场首页一样显示经验升级预估，且口径独立：
// 后端在 overview 视图返回 levelForecast，前端在经验条下方渲染。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const read = rel => fs.readFileSync(path.join(webRoot, rel), 'utf8').replace(/\r\n/g, '\n')

const overview = read('src/views/RanchOverview.vue')
const component = read('src/components/ranch/RanchLevelForecast.vue')

test('牧场概览接入后端 levelForecast 并显示本次经验/时', () => {
  assert.match(overview, /import RanchLevelForecast from '@\/components\/ranch\/RanchLevelForecast\.vue'/, '必须引入牧场预估组件')
  assert.match(overview, /<RanchLevelForecast v-if="isOnline"[\s\S]{0,120}:forecast="state\?\.levelForecast"/, '经验条下要渲染预估')
  assert.match(overview, /levelForecast\?\.historyRate/, '速率取自后端预估的历史均值')
  assert.match(overview, /本次经验\/时/, '与农场一样显示本次经验速率')
})

test('牧场预估文案按生产/收获口径，不复用农场作物文案', () => {
  assert.match(component, /aria-label="牧场升级预测"/)
  assert.match(component, /收产物后可升级/)
  assert.match(component, /在栏 \{\{ forecast\.animalCount \}\}/)
  assert.doesNotMatch(component, /已种植/)
})

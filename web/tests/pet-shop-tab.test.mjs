import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const pet = readFileSync(new URL('../src/views/Pet.vue', import.meta.url), 'utf8')
const mall = readFileSync(new URL('../src/views/GameMall.vue', import.meta.url), 'utf8')
const personal = readFileSync(new URL('../src/views/Personal.vue', import.meta.url), 'utf8')
const store = readFileSync(new URL('../src/stores/commerce.ts', import.meta.url), 'utf8')

// 上游 PR #20 把宠物商店合并进「个人 → 宠物 → 商店」（PetPanelHost 子页签）。
// 本地没有「个人 → 宠物」页签（Personal 只有 farm / bag / task），宠物玩法统一收在 /pet 页，
// 所以「宠物装扮」落成 /pet 的独立页签，旧的 /game-mall?tab=petshop 链接改跳 /pet?tab=shop。
test('宠物页：宠物装扮是独立页签，直接挂 PetShopPanel', () => {
  const tabsBlock = pet.match(/const tabs: \{ key: PetTab[^=]*= \[([\s\S]*?)\n\]/)?.[1] || ''
  const keys = [...tabsBlock.matchAll(/\{ key: '([a-z]+)'/g)].map(match => match[1])
  assert.deepEqual(keys, ['pets', 'travel', 'shop', 'logs', 'capital'])
  assert.match(pet, /type PetTab = 'pets' \| 'travel' \| 'shop' \| 'logs' \| 'capital'/)
  assert.match(pet, /<PetShopPanel v-else-if="tab === 'shop'" \/>/)
  assert.match(pet, /const tab = ref<PetTab>\(PET_TABS\.includes\(route\.query\.tab as PetTab\)/, '支持 /pet?tab=shop 直达')
})

test('宠物页不重新引入上游 PetPanel / PetPanelHost（本地固定偏差）', () => {
  assert.doesNotMatch(pet, /PetPanelHost/)
  assert.doesNotMatch(pet, /components\/PetPanel\.vue/)
  assert.doesNotMatch(personal, /PetPanelHost/)
})

test('旧宠物商店链接改跳本地 /pet 页', () => {
  assert.match(mall, /tab === 'petshop'/)
  assert.match(mall, /router\.replace\(\{ path: '\/pet', query: \{ tab: 'shop' \} \}\)/)
  assert.doesNotMatch(mall, /path: '\/personal', query: \{ tab: 'pet'/)
})

test('commerce store 暴露宠物商店 / 装扮的读写面', () => {
  for (const name of ['fetchDecor', 'fetchPetShop', 'fetchPetDecor', 'equipDecor', 'buyShopGoods'])
    assert.match(store, new RegExp(`^  async function ${name}\\(`, 'm'), name)
  for (const route of ['/api/decor-state', '/api/pet-shop', '/api/pet-decor', '/api/decor-equip', '/api/shop-buy'])
    assert.match(store, new RegExp(`'${route.replace(/\//g, '\\/')}'`), route)
})

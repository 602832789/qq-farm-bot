import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

import { fileURLToPath } from 'node:url'

// v3.53.0 上游重构后入口统一：Settings.vue（automation 页签）与 RanchStrategy.vue
// 都直接渲染 AutomationSettingsForm。旧守卫的「死代码组件陷阱」前提失效：
// Settings.vue 现在传 :in-ranch="inRanch"（页面态为 false ⇒ !inRanch 分区真渲染）。
//
// 这个文件钉两件事：
//   1. 结构不变量：Settings.vue 引用 AutomationSettingsForm，AccountFeatureSettings
//      不再存在（已删）；两个 RanchStrategy 调用恒传 in-ranch。
//   2. 已迁移字段必须留在「可达组件树」里：从 Settings.vue 出发做 import 图遍历，
//      逐字段断言真渲染组件里有入口。用可达性而不是全前端文本搜索，是因为后者
//      会把孤儿组件里的引用误算成「已覆盖」。

const here = dirname(fileURLToPath(import.meta.url))
const webSrc = resolve(here, '../src')

const readSrc = rel => readFileSync(join(webSrc, rel), 'utf8')

// '@/x' / './x' / '../x' → 绝对路径（不含扩展名解析，交给 resolveModule）
function resolveModule(spec, fromFile) {
  let base
  if (spec.startsWith('@/'))
    base = join(webSrc, spec.slice(2))
  else if (spec.startsWith('.'))
    base = resolve(dirname(fromFile), spec)
  else return null // 裸包名（vue / pinia 等）不跟

  for (const candidate of [base, `${base}.vue`, `${base}.ts`, join(base, 'index.vue'), join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile())
      return candidate
  }
  return null
}

// 从入口组件出发，收集所有可达 .vue/.ts 文件的合并文本
function reachableText(entryAbs) {
  const seen = new Set()
  const chunks = []
  const queue = [entryAbs]

  while (queue.length) {
    const file = queue.shift()
    if (seen.has(file))
      continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    chunks.push(source)
    // 只跟 import ... from '...' 里的相对/别名路径
    for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      const resolved = resolveModule(match[1], file)
      if (resolved && !seen.has(resolved))
        queue.push(resolved)
    }
  }

  return { text: chunks.join('\n'), files: [...seen] }
}

test('结构不变量：Settings.vue 渲染 AutomationSettingsForm，孤儿组件已删除', () => {
  const settings = readSrc('views/Settings.vue')
  const ranchStrategy = readSrc('views/RanchStrategy.vue')

  assert.match(settings, /AutomationSettingsForm/, 'Settings.vue 必须引用 AutomationSettingsForm')
  assert.ok(!existsSync(join(webSrc, 'components/settings/AccountFeatureSettings.vue')), '孤儿组件 AccountFeatureSettings.vue 应已删除')

  // RanchStrategy 两处调用都传 in-ranch（策略 / 自动化两个面板都是牧场场景）
  const calls = [...ranchStrategy.matchAll(/<AutomationSettingsForm[\s\S]*?>/g)].map(m => m[0])
  assert.equal(calls.length, 2, 'RanchStrategy 应有两处 AutomationSettingsForm 调用')
  for (const call of calls) assert.match(call, /in-ranch/, 'RanchStrategy 的每次调用都必须传 in-ranch')
})

test('可达组件树本身是通的：从 Settings.vue 出发能遍历到 AutomationSettingsForm', () => {
  // 如果 import 解析失效，reachableText 会只返回入口自己，后面的字段断言就成了空转。
  const reachable = reachableText(join(webSrc, 'views/Settings.vue'))
  assert.ok(reachable.files.length >= 8, `可达组件树过小（${reachable.files.length} 个），import 解析可能失效`)
  assert.ok(
    reachable.files.some(f => f.endsWith('AutomationSettingsForm.vue')),
    'AutomationSettingsForm 必须在 Settings.vue 的可达集合里',
  )
})

// 需要在真渲染组件树里有入口的字段。
// 绑定形式必填：裸 includes 会被注释里的字段名骗过（v3.50.10 实测），
// 所以断言一律落到真实的 v-model 绑定上。
const BIND = key => new RegExp(`automation\\.${key}\\b`)

const MIGRATED = [
  // 农场基础
  ['farm_harvest_tiangong', '自动收获天工作物', BIND('farm_harvest_tiangong')],
  ['skip_auto_social_cleanup', '巡田时保留农场放置道具', BIND('skip_auto_social_cleanup')],
  ['farm_illustrated', '图鉴自动领奖总开关', BIND('farm_illustrated')],
  ['show_manual_fertilizer', '显示手动施肥按钮', BIND('show_manual_fertilizer')],
  // 好友互动
  ['friend', '好友互动总开关（默认 true）', BIND('friend')],
  ['friend_help', '帮助好友', BIND('friend_help')],
  ['friend_bad', '好友捣乱', BIND('friend_bad')],
  ['friend_help_exp_limit', '经验满不帮忙', BIND('friend_help_exp_limit')],
  ['friend_help_protect_dog_ignore_exp_limit', '护主犬经验满仍帮忙', BIND('friend_help_protect_dog_ignore_exp_limit')],
  ['friend_steal', '自动偷菜', BIND('friend_steal')],
  // 宠物旅行自动化（上游 1a33b5b2 收敛后的键位）
  ['travel_auto_enabled', '宠物旅行自动化总开关', BIND('travel_auto_enabled')],
  ['travel_auto_claim_letter', '自动领取信件奖励', BIND('travel_auto_claim_letter')],
  ['travel_auto_claim_settle', '自动领取游历结算 / 日记奖励', BIND('travel_auto_claim_settle')],
  ['travel_auto_claim_pass', '自动领取川蜀纪行战令（并入常驻旅行循环）', BIND('travel_auto_claim_pass')],
  ['travel_auto_claim_initial', '自动领取初始道具（见面礼）', BIND('travel_auto_claim_initial')],
  ['travel_auto_claim_card', '自动收取好友赠送的明信片', BIND('travel_auto_claim_card')],
  ['travel_auto_guard_swap', '守护中的狗先收回再出游', BIND('travel_auto_guard_swap')],
  ['travel_auto_buy_food', '食物库存为 0 自动购买', BIND('travel_auto_buy_food')],
  ['travel_auto_buy_allow_gold', '买食物允许金币', BIND('travel_auto_buy_allow_gold')],
  ['travel_auto_buy_allow_coupon', '买食物允许点券', BIND('travel_auto_buy_allow_coupon')],
  ['travel_auto_buy_allow_diamond', '买食物允许钻石', BIND('travel_auto_buy_allow_diamond')],
  // 本地三项定制（v3.53.0 移植进上游版旅行子面板）
  ['travel_auto_prioritize_owned_food', '优先消耗背包钻石食物', BIND('travel_auto_prioritize_owned_food')],
  ['travel_auto_carry_valuable_toy', '出发带高稀有度玩具', BIND('travel_auto_carry_valuable_toy')],
  ['travel_auto_unlock_cards', '自动用碎片解锁缺失明信片', BIND('travel_auto_unlock_cards')],
  // 上游新社交键
  ['travel_auto_invite', '自动邀请指定好友同游', BIND('travel_auto_invite')],
  ['travel_auto_accept_invite', '自动接受同游邀请', BIND('travel_auto_accept_invite')],
  // 节令日历（上游 67a61bba 活动开关收敛后的形态）
  ['solar_calendar_claim_events', '自动领取节令直达奖励', BIND('solar_calendar_claim_events')],
  ['solar_calendar_claim_seasons', '自动领取季度奖励', BIND('solar_calendar_claim_seasons')],
  ['solar_calendar_answer_quiz', '自动节令答题', BIND('solar_calendar_answer_quiz')],
  // 神秘商人
  ['mystery_shop_auto_buy', '神秘商人自动购买总开关', BIND('mystery_shop_auto_buy')],
]

// 注释剥离：断言前先去掉 HTML 注释与 // 行注释、/* */ 块注释，
// 否则「注释里提到字段名」会冒充「真的接了绑定」。
function stripComments(source) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

test('所有开关都在真渲染组件树里（按真实绑定校验，不认注释）', () => {
  const reachable = reachableText(join(webSrc, 'views/Settings.vue'))
  const codeOnly = stripComments(reachable.text)
  const missing = MIGRATED
    .filter(([, , pattern]) => !pattern.test(codeOnly))
    .map(([key, label]) => `${key}（${label}）`)
  assert.deepEqual(missing, [], `以下开关在可达组件树里找不到真实绑定（注释不算）：\n  ${missing.join('\n  ')}`)
})

test('这些开关确实写在 AutomationSettingsForm.vue 本体里，而不是子组件里被顺手带到', () => {
  // 用组件本体（剥注释后）再验一次：主面板上必须直接可见，用户不需要多点一层。
  const body = stripComments(readSrc('components/settings/AutomationSettingsForm.vue'))
  const inBody = MIGRATED.filter(([, , pattern]) => pattern.test(body)).map(([key]) => key)
  assert.ok(
    inBody.length >= 25,
    `AutomationSettingsForm.vue 本体只覆盖 ${inBody.length}/${MIGRATED.length} 个开关，主面板可见性不足`,
  )
})

test('AutomationSettingsForm 仍有 inRanch prop（RanchStrategy 场景复用），页面态分区真渲染', () => {
  const body = readSrc('components/settings/AutomationSettingsForm.vue')
  assert.match(body, /inRanch\?: boolean/, '组件仍有 inRanch prop')
  // !inRanch 分区在 Settings.vue 页面态（inRanch=false）下真渲染——这正是旧守卫曾经担心的
  // 「恒假死区」的反面：现在入口唯一、分区可达。
  assert.match(body, /v-if="!inRanch"/, '页面态分区仍在')
})

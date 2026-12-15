import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// 牧场概览页整体移植 evolution 版（Ranch.vue + RanchPanel + RanchStats）：
// 页面结构按 evolution，数据与操作全部走 3007 原生牧场接口。
// 这里锁住三件事：页面用了哪些组件、store 打哪些接口、后端补了哪些字段。

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const overview = read('../src/views/RanchOverview.vue')
const panel = read('../src/components/ranch/RanchPanel.vue')
const stats = read('../src/components/ranch/RanchStats.vue')
const roster = read('../src/composables/useRanchFriendRoster.ts')
const store = read('../src/stores/ranch-console.ts')
const countdowns = read('../src/components/CheckCountdowns.vue')
const uno = read('../uno.config.ts')

const stateTs = read('../../core/src/services/ranch/state.ts')
const actionsTs = read('../../core/src/services/ranch/actions.ts')
const contractTs = read('../../core/src/services/ranch/contract.ts')
const statsTs = read('../../core/src/services/ranch/stats.ts')
const benefitTs = read('../../core/src/services/ranch/daily-benefit.ts')
const workerTs = read('../../core/src/core/worker.ts')

test('牧场概览：evolution 页面结构（农场头 + 倒计时 + 生产情况 + 统计 + 操作台）', () => {
  assert.match(overview, /import FarmHeader from '@\/components\/overview\/FarmHeader\.vue'/)
  assert.match(overview, /<FarmHeader\s+ranch title="牧场经营"/, '农场头用牧场模式')
  assert.match(overview, /<CheckCountdowns ranch \/>/, '倒计时读牧场三条例程')
  assert.match(overview, /aria-label="牧场生产情况"/)
  for (const label of ['牧草库存', '可生产', '可收获', '待清理', '任务可领'])
    assert.ok(overview.includes(`label: '${label}'`), `生产情况缺少「${label}」`)
  assert.match(overview, /<RanchStats :snapshot="snapshot" :live-earnings="[^"]*ranchDailyEarnings[^"]*"/)
  assert.match(overview, /<RanchPanel ref="panel" :account-id="String\(currentAccountId\)"/)
  assert.match(overview, /<RunLogCard \/>/, '运行日志继续用统一组件')
})

test('牧场概览：自动化改动后自动刷新面板，不打断手动确认单', () => {
  assert.match(overview, /status\.status\?\.ranchStateRevision/)
  assert.match(overview, /if \(ranch\.blocked \|\| ranch\.quote \|\| ranch\.reviewNotice \|\| ranch\.savingAutomation\)/)
  assert.match(overview, /void panel\.value\?\.refresh\(\)/)
  assert.match(overview, /status\.status\?\.ranchClaimedGiftDay/, '已领礼包日用于把礼包状态折成已领取')
})

test('牧场统计卡：经验 / 金券 / 松果余额 + 牧场收益（含昨日）', () => {
  assert.match(stats, /<DailyEarningsPanel ranch :data="daily"/)
  assert.match(stats, /id: '1007', name: '金券'/)
  assert.match(stats, /id: '1008', name: '松果'/)
  assert.match(stats, /snapshot\?\.dailyEarnings/)
  assert.match(stats, /liveEarnings/)
})

test('操作台：四个页签 + 好友牧场 + 确认弹窗，托管控件换成 3007 的设置入口', () => {
  assert.match(panel, /useRanchConsoleStore/)
  assert.doesNotMatch(panel, /RanchAutomationSettings/, '不搬 evolution 的策略编辑器')
  assert.match(panel, /to="\/ranch\/settings"/)
  for (const tab of ['animals', 'shop', 'tasks', 'mallGift'])
    assert.ok(panel.includes(`id: '${tab}'`), `缺少页签 ${tab}`)
  assert.match(panel, /useRanchFriendRoster\(ranch\.readFriend\)/)
  assert.match(panel, /ranch\.prepare\('claimMallGift'\)/)
  assert.match(panel, /ranch\.prepare\('claimTasks', \{ all: true, double: false \}\)/)
  assert.match(panel, /<ConfirmModal[\s\S]*@confirm="executeQuote\(\)"[\s\S]*@cancel="ranch\.closeQuote\(\)"/)
  assert.doesNotMatch(panel, /task\.id === '300006'/, '3007 的出售不按任务，去掉鸡蛋任务按钮')
})

test('store：读写全部走 3007 原生牧场接口，确认单用报价签名代替服务端 quoteId', () => {
  assert.match(store, /api\.get\('\/api\/ranch', \{ params: \{ view: local, shopId: shop \}/)
  assert.match(store, /if \(nextView === 'animals'\) \{\s*state\.value = foldConsole\(data\)/, '动物页一次读齐 console 视图并折叠')
  assert.match(store, /api\.post\(`\/api\/ranch\/\$\{local\}\/quote`/, '报价走 /quote')
  assert.match(store, /api\.post\(`\/api\/ranch\/\$\{local\}`, \{ \.\.\.localInput\(local, selected\.intent\.input\), expected: selected\.expected \}/)
  assert.match(store, /ACTION_ALIASES: Record<string, string> = \{ stealFriend: 'steal', cleanFriend: 'cleanFriend' \}/)
  assert.match(store, /QUOTE_TTL_MS = 60_000/)
  assert.match(store, /stealCount: Number\(ranch\.stealableShelves\)/, '好友牧场可偷货架数')
  assert.match(store, /cleanCount: Number\(ranch\.cleanableHazards\)/)
  assert.match(store, /api\.post\('\/api\/ranch\/reportEntry\/quote', \{ entry: 'friends' \}/, '打开好友面板上报拜访任务')
  assert.match(store, /createRequestGuard/, '并发回包用统一守卫')
})

test('好友名单 roster 整份移植，按可偷 / 可清理排序', () => {
  assert.match(roster, /export function useRanchFriendRoster/)
  assert.match(roster, /ranchSummary \?\? row\.scannedRanchSummary/)
  assert.match(roster, /knownOnly/)
})

test('倒计时组件：牧场模式读 ranchNextChecks', () => {
  assert.match(countdowns, /props\.ranch \? status\.value\?\.ranchNextChecks : status\.value\?\.nextChecks/)
  assert.match(countdowns, /i-fas-horse/)
})

test('图标进入 safelist（动态拼接的页签图标构建后不能空白）', () => {
  for (const icon of ['i-fas-horse', 'i-fas-store', 'i-fas-clipboard-check', 'i-fas-gift', 'i-fas-tractor', 'i-fas-warehouse', 'i-fas-user-friends', 'i-fas-broom', 'i-fas-egg', 'i-fas-box-open', 'i-fas-shopping-basket', 'i-fas-robot'])
    assert.ok(uno.includes(`'${icon}'`), `safelist 缺少 ${icon}`)
})

test('后端：console 视图一次进场读齐概览 + 背包 + 任务 + 每日礼包', () => {
  assert.match(stateTs, /'overview', 'mall', 'console'\]\.includes\(view\)/)
  assert.match(stateTs, /if \(view === 'console'\) \{\s*state\.bag = inventory\(raw\);\s*state\.tasks = taskList\(await rpc\('tasks'/)
  assert.match(stateTs, /state\.mallGift = await require\('\.\/daily-benefit'\)\.mallGiftView\(\)/)
  assert.match(stateTs, /state\.dailyEarnings = stats\.getDailyEarnings\(\)/)
  assert.match(stateTs, /husbandryType: facility\.ranch\.husbandry_type === 1 \? '窝' : '棚'/, '栏舍带窝 / 棚，供放养筛选')
})

test('后端：claimMallGift 走 daily-benefit，确认时校验报价签名', () => {
  assert.match(contractTs, /'claimMallGift'\]/)
  assert.match(actionsTs, /claimMallGift: '领取牧场每日礼包'/)
  assert.match(actionsTs, /if \(action === 'claimMallGift'\) return prepareMallGift\(\)/)
  assert.match(actionsTs, /input\.expected\?\.signature !== mallGiftSignature\(\)/)
  assert.match(actionsTs, /require\('\.\/daily-benefit'\)\.claim\(\)/)
  assert.match(benefitTs, /function giftSignature\(\): string/)
  assert.match(benefitTs, /async function mallGiftView\(\)/)
})

test('后端：今日收益只记正向增加，/api/status 下发牧场页需要的四个字段', () => {
  assert.match(statsTs, /const EARNING_KEYS = \['1007', '1008', '7002', '1102'\]/)
  assert.match(statsTs, /addEarning\(data, key, value - day\.current\)/)
  assert.match(statsTs, /function getDailyEarnings\(\): DailyEarnings/)
  assert.match(statsTs, /yesterday/)
  assert.match(statsTs, /function bumpRanchRevision\(\): void/)
  assert.match(workerTs, /fullStats\.ranchNextChecks = \{/)
  assert.match(workerTs, /fullStats\.ranchDailyEarnings = ranchStats\.getDailyEarnings\(\)/)
  assert.match(workerTs, /fullStats\.ranchStateRevision = ranchStats\.getRanchRevision\(\)/)
  assert.match(workerTs, /fullStats\.ranchClaimedGiftDay = require\('\.\.\/services\/ranch\/daily-benefit'\)\.getClaimedGiftDay\(\)/)
})

async function loadTs(relativePath) {
  const ts = (await import('typescript')).default
  const source = read(relativePath)
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, isolatedModules: true },
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}

test('折叠函数：console 视图 → evolution 快照（设施升级状态 / 窝棚 / 幼崽 / 货币字符串 id）', async () => {
  const { foldConsole, foldResult, localView } = await loadTs('../src/utils/ranch-console-fold.ts')
  assert.deepEqual(localView('animals', '5'), { view: 'console' })
  assert.deepEqual(localView('shop', '6'), { view: 'shop', shopId: 6 })
  assert.deepEqual(localView('mallGift', '5'), { view: 'tasks' })
  const now = 1_700_000_000_000
  const snapshot = foldConsole({
    serverTime: now,
    level: 12,
    currentExp: '300',
    neededExp: '500',
    grass: '88',
    currencies: [{ id: 1007, name: '金券', count: '1200' }, { id: 1008, name: '松果', count: '7' }],
    facilities: [
      { id: '11', name: '牧草机', level: 2, capacity: 50, upgradeState: 1, upgradeEndTime: now + 60000, feed: { count: 10, remainingSec: '300' }, ranch: null, next: { level: 3, capacity: 80, available: true, requiredLevel: 10, durationSec: 3600, costs: [{ id: 1007, name: '金券', count: '500' }] } },
      { id: '12', name: '棚', level: 1, capacity: 4, upgradeState: 0, upgradeEndTime: 0, next: null, ranch: { count: 1, capacity: 4, husbandryType: '棚', animals: [{ id: 'a1', ranchId: '12', canProduce: true, canHarvest: false }], shelves: [{ canCollect: true }], hazards: [{ id: 'h1' }] } },
    ],
    bag: [
      { id: 1060001, uid: 'u1', name: '鸡蛋', count: '9', canSell: true, type: 106, animalId: null, sellPrices: [{ id: 1007, name: '金券', count: '5' }] },
      { id: 10101, uid: 'u2', name: '小鸡', count: '2', canSell: false, type: 105, animalId: 1, husbandryType: '窝' },
    ],
    tasks: [{ id: '300001', canClaim: true, rewards: [{ id: 1007, name: '金券', count: '10' }] }],
    mallGift: { status: 'ready', reward: { id: 80021, name: '罐头', count: '5' } },
    dailyEarnings: { day: '2026-12-16', amounts: { 1007: '30' }, revision: 1 },
  })
  assert.equal(snapshot.grass, '88')
  assert.deepEqual(snapshot.currencies.map(row => [row.id, row.total]), [['1007', '1200'], ['1008', '7']], '货币 id 折成字符串')
  const machine = snapshot.facilities[0]
  assert.equal(machine.upgrade.status, 'in_progress', '升级中')
  assert.equal(machine.upgrade.endTimeMs, now + 60000)
  assert.equal(machine.upgrade.canComplete, false)
  const pen = snapshot.facilities[1]
  assert.equal(pen.upgrade.status, 'max', '没有下一级就是满级')
  assert.equal(pen.ranch.husbandryType, '棚')
  assert.equal(snapshot.animals.length, 1, '动物按栏舍摊平')
  assert.equal(snapshot.animals[0].ranchId, '12')
  assert.equal(snapshot.inventory.length, 2)
  assert.deepEqual(snapshot.cubs.map(row => row.id), ['10101'], '幼崽 = 背包里带 animalId 的物品')
  assert.equal(snapshot.cubs[0].husbandryType, '窝')
  assert.equal(snapshot.tasksState, 'known')
  assert.equal(snapshot.mallGift.status, 'ready')
  assert.equal(snapshot.sceneRecoveryRequired, false)
  const result = foldResult('q1', 'harvest', '牧场收获', { status: 'confirmed', completed: 2, rewards: [{ id: 1060001, name: '鸡蛋', count: 2 }], notice: '完成' })
  assert.equal(result.outcome, 'confirmed')
  assert.equal(result.rewards[0].id, '1060001')
  assert.equal(foldResult('q2', 'clean', '清理牧场', { status: 'skipped' }).outcome, 'not_sent')
})

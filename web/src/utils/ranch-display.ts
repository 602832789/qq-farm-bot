/** 牧场动作的中文名与图标，供概览的「今日统计」网格展示。 */
export const ranchActionLabels: Record<string, string> = {
  buy: '购买商品',
  buyCan: '购买罐头',
  place: '放入幼崽',
  addGrass: '补充牧草',
  useCan: '装填罐头',
  feed: '使用罐头',
  produce: '开始生产',
  harvest: '收获动物',
  sell: '出售产物',
  clean: '清理灾害',
  activateShed: '激活棚舍',
  upgrade: '升级设施',
  completeUpgrade: '完成升级',
  claimTasks: '领取任务',
  reportEntry: '上报进度',
  exchange: '兑换商品',
  claimIllustrated: '图鉴领奖',
  claimDailyShare: '每日分享',
  steal: '偷取产物',
  stroke: '照料动物',
  release: '放生动物',
  putMosquito: '放蚊子',
  cleanFriend: '帮清理',
  produceFriend: '帮催产',
}

export const ranchActionIcons: Record<string, string> = {
  buy: 'i-carbon-shopping-cart',
  buyCan: 'i-carbon-shopping-cart',
  place: 'i-fas-paw',
  addGrass: 'i-carbon-sprout',
  useCan: 'i-carbon-chemistry',
  feed: 'i-carbon-chemistry',
  produce: 'i-carbon-play',
  harvest: 'i-carbon-crop-growth',
  sell: 'i-carbon-shopping-cart',
  clean: 'i-carbon-clean',
  activateShed: 'i-carbon-building',
  upgrade: 'i-carbon-arrow-up',
  completeUpgrade: 'i-carbon-checkmark',
  claimTasks: 'i-carbon-task-complete',
  reportEntry: 'i-carbon-document',
  exchange: 'i-carbon-arrows-horizontal',
  claimIllustrated: 'i-carbon-gift',
  claimDailyShare: 'i-carbon-share',
  steal: 'i-carbon-run',
  stroke: 'i-carbon-favorite',
  release: 'i-carbon-arrow-right',
  putMosquito: 'i-carbon-pest',
  cleanFriend: 'i-carbon-user-multiple',
  produceFriend: 'i-carbon-user-multiple',
}

/**
 * 牧场动作图标的配色，和农场首页「今日统计」保持同一套口径：
 * 同一语义用同一个色相（收获=绿、偷取=橙、任务=靛蓝、出售=粉…），
 * 一眼能分辨不同动作，也不再是整片同色。
 */
export const ranchActionColors: Record<string, string> = {
  buy: 'text-violet-500',
  buyCan: 'text-violet-400',
  place: 'text-amber-500',
  addGrass: 'text-lime-500',
  useCan: 'text-emerald-400',
  feed: 'text-emerald-500',
  produce: 'text-teal-500',
  harvest: 'text-green-500',
  sell: 'text-pink-500',
  clean: 'text-cyan-500',
  activateShed: 'text-sky-500',
  upgrade: 'text-sky-500',
  completeUpgrade: 'text-emerald-500',
  claimTasks: 'text-indigo-500',
  reportEntry: 'text-gray-400',
  exchange: 'text-violet-500',
  claimIllustrated: 'text-rose-500',
  claimDailyShare: 'text-blue-500',
  steal: 'text-orange-500',
  stroke: 'text-rose-400',
  release: 'text-orange-400',
  putMosquito: 'text-red-400',
  cleanFriend: 'text-blue-300',
  produceFriend: 'text-blue-400',
}

/** 今日统计里四项资源瓦片的配色：经验沿用农场的 `text-sky-500`。 */
export const ranchCurrencyColors: Record<number, string> = {
  1007: 'text-amber-500',
  1008: 'text-lime-600',
  7002: 'text-orange-400',
}

/**
 * 今日统计网格：始终展示全部动作（含 0），老版本也是这个效果 ——
 * 空白网格比一排 0 更容易让人以为页面坏了。
 */
export function ranchTodayOperations(
  operations: Record<string, number> | null | undefined,
  operationsDate: string | undefined,
  todayKey: string,
): Record<string, number> {
  const defaults = Object.fromEntries(Object.keys(ranchActionLabels).map(key => [key, 0]))
  return operationsDate === todayKey ? { ...defaults, ...operations } : defaults
}

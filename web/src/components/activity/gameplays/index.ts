import type { ActivityGameplayModule, ResolvedActivityGameplay } from './types'
import type { ActivityDirectoryItemDto, ActivityGameplayKey } from '@/stores/activity-center'
import { chuanshuGameplay } from './chuanshu'

const gameplayModules: Record<ActivityGameplayKey, ActivityGameplayModule> = {
  chuanshu: chuanshuGameplay,
}

/**
 * 从活动目录项推断玩法 key。
 *
 * 仓库只保留川蜀纪行（宠物旅行为长期玩法，独立页面），因此这里只认川蜀：
 * detailTarget / gameplayKey / 活动 ID / 名称四级判定，命中即 chuanshu。
 */
function inferGameplayKey(activity: ActivityDirectoryItemDto): ActivityGameplayKey | null {
  if (activity.gameplayKey === 'chuanshu')
    return 'chuanshu'
  if (activity.detailTarget === 'trip' || activity.detailTarget === 'pass' || activity.detailTarget === 'map' || activity.detailTarget === 'memory')
    return 'chuanshu'

  const activityIds = new Set(activity.activityIds.map(id => id.trim()))
  if (['2026122500', '2026122501'].some(id => activityIds.has(id)))
    return 'chuanshu'

  if (activity.name.trim().includes('川蜀'))
    return 'chuanshu'

  return null
}

export function resolveActivityGameplay(activity: ActivityDirectoryItemDto): ResolvedActivityGameplay | null {
  const gameplayKey = inferGameplayKey(activity)
  if (!gameplayKey)
    return null
  const module = gameplayModules[gameplayKey]
  if (!module)
    return null
  const entryTab = activity.detailTarget && module.tabs.includes(activity.detailTarget)
    ? activity.detailTarget
    : activity.gameplayTargets.find(tab => module.tabs.includes(tab)) || module.defaultTab
  return { module, entryTab, activity }
}

export function activityHasGameplay(activity: ActivityDirectoryItemDto) {
  return resolveActivityGameplay(activity) !== null
}

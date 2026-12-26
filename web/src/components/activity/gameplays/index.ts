import type { ActivityGameplayModule, ResolvedActivityGameplay } from './types'
import type { ActivityDirectoryItemDto, ActivityGameplayKey } from '@/stores/activity-center'
import { chuanshuGameplay } from './chuanshu'
import { winterWishGameplay } from './winterwish'

const gameplayModules: Record<ActivityGameplayKey, ActivityGameplayModule> = {
  chuanshu: chuanshuGameplay,
  winterwish: winterWishGameplay,
}

/**
 * 从活动目录项推断玩法 key。
 *
 * 仓库保留两个活动玩法：川蜀纪行（宠物期间为长期玩法，独立页面）与雪乡围炉。
 * detailTarget / gameplayKey / 活动 ID / 名称四级判定，命中即返回对应 key。
 */
function inferGameplayKey(activity: ActivityDirectoryItemDto): ActivityGameplayKey | null {
  if (activity.gameplayKey === 'winterwish' || activity.detailTarget === 'winterwish')
    return 'winterwish'
  if (activity.gameplayKey === 'chuanshu')
    return 'chuanshu'
  if (activity.detailTarget === 'trip' || activity.detailTarget === 'pass' || activity.detailTarget === 'map' || activity.detailTarget === 'memory')
    return 'chuanshu'

  const activityIds = new Set(activity.activityIds.map(id => id.trim()))
  if (['2026122200', '2026122201', '2026122202', '2026122204', '2026122205'].some(id => activityIds.has(id)))
    return 'winterwish'
  if (['2026122500', '2026122501'].some(id => activityIds.has(id)))
    return 'chuanshu'

  const name = activity.name.trim()
  if (name.includes('雪乡'))
    return 'winterwish'
  if (name.includes('川蜀'))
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

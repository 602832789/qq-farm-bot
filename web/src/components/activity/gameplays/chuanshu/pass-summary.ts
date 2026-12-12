import type { TravelItemDto, TravelPassDto, TravelPassTierDto } from '@/stores/travel'

/**
 * 川蜀纪行战令的派生数据。
 *
 * 战令协议里一档只有一个 `repeated corepb.Item reward`（GrowthFundTierView.reward = 3），
 * 不存在「免费 / 进阶」两条奖励轨，因此这里只按单轨统计：
 * `state` 1=未达成 2=可领取 3=已领取，`conditions[].target` 是积分门槛。
 *
 * 页面头部概览和档位列表都要用同一套口径，抽成纯函数避免两处各算一遍再对不上。
 */
export interface PassSummary {
  total: number
  /** 已达成（可领 + 已领）档位数 */
  reached: number
  ready: number
  claimed: number
  /** 已达成档位占比，0~100 */
  reachedPct: number
  progress: number
  /** 下一档（第一个未达成的门槛档），全达成时为 null */
  nextTier: TravelPassTierDto | null
  /** 距下一档还差的积分 */
  nextGap: number
  unlocked: boolean
  costs: TravelItemDto[]
  claimableIds: number[]
}

/** 档位积分门槛：条件里第一条 target > 0 的；0 表示无门槛。 */
export function passTarget(tier: TravelPassTierDto): number {
  const condition = tier.conditions.find(row => row.target > 0)
  return condition ? condition.target : 0
}

/** 档位自身进度百分比（current / target）；已可领取直接算满。 */
export function passRatio(tier: TravelPassTierDto): number {
  if (tier.state >= 2)
    return 100
  const condition = tier.conditions.find(row => row.target > 0)
  if (!condition || condition.target <= 0)
    return 0
  return Math.max(0, Math.min(100, Math.round(condition.current / condition.target * 100)))
}

export function passStateLabel(tier: TravelPassTierDto): string {
  if (tier.state === 3)
    return '已领取'
  if (tier.state === 2)
    return '可领取'
  return '未达成'
}

export function summarizePass(pass: TravelPassDto | null): PassSummary {
  const tiers = pass?.tiers ?? []
  const total = tiers.length
  const ready = tiers.filter(tier => tier.state === 2).length
  const claimed = tiers.filter(tier => tier.state === 3).length
  const reached = tiers.filter(tier => tier.state !== 1).length
  const progress = pass?.progress ?? 0
  const nextTier = tiers.find(tier => tier.state === 1 && passTarget(tier) > 0) ?? null
  return {
    total,
    reached,
    ready,
    claimed,
    reachedPct: total ? Math.round(reached / total * 100) : 0,
    progress,
    nextTier,
    nextGap: nextTier ? Math.max(0, passTarget(nextTier) - progress) : 0,
    unlocked: !!pass?.unlocked,
    costs: pass?.costs ?? [],
    claimableIds: pass?.claimable ?? [],
  }
}

/** 奖励道具图标：服务端 image 指向种子贴图目录，这批道具不在里面，交给调用方回落文字牌。 */
export function passLootKey(tier: TravelPassTierDto, item: TravelItemDto, index: number): string {
  return `${tier.id}-${item.id}-${index}`
}

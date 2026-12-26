/**
 * 活动开关的可见性判定。
 *
 * 背景：设置页「日常与活动」里每个活动的自动化开关，只在活动**还没结束**时展示。
 * 留一个怎么点都不会生效的开关，用户会以为打开了却什么都不发生。
 *
 * 早期实现是逐个硬编码时间窗常量（`SHARE_REWARD_ACTIVITY_WINDOW` 等），
 * 新活动结束后必须手动补一条常量，否则开关永远不消失 —— 牧歌初启、以薯换福
 * 就是这样漏掉的。这里改成**读活动目录的真实 endTime**，任何活动结束都自动隐藏，
 * 不需要再维护常量。
 *
 * 两种判定来源，优先级从高到低：
 *   1. 目录里能找到该玩法的条目 → 用它的 endTime 与服务器时间比对（权威）；
 *   2. 目录里找不到（未加载 / 服务端没下发 / 账号未运行）→ 退回硬编码窗口常量；
 *   3. 两者都没有 → 视为可见（宁可多显示，也不要误藏一个还在跑的活动）。
 *
 * 注意「未开始」不隐藏：用户可以提前把配置做好，真正执行由服务端在活动开启后判定。
 */

/** 目录条目里够用的字段子集，避免这里依赖 store 的完整 DTO。 */
export interface ActivityWindowLike {
  name?: string | null
  activityIds?: string[]
  gameplayKey?: string | null
  startTime?: number | null
  endTime?: number | null
}

export interface ActivityWindowSource {
  /** 活动目录快照；未加载时传空数组。 */
  activities: readonly ActivityWindowLike[]
  /** 服务器当前时间（毫秒）。 */
  nowMs: number
}

/**
 * 玩法 → 兜底窗口常量。只在目录查不到该玩法时使用。
 * 新活动不需要往这里加：目录能覆盖到就不用兜底。
 */
export interface FallbackWindow {
  startMs: number
  endMs: number
}

export interface ActivityIdentity {
  /** 目录版本未标 gameplayKey 时，用活动组/子活动 ID 识别。 */
  activityIds?: readonly string[]
  /** 目录既无玩法键也无 ID 关联时，用标准目录名称兜底匹配。 */
  names?: readonly string[]
  /**
   * 目录已加载但找不到该活动，或条目没有 endTime 时，按结束处理。
   * 仅用于目录是唯一权威来源的限时活动，避免目录列为往期/已下架时仍露出开关。
   */
  unknownIsEnded?: boolean
}

/**
 * 判断某个玩法的活动是否已经结束。
 *
 * @param gameplayKey 活动目录里的 `gameplayKey`（`muge` / `yishuhuanfu` / `milk` / `happy` ...）
 * @param source      目录快照与服务器时间
 * @param fallback    目录查不到时用的兜底窗口
 * @param identity    目录兼容匹配条件；给出时同时按活动 ID / 名称识别
 */
export function isActivityGameplayEnded(
  gameplayKey: string,
  source: ActivityWindowSource,
  fallback?: FallbackWindow | null,
  identity?: ActivityIdentity,
): boolean {
  const ids = new Set((identity?.activityIds || []).map(String))
  const names = new Set((identity?.names || []).map(normalizeName))
  const matched = source.activities.filter((activity) => {
    if (activity.gameplayKey === gameplayKey)
      return true
    if (activity.activityIds?.some(id => ids.has(String(id))))
      return true
    return !!activity.name && names.has(normalizeName(activity.name))
  })

  // 目录里有该玩法：以条目 endTime 为准。同一玩法可能有多期，只要还有一期没结束就算未结束。
  if (matched.length > 0) {
    const ends = matched.map(activity => toMs(activity.endTime))
    const validEnds = ends.filter((value): value is number => value !== null)
    if (validEnds.some(endMs => source.nowMs < endMs))
      return false
    if (validEnds.length === matched.length && validEnds.length > 0)
      // 与 ActivityDirectoryPage.activityStatus 保持一致：endTime 到达当秒即算已结束。
      return true
    if (identity?.unknownIsEnded)
      return true
  }
  else if (identity?.unknownIsEnded) {
    // 目录已加载后仍无匹配：此活动当前不在活动目录中，按已结束/已下架处理。
    return true
  }

  if (fallback && Number.isFinite(fallback.endMs))
    return source.nowMs > fallback.endMs

  return false
}

/** 目录条目里取某个玩法的活动名，用于「XX 活动已结束」这类文案。 */
export function activityGameplayName(gameplayKey: string, activities: readonly ActivityWindowLike[]): string {
  const matched = activities.find(activity => activity.gameplayKey === gameplayKey && activity.name)
  return String(matched?.name || '')
}

function normalizeName(value: string): string {
  return value.trim().replace(/[\s·・]/g, '').toLowerCase()
}

function toMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // 秒级时间戳（< 1e12）统一转毫秒：服务端下发的 begin/end 是秒。
    return value < 1e12 ? value * 1000 : value
  }
  return null
}

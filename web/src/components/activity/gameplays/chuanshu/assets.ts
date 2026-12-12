/**
 * 川蜀纪行素材路径。
 *
 * 素材来自 Cocos extraRes 的 petTravel* 图集，`tools/download-travel-assets.js`
 * 按 <图集>/<图名>.png 落在 `web/public/activity-assets/chuanshu/` 下。
 * 服务端与快照里只存图名（如 `img_petTrevelIcon_food6`），这里按前缀还原目录。
 */
const DIR_BY_PREFIX: Array<[string, string]> = [
  ['img_petTrevelIcon', 'petTravelIcon'],
  ['img_petTravelCard', 'petTravelCards'],
  ['icon_petTravel_dog', 'petTravelDogIcon'],
  // 卡牌碎片·川蜀（ItemInfo 1010）
  ['icon_petTravel_cardChip', 'icon'],
  // 文创藏品（ItemInfo type35 组 6，蜀不胜数）
  ['icon_collect_', 'collectIcon'],
  ['img_petTravelCityDetail', 'petTravelCityDetail'],
  ['img_petTravelLetter', 'petTravelLetter'],
  ['img_petTravelRecord', 'petTravelRecord'],
  ['img_petTravelMap', 'petTravelMap'],
]

export function travelAsset(name?: string): string {
  const key = String(name || '').trim()
  if (!key)
    return ''
  const dir = DIR_BY_PREFIX.find(([prefix]) => key.startsWith(prefix))?.[1] || 'petTravelIcon'
  return `${import.meta.env.BASE_URL}activity-assets/chuanshu/${dir}/${key}.png`
}

/**
 * 战令奖励道具的图标。
 *
 * 服务端 `itemDto.image` 给的是 `/game-config/seed_images_named/seed_images/<id>.png`，
 * 但这一批道具（金币 / 钻石 / 金豆豆 / 纪行之证 / 卡牌碎片）不在种子贴图目录里，
 * 直接用会裂图。这里按 id 换成真实存在的官方资源图，剩下的交给调用方回落成文字牌。
 */
const ITEM_ICON_BY_ID: Record<string, string> = {
  // 钱包三种货币，与个人资源条、仪表盘用同一套 resource-icons 大图
  1001: 'game-config/resource-icons/gold.png',
  1004: 'game-config/resource-icons/diamond.png',
  1005: 'game-config/resource-icons/gold-bean.png',
}

export function travelItemIcon(id?: string | number, image?: string): string {
  const key = String(id ?? '').trim()
  if (key === '1010')
    return travelAsset('icon_petTravel_cardChip')
  const mapped = ITEM_ICON_BY_ID[key]
  if (mapped)
    return `${import.meta.env.BASE_URL}${mapped}`
  return String(image || '').trim()
}

/** 未解锁/守护中的灰态：直接给素材加 CSS 滤镜，不额外下载灰图。 */
export const GRAY_FILTER = 'grayscale(1) saturate(0.32) opacity(0.62)'

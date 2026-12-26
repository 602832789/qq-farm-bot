import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'

export type ActivityTabKey = 'trip' | 'pass' | 'map' | 'memory' | 'winterwish'
export type ActivityGameplayKey = 'chuanshu' | 'winterwish'
export type ActivityRecord = Record<string, unknown>

export interface ActivityDirectoryItemDto {
  id: string
  activityIds: string[]
  name: string
  startTime: number | null
  endTime: number | null
  instanceId?: string | null
  gameplayKey: ActivityGameplayKey | null
  gameplayTargets: ActivityTabKey[]
  detailTarget: ActivityTabKey | null
}

export interface ActivityItemDto {
  id: string
  name: string
  count: string
  image: string
  rarity: string | number | null
}

export interface ActivityRewardDto extends ActivityItemDto {
  locked: boolean
  claimed: boolean
}

export interface ActivityRulesDto {
  title: string
  paragraphs: string[]
  lines?: string[]
}

export interface PassNodeDto {
  id: string
  level: string
  statusCode: string
  keyLevel: boolean
  locked: boolean
  claimed: boolean
  claimable: boolean
  current: boolean
  rewards: ActivityRewardDto[]
}

export interface TravelPassDto {
  activityId: string
  title: string
  description: string
  level: string | null
  progress: number | null
  progressMax: number | null
  claimedThroughLevel: string | null
  rules: ActivityRulesDto
  nodes: PassNodeDto[]
}

export interface SolarTermDto {
  id: string
  name: string
  title: string
  englishName: string
  description: string
  rewardTitle: string
  rewardDescription: string
  statusCode: string
  startTime: number | null
  endTime: number | null
  current: boolean
  locked: boolean
  claimed: boolean
  claimable: boolean
  rewards: ActivityRewardDto[]
}

export interface SolarTermsDto {
  title: string
  description: string
  rewardTitle: string
  rewardDescription: string
  serverTime: number | null
  currentTermId: string
  terms: SolarTermDto[]
}

export interface ActivityActionDto {
  enabled: boolean
  available: boolean
  attemptable?: boolean
  attemptableCount?: number | null
  availabilityKnown: boolean
  count: number | null
}

/** 只保留仓库仍在用的动作位：战令领取与节令领取。 */
export interface ActivityActionsDto {
  claimPass: ActivityActionDto
  claimSolar: ActivityActionDto
}

export interface ActivityCenterSnapshotDto {
  serverTime: number | null
  activities: ActivityDirectoryItemDto[]
  solarTerms: SolarTermsDto | null
  actions: ActivityActionsDto
}

export type ActivityMutationKey = 'claimPass' | 'claimSolar'

function isRecord(value: unknown): value is ActivityRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function record(value: unknown): ActivityRecord {
  return isRecord(value) ? value : {}
}

function records(value: unknown): ActivityRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function first(...values: unknown[]): unknown {
  return values.find(value => value !== undefined && value !== null && value !== '')
}

function text(...values: unknown[]): string {
  const value = first(...values)
  return value === undefined || value === null ? '' : String(value)
}

function bool(...values: unknown[]): boolean {
  for (const value of values) {
    if (value === true || value === 1 || value === '1' || value === 'true')
      return true
    if (value === false || value === 0 || value === '0' || value === 'false')
      return false
  }
  return false
}

function finiteNumber(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function toMilliseconds(value: unknown): number | null {
  const parsed = finiteNumber(value)
  if (parsed === null)
    return null
  // 服务端下发秒级时间戳时补成毫秒；已经是毫秒的原样返回。
  return parsed > 0 && parsed < 10_000_000_000 ? parsed * 1000 : parsed
}

function plainText(value: unknown): string {
  if (Array.isArray(value))
    return value.map(item => plainText(item)).filter(Boolean).join('\n')
  if (isRecord(value))
    return plainText(first(value.text, value.content, value.value, value.title))
  return text(value)
}

function descriptionOf(raw: ActivityRecord): string {
  return plainText(first(raw.description, raw.desc, raw.introduction, raw.intro, raw.content))
}

function normalizeRules(value: unknown): ActivityRulesDto {
  const raw = record(value)
  const paragraphs = [
    ...records(first(raw.paragraphs, raw.lines)).map(item => plainText(item)),
    ...(Array.isArray(first(raw.paragraphs, raw.lines))
      ? (first(raw.paragraphs, raw.lines) as unknown[]).filter(item => !isRecord(item)).map(item => plainText(item))
      : []),
  ].filter(Boolean)
  if (!paragraphs.length) {
    const textValue = plainText(first(raw.text, raw.content, raw.description))
    if (textValue)
      paragraphs.push(textValue)
  }
  return {
    title: plainText(raw.title),
    paragraphs,
    lines: [...paragraphs],
  }
}

function normalizeItem(value: unknown): ActivityItemDto {
  const raw = record(value)
  return {
    id: text(raw.id, raw.itemId, raw.item_id),
    name: text(raw.name, raw.itemName, raw.item_name, raw.title),
    count: text(raw.count, raw.quantity, raw.num, raw.amount),
    image: text(raw.image, raw.imageUrl),
    rarity: first(raw.rarity, raw.quality, raw.qualityCode) as string | number | null ?? null,
  }
}

function normalizeReward(value: unknown, inheritedLocked = false): ActivityRewardDto {
  const raw = record(value)
  const item = normalizeItem(isRecord(raw.item) ? { ...raw, ...raw.item } : raw)
  return {
    ...item,
    locked: inheritedLocked || bool(raw.locked, raw.isLocked),
    claimed: bool(raw.claimed, raw.received, raw.isClaimed),
  }
}

function statusIs(status: string, ...candidates: string[]): boolean {
  return candidates.includes(status.toLowerCase())
}

function normalizePassNode(value: unknown, index: number): PassNodeDto {
  const raw = record(value)
  const statusCode = text(raw.status, raw.statusCode, raw.status_code, raw.state)
  const rewards = records(first(raw.rewards, raw.reward, raw.items)).map(item => normalizeReward(item))
  return {
    id: text(raw.id, raw.nodeId, raw.node_id, index),
    level: text(raw.level, raw.grade, index + 1),
    statusCode,
    keyLevel: bool(raw.keyLevel, raw.key_level, raw.milestone),
    locked: bool(raw.locked, raw.isLocked) || statusIs(statusCode, 'locked', 'lock', '2'),
    claimed: bool(raw.claimed, raw.received, raw.isClaimed) || statusIs(statusCode, 'claimed', 'received', '3'),
    claimable: bool(raw.claimable, raw.canClaim) || statusIs(statusCode, 'claimable', 'canclaim', '1'),
    current: bool(raw.current, raw.isCurrent),
    rewards,
  }
}

export function normalizePass(value: unknown): TravelPassDto | null {
  if (!isRecord(value))
    return null
  const raw = value
  const nodeValues = records(first(raw.nodes, raw.levels, raw.rewards))
  const levelValue = first(raw.level, raw.currentLevel, raw.current_level)
  const claimedThroughValue = first(raw.claimedThroughLevel, raw.claimed_through_level)
  return {
    activityId: text(raw.activityId, raw.activity_id),
    title: text(raw.title, raw.name),
    description: descriptionOf(raw),
    level: levelValue === undefined || levelValue === null || levelValue === '' ? null : String(levelValue),
    progress: finiteNumber(first(raw.progress, raw.currentProgress, raw.current_progress, raw.points, raw.score)),
    progressMax: finiteNumber(first(raw.progressMax, raw.progressTarget, raw.progress_target, raw.progress_max, raw.target, raw.nextLevelProgress)),
    claimedThroughLevel: claimedThroughValue === undefined || claimedThroughValue === null || claimedThroughValue === '' ? null : String(claimedThroughValue),
    rules: normalizeRules(first(raw.rules, raw.rule, raw.content)),
    nodes: nodeValues.map((node, index) => normalizePassNode(node, index)),
  }
}

function normalizeSolarTerm(value: unknown, index: number): SolarTermDto {
  const raw = record(value)
  const statusCode = text(raw.status, raw.statusCode, raw.status_code)
  return {
    id: text(raw.id, raw.termId, raw.term_id, index),
    name: text(raw.name, raw.termName, raw.term_name),
    title: text(raw.title, raw.name),
    englishName: text(raw.englishName, raw.english_name),
    description: descriptionOf(raw),
    rewardTitle: text(raw.rewardTitle, raw.reward_title),
    rewardDescription: text(raw.rewardDescription, raw.reward_description),
    statusCode,
    startTime: toMilliseconds(first(raw.startTime, raw.start_time, raw.beginTime, raw.begin_time)),
    endTime: toMilliseconds(first(raw.endTime, raw.end_time)),
    current: bool(raw.current, raw.isCurrent),
    locked: bool(raw.locked, raw.isLocked) || statusIs(statusCode, 'locked', 'lock'),
    claimed: bool(raw.claimed, raw.received, raw.isClaimed) || statusIs(statusCode, 'claimed', 'received'),
    claimable: bool(raw.claimable, raw.canClaim) || statusIs(statusCode, 'claimable', 'canclaim'),
    rewards: records(first(raw.rewards, raw.reward, raw.items)).map(item => normalizeReward(item)),
  }
}

function normalizeSolarTerms(value: unknown): SolarTermsDto | null {
  if (!isRecord(value))
    return null
  const raw = value
  const terms = records(first(raw.terms, raw.items, raw.solarTerms, raw.solar_terms))
    .map((term, index) => normalizeSolarTerm(term, index))
  return {
    title: text(raw.title, raw.name),
    description: descriptionOf(raw),
    rewardTitle: text(raw.rewardTitle, raw.reward_title),
    rewardDescription: text(raw.rewardDescription, raw.reward_description),
    serverTime: toMilliseconds(first(raw.serverTime, raw.server_time)),
    currentTermId: text(raw.currentTermId, raw.current_term_id),
    terms,
  }
}

/**
 * 活动目录归一化。
 *
 * 仓库保留两个活动玩法：川蜀纪行（战令 trip / pass / map / memory）与
 * 雪乡围炉（祈愿 wish / 兑换商店 / 有福同享分享 / 规则）。其余条目的
 * gameplayKey / detailTarget 一律置空，前端据此显示为「等待活动适配」。
 */
export function normalizeActivityDirectory(value: unknown): ActivityDirectoryItemDto[] {
  const list = Array.isArray(value)
    ? value
    : records(first(record(value).activities, record(value).list, record(value).items))
  const CHUANSHU_IDS = ['2026122500', '2026122501']
  const CHUANSHU_TABS: ActivityTabKey[] = ['trip', 'pass', 'map', 'memory']
  const WINTER_WISH_IDS = ['2026122200', '2026122201', '2026122202', '2026122204', '2026122205']
  return list.filter(isRecord).map((raw, index) => {
    const activityIds = (Array.isArray(first(raw.activityIds, raw.activity_ids, raw.ids))
      ? (first(raw.activityIds, raw.activity_ids, raw.ids) as unknown[]).map(id => text(id)).filter(Boolean)
      : [text(raw.id, raw.activityId, raw.activity_id)])
      .filter(Boolean)
    const name = text(raw.name, raw.title)
    const isChuanshu = activityIds.some(id => CHUANSHU_IDS.includes(id))
      || text(raw.gameplayKey, raw.gameplay_key) === 'chuanshu'
      || name.includes('川蜀')
    const isWinterWish = activityIds.some(id => WINTER_WISH_IDS.includes(id))
      || text(raw.gameplayKey, raw.gameplay_key) === 'winterwish'
      || name.includes('雪乡')
    const detailTargetRaw = text(raw.detailTarget, raw.detail_target)
    return {
      id: text(raw.id, raw.activityId, raw.activity_id, index),
      activityIds,
      name,
      startTime: toMilliseconds(first(raw.startTime, raw.start_time, raw.beginTime, raw.begin_time)),
      endTime: toMilliseconds(first(raw.endTime, raw.end_time)),
      instanceId: text(raw.instanceId, raw.instance_id) || null,
      gameplayKey: isWinterWish ? 'winterwish' as const : (isChuanshu ? 'chuanshu' as const : null),
      gameplayTargets: isWinterWish
        ? ['winterwish' as ActivityTabKey]
        : (isChuanshu
          ? (CHUANSHU_TABS.includes(detailTargetRaw as ActivityTabKey) ? [detailTargetRaw as ActivityTabKey] : [...CHUANSHU_TABS])
          : []),
      detailTarget: isWinterWish
        ? 'winterwish' as ActivityTabKey
        : (isChuanshu
          ? (CHUANSHU_TABS.includes(detailTargetRaw as ActivityTabKey) ? detailTargetRaw as ActivityTabKey : 'trip')
          : null),
    }
  })
}

function findAction(source: ActivityRecord, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (source[alias] !== undefined)
      return source[alias]
  }
  return undefined
}

function normalizeAction(actions: ActivityRecord, capabilities: ActivityRecord, aliases: string[]): ActivityActionDto {
  const raw = record(findAction(actions, aliases) ?? findAction(capabilities, aliases))
  const count = finiteNumber(first(raw.count, raw.availableCount, raw.available_count, raw.num))
  const available = bool(raw.available, raw.canClaim, raw.can_claim)
  return {
    enabled: bool(raw.enabled, raw.open) || available,
    available,
    attemptable: raw.attemptable === undefined ? undefined : bool(raw.attemptable),
    attemptableCount: finiteNumber(first(raw.attemptableCount, raw.attemptable_count)),
    availabilityKnown: raw.available !== undefined || raw.canClaim !== undefined || raw.can_claim !== undefined,
    count,
  }
}

const EMPTY_ACTION: ActivityActionDto = {
  enabled: false,
  available: false,
  availabilityKnown: false,
  count: null,
}

export function normalizeActivitySnapshot(value: unknown): ActivityCenterSnapshotDto {
  const envelope = record(value)
  const root = record(first(envelope.snapshot, envelope.data, value))
  const actionsRaw = record(root.actions)
  const capabilitiesRaw = record(first(root.capabilities, record(first(root.solarTerms, root.solar)).capabilities))
  return {
    serverTime: toMilliseconds(first(root.serverTime, root.server_time)),
    activities: normalizeActivityDirectory(first(root.activities, root.activityList, root.activity_list)),
    solarTerms: normalizeSolarTerms(first(root.solarTerms, root.solar_terms, root.solar)),
    actions: {
      claimPass: findAction(actionsRaw, ['claimPass', 'passClaim', 'pass_claim']) !== undefined
        ? normalizeAction(actionsRaw, capabilitiesRaw, ['claimPass', 'passClaim', 'pass_claim'])
        : { ...EMPTY_ACTION },
      claimSolar: findAction(actionsRaw, ['claimSolar', 'solarClaim', 'solar_claim']) !== undefined
        ? normalizeAction(actionsRaw, capabilitiesRaw, ['claimSolar', 'solarClaim', 'solar_claim'])
        : { ...EMPTY_ACTION },
    },
  }
}

function errorMessage(error: unknown, fallback = '活动数据加载失败'): string {
  const raw = record(error)
  const code = text(raw.code, record(raw.response).status, record(record(raw.response).data).code)
  if (code && activityErrorMessages[code])
    return activityErrorMessages[code]!
  return text(record(record(error).response).data && record(record(record(error).response).data).error, record(error).message) || fallback
}

const activityErrorMessages: Record<string, string> = {
  1034038: '当前没有可领取的奖励，可能已经领取过，请稍后或明天再来看看',
  1034001: '当前活动暂不可操作，请稍后再试',
}

function responsePayload(value: unknown): unknown {
  const raw = record(value)
  if (raw.data !== undefined)
    return raw.data
  return value
}

export const useActivityCenterStore = defineStore('activity-center', () => {
  const snapshot = ref<ActivityCenterSnapshotDto>(normalizeActivitySnapshot({}))
  const loading = ref(false)
  const error = ref('')
  const actionError = ref('')
  const notice = ref('')
  const loadedAccountId = ref('')
  const serverClockOffset = ref(0)
  const requestVersion = ref(0)
  const pendingLoads = new Map<string, Promise<boolean>>()
  const pendingActions = ref<Record<ActivityMutationKey, boolean>>({
    claimPass: false,
    claimSolar: false,
  })

  const activities = computed(() => snapshot.value.activities)
  const solarTerms = computed(() => snapshot.value.solarTerms)
  const actions = computed(() => snapshot.value.actions)
  const serverNow = computed(() => Date.now() + serverClockOffset.value)
  const tabBadges = computed<Partial<Record<ActivityTabKey, boolean>>>(() => ({
    pass: actions.value.claimPass.available,
  }))

  function reset() {
    requestVersion.value += 1
    // 在途请求一并作废：切号后复用同一 accountId 的旧 Promise 会把上一个会话的数据写回快照。
    pendingLoads.clear()
    snapshot.value = normalizeActivitySnapshot({})
    loading.value = false
    error.value = ''
    actionError.value = ''
    notice.value = ''
    loadedAccountId.value = ''
    serverClockOffset.value = 0
    pendingActions.value = { claimPass: false, claimSolar: false }
  }

  function clearActionMessages() {
    actionError.value = ''
    notice.value = ''
  }

  function isCurrent(version: number, accountId: string) {
    const storedAccountId = typeof localStorage === 'undefined' ? accountId : String(localStorage.getItem('current_account_id') || '')
    return requestVersion.value === version && storedAccountId === accountId
  }

  function applySnapshot(value: unknown, clientStartedAt = Date.now()) {
    const normalized = normalizeActivitySnapshot(value)
    snapshot.value = normalized
    const serverTime = [normalized.serverTime, normalized.solarTerms?.serverTime]
      .find(item => item !== null && item !== undefined)
    if (serverTime !== undefined && serverTime !== null)
      serverClockOffset.value = serverTime - Math.round((clientStartedAt + Date.now()) / 2)
  }

  async function fetchSnapshot(accountId: string) {
    const response = await api.get('/api/activity-center/snapshot', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    const payload = record(responsePayload(response.data))
    if (payload.ok === false)
      throw new Error(text(payload.error) || '活动数据加载失败')
    return payload.data ?? payload
  }

  function load(accountId: string, force: boolean): Promise<boolean> {
    const id = String(accountId || '')
    if (!id) {
      reset()
      return Promise.resolve(false)
    }
    const cached = pendingLoads.get(id)
    if (cached && !force)
      return cached
    const version = requestVersion.value + 1
    requestVersion.value = version
    if (force)
      pendingLoads.delete(id)
    loading.value = true
    error.value = ''
    const task = (async () => {
      const startedAt = Date.now()
      try {
        const data = await fetchSnapshot(id)
        if (!isCurrent(version, id))
          return false
        applySnapshot(data, startedAt)
        loadedAccountId.value = id
        return true
      }
      catch (cause: any) {
        if (isCurrent(version, id)) {
          error.value = errorMessage(cause)
          loadedAccountId.value = id
        }
        return false
      }
      finally {
        if (isCurrent(version, id))
          loading.value = false
        pendingLoads.delete(id)
      }
    })()
    pendingLoads.set(id, task)
    return task
  }

  async function mutate(key: ActivityMutationKey, path: string, accountId: string, body?: unknown) {
    const id = String(accountId || '')
    if (!id || pendingActions.value[key])
      return false
    pendingActions.value[key] = true
    actionError.value = ''
    notice.value = ''
    try {
      const response = await api.post(`/api/activity-center${path}`, body ?? {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const payload = record(responsePayload(response.data))
      if (payload.ok === false)
        throw new Error(text(payload.error) || '操作失败')
      notice.value = text(payload.notice) || '操作成功'
      // 写操作后重读快照，保证按钮状态与服务端一致。
      await load(id, true)
      return true
    }
    catch (cause: any) {
      actionError.value = errorMessage(cause, '操作失败')
      return false
    }
    finally {
      pendingActions.value[key] = false
    }
  }

  function claimPass(accountId: string) {
    return mutate('claimPass', '/travel/pass/claim', accountId)
  }

  function claimSolarTerm(_accountId: string, termId: string) {
    return mutate('claimSolar', '/solar/claim', _accountId, { termId })
  }

  function lazyLoad(accountId: string) {
    return load(accountId, false)
  }

  function refresh(accountId: string) {
    return load(accountId, true)
  }

  return {
    snapshot,
    activities,
    solarTerms,
    actions,
    tabBadges,
    loading,
    error,
    actionError,
    notice,
    loadedAccountId,
    serverClockOffset,
    serverNow,
    pendingActions,
    lazyLoad,
    refresh,
    claimPass,
    claimSolarTerm,
    clearActionMessages,
    reset,
  }
})

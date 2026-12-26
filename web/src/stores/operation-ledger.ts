import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'
import { createRequestGuard } from '@/utils/request-guard'

export type OperationScene = 'farm' | 'ranch'

export interface OperationItem {
  id: number
  name: string
  count: number
}

/** 后端按场景统一口径算好的标准指标：经验、收入、支出（农场为金币，牧场为金券）。 */
export interface EntryMetrics {
  exp: number
  income: number
  expense: number
}

export interface FarmEntry {
  id: string
  ts: number
  op: 'buy_seed' | 'plant' | 'fertilize' | 'harvest' | 'sell'
  seedId?: number
  seedName?: string
  count?: number
  totalCost?: number
  unitPrice?: number
  landCount?: number
  landIds?: number[]
  fertilizerId?: number
  fertilizerName?: string
  times?: number
  harvestCount?: number
  harvestInfo?: Array<{ landId: number, plantId?: number, name?: string, exp?: number }>
  items?: OperationItem[]
  goldEarned?: number
  actionLabel?: string
  day?: string
  metrics?: EntryMetrics
}

export interface RanchEntry {
  id: string
  ts: number
  action: string
  label: string
  completed: number
  costs: OperationItem[]
  rewards: OperationItem[]
  actionLabel?: string
  day?: string
  metrics?: EntryMetrics
}

export interface ActionSummary extends EntryMetrics {
  key: string
  label: string
  times: number
}

/** 农作物与牧场共用的汇总结构。 */
export interface OperationSummary {
  expLabel: string
  currency: { id: number, name: string }
  standardItemIds: number[]
  total: EntryMetrics & { times: number }
  actions: ActionSummary[]
}

export type OperationEntry = FarmEntry | RanchEntry

const PAGE_SIZE = 100

export const useOperationLedgerStore = defineStore('operationLedger', () => {
  const accountStore = useAccountStore()

  const scene = ref<OperationScene>('farm')
  const entries = ref<OperationEntry[]>([])
  const summary = ref<OperationSummary | null>(null)
  // 服务器时区的今天与逐日条数（按当前筛选统计全部记录，不受分页影响）
  const today = ref('')
  const dayCounts = ref<Record<string, number>>({})
  const hasMore = ref(false)
  const nextCursor = ref('')
  const loading = ref(false)
  const loadingMore = ref(false)
  const error = ref('')
  const loadMoreError = ref('')
  const days = ref(1)
  const op = ref('')
  // 每次筛选或账号变化都换代，旧请求晚到的结果直接丢弃，避免串号或串筛选
  const guard = createRequestGuard({ accountId: () => accountStore.currentAccountId })

  const isEmpty = computed(() => !loading.value && !error.value && entries.value.length === 0)

  function buildParams(before = '') {
    const params: Record<string, string | number> = { scene: scene.value, days: days.value, limit: PAGE_SIZE }
    if (op.value)
      params.op = op.value
    if (before)
      params.before = before
    return params
  }

  async function fetch() {
    const accountId = accountStore.currentAccountId
    const current = guard.next()
    entries.value = []
    summary.value = null
    today.value = ''
    dayCounts.value = {}
    hasMore.value = false
    nextCursor.value = ''
    error.value = ''
    loadMoreError.value = ''
    loadingMore.value = false
    if (!accountId) {
      loading.value = false
      return
    }
    loading.value = true
    try {
      const { data } = await api.get('/api/operation-ledger', {
        headers: { 'x-account-id': accountId },
        params: buildParams(),
      })
      if (guard.isStale(current))
        return
      if (!data?.ok)
        throw new Error(data?.error || '流水读取失败')
      entries.value = data.data.entries || []
      summary.value = data.data.summary || null
      today.value = data.data.today || ''
      dayCounts.value = data.data.dayCounts || {}
      hasMore.value = !!data.data.hasMore
      nextCursor.value = data.data.nextCursor || ''
    }
    catch (e: any) {
      if (!guard.isStale(current))
        error.value = e?.response?.data?.error || e?.message || '流水读取失败'
    }
    finally {
      if (!guard.isStale(current))
        loading.value = false
    }
  }

  async function fetchMore() {
    const accountId = accountStore.currentAccountId
    if (!accountId || !hasMore.value || !nextCursor.value || loading.value || loadingMore.value)
      return
    const current = guard.snapshot()
    loadingMore.value = true
    loadMoreError.value = ''
    try {
      const { data } = await api.get('/api/operation-ledger', {
        headers: { 'x-account-id': accountId },
        params: buildParams(nextCursor.value),
      })
      if (guard.isStale(current))
        return
      if (!data?.ok)
        throw new Error(data?.error || '流水读取失败')
      if (data.data.cursorInvalid) {
        void fetch()
        return
      }
      entries.value = [...entries.value, ...(data.data.entries || [])]
      hasMore.value = !!data.data.hasMore
      nextCursor.value = data.data.nextCursor || ''
    }
    catch (e: any) {
      if (!guard.isStale(current))
        loadMoreError.value = e?.response?.data?.error || e?.message || '流水读取失败'
    }
    finally {
      if (!guard.isStale(current))
        loadingMore.value = false
    }
  }

  /** 切换到某个场景并拉取；场景变化时清掉上一个场景的动作筛选。 */
  function open(value: OperationScene) {
    if (scene.value !== value) {
      scene.value = value
      op.value = ''
    }
    void fetch()
  }

  function setDays(value: number) {
    if (days.value === value)
      return
    days.value = value
    void fetch()
  }

  function setOp(value: string) {
    if (op.value === value)
      return
    op.value = value
    void fetch()
  }

  return {
    scene,
    entries,
    summary,
    today,
    dayCounts,
    hasMore,
    loading,
    loadingMore,
    error,
    loadMoreError,
    days,
    op,
    isEmpty,
    fetch,
    fetchMore,
    open,
    setDays,
    setOp,
  }
})

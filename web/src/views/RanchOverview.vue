<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch, watchEffect } from 'vue'
import { RouterLink } from 'vue-router'
import CheckCountdowns from '@/components/CheckCountdowns.vue'
import FarmHeader from '@/components/overview/FarmHeader.vue'
import { formatCount } from '@/components/ranch/ranch-shared'
import RanchCareerPanel from '@/components/ranch/RanchCareerPanel.vue'
import RanchLevelForecast from '@/components/ranch/RanchLevelForecast.vue'
import RanchPanel from '@/components/ranch/RanchPanel.vue'
import RanchStats from '@/components/ranch/RanchStats.vue'
import RunLogCard from '@/components/RunLogCard.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchConsoleStore } from '@/stores/ranch-console'
import { useStatusStore } from '@/stores/status'

/**
 * 牧场概览（移植自 qq-farm-evolution `views/Ranch.vue`）：
 * 农场头（牧场模式）+ 下次检查倒计时 + 生产情况卡 + 牧场统计 + 牧场操作台。
 * 数据与操作全部走 3007 原生接口（`/api/ranch?view=console|shop|tasks`、`/api/ranch/:action/quote`、`/api/ranch/:action`），
 * 由 `stores/ranch-console.ts` 折成 evolution 的快照形状。
 *
 * 保留本地版的两项：运行日志（统一 RunLogCard，默认牧场模块）与牧场生涯 / 升级预估。
 */
const accountStore = useAccountStore()
const ranch = useRanchConsoleStore()
const status = useStatusStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { currentAccountConnected: isOnline } = storeToRefs(status)
const panel = ref<InstanceType<typeof RanchPanel> | null>(null)

const locked = computed(() => ranch.errorCode === 'RANCH_LOCKED')

const snapshot = computed<any>(() => ranch.accountId === String(currentAccountId.value) ? ranch.state : null)
const facilities = computed<any[]>(() => snapshot.value?.facilities || [])
const animals = computed<any[]>(() => snapshot.value?.animals || [])
const cubs = computed<any[]>(() => snapshot.value?.cubs || [])
const tasks = computed<any[]>(() => snapshot.value?.tasks || [])
const inventory = computed<any[]>(() => snapshot.value?.inventory || [])

const producers = computed(() => animals.value.filter(row => row.canProduce).length)
const harvests = computed(() => animals.value.filter(row => row.canHarvest).length
  + facilities.value.reduce((n, row) => n + (row.ranch?.shelves?.filter((s: any) => s.canCollect).length || 0), 0))
const hazards = computed(() => facilities.value.reduce((n, row) => n + (row.ranch?.hazards?.length || 0), 0))
const claimable = computed(() => tasks.value.filter(row => row.canClaim).length)
const saleBatches = computed(() => inventory.value.filter(row => row.canSell === true).length)
const cubTotal = computed(() => cubs.value.reduce((n, row) => n + Number(row.count || 0), 0))
const grass = computed(() => snapshot.value?.grass ?? '—')
const level = computed(() => snapshot.value?.level || 0)
watchEffect(() => {
  const data = snapshot.value
  const day = status.currentStatusReady && status.status?.ranchClaimedGiftDay
  if (day && day === data?.dailyEarnings?.day && data?.mallGift && data.mallGift.status !== 'claimed')
    data.mallGift = { ...data.mallGift, status: 'claimed' }
})
// 自动化在后台改了牧场状态（ranchStateRevision 变化）就刷新面板；
// 用户手动打开的确认单与正在进行的核对不被打断。
let refreshed = ''
watch(() => {
  const revision = status.currentStatusReady && status.status?.ranchStateRevision
  if (!snapshot.value || !revision || revision <= (snapshot.value.automaticRevision ?? 0))
    return ''
  if (ranch.blocked || ranch.quote || ranch.reviewNotice || ranch.savingAutomation)
    return ''
  return `${currentAccountId.value}:${revision}`
}, (key) => {
  if (key && key !== refreshed) {
    refreshed = key
    void panel.value?.refresh()
  }
})
const automationState = computed(() => {
  const policy = status.currentStatusReady ? status.status?.automation : null
  if (!policy)
    return ''
  return ['ranch_harvest', 'ranch_produce', 'ranch_feed', 'ranch_clean', 'ranch_task'].some((key: string) => policy[key] === true) ? '托管已开启' : '托管已关闭'
})
const giftReady = computed(() => snapshot.value?.mallGift?.status === 'ready')
const connected = computed(() => !!(snapshot.value && !ranch.error))

const metrics = computed(() => [
  { key: 'grass', label: '牧草库存', value: connected.value ? String(grass.value) : '—', icon: 'i-fas-seedling', tone: 'text-emerald-500' },
  { key: 'produce', label: '可生产', value: connected.value ? String(producers.value) : '—', icon: 'i-fas-egg', tone: 'text-sky-500' },
  { key: 'harvest', label: '可收获', value: connected.value ? String(harvests.value) : '—', icon: 'i-fas-box-open', tone: 'text-indigo-500' },
  { key: 'clean', label: '待清理', value: connected.value ? String(hazards.value) : '—', icon: 'i-fas-broom', tone: 'text-rose-500' },
  { key: 'task', label: '任务可领', value: connected.value && snapshot.value?.tasksState === 'known' ? String(claimable.value) : '—', icon: 'i-fas-clipboard-check', tone: 'text-violet-500' },
])

// 本地版保留：牧场经验速率（后端 levelForecast.historyRate，口径与农场「本次经验/时」一致）。
const ranchExpRate = computed(() => {
  const rate = Number(snapshot.value?.levelForecast?.historyRate) || 0
  return snapshot.value?.neededExp && rate > 0 ? `${Math.floor(rate)}/时` : ''
})

function refresh() {
  void panel.value?.refresh()
}
</script>

<template>
  <div class="page-stack flex flex-col gap-5">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />
    <EmptyState v-else-if="locked" tone="error" title="牧场尚未解锁" :description="ranch.error" icon="i-carbon-warning-alt" />
    <section v-else class="ranch-page space-y-4">
      <div class="ranch-overview grid gap-4">
        <FarmHeader
          ranch title="牧场经营" :level="level" :active="connected"
          :state="connected ? '牧场数据已同步' : (ranch.loading ? '牧场同步中' : '牧场尚未同步')"
        >
          <template #hint>
            <span v-if="automationState" class="text-xs">{{ automationState }}</span>
          </template>
          <p class="mt-2 truncate text-sm" :title="currentAccount?.name">
            {{ currentAccount?.name || '尚未选择账号' }}
          </p>
          <template #actions>
            <button type="button" class="farm-action primary" :aria-busy="ranch.loading" :disabled="!currentAccountId || ranch.loading || ranch.operating" @click="refresh">
              <span class="i-carbon-renew" />{{ ranch.loading ? '同步中' : '刷新牧场' }}
            </button>
            <RouterLink to="/ranch/personal" class="farm-action">
              <span class="i-fas-horse" />动物与设施
            </RouterLink>
            <RouterLink to="/" class="farm-action">
              <span class="i-carbon-sprout" />返回农场
            </RouterLink>
          </template>
        </FarmHeader>
        <CheckCountdowns ranch />
      </div>

      <template v-if="snapshot">
        <section class="ui-card min-w-0 rounded-2xl p-4 lg:p-5" aria-label="牧场生产情况">
          <div class="ranch-metrics">
            <article v-for="item in metrics" :key="item.key" class="min-w-0">
              <div class="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                <span>{{ item.label }}</span>
                <span :class="[item.icon, item.tone]" />
              </div>
              <div class="[overflow-wrap:anywhere] mt-1.5 text-xl tabular-nums font-bold">
                {{ item.value }}
              </div>
            </article>
          </div>

          <div class="ranch-meta mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 pt-3">
            <div class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
              <span class="i-fas-horse text-emerald-500" />
              幼崽库存 <strong class="tabular-nums">{{ connected ? formatCount(cubTotal) : '—' }}</strong>
            </div>
            <div class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
              <span class="i-fas-shopping-basket text-amber-500" />
              可出售批次 <strong class="tabular-nums">{{ connected ? saleBatches : '—' }}</strong>
            </div>
            <div class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
              <span class="i-fas-gift text-rose-500" />
              每日礼包
              <button type="button" class="gift-link" :class="{ ready: giftReady }" :disabled="ranch.loading || ranch.operating || ranch.preparing || ranch.acknowledging" @click="panel?.refresh('mallGift')">
                {{ ranch.mallGiftLabel }}
              </button>
            </div>
            <div v-if="ranchExpRate" class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
              <span class="i-carbon-chart-line-smooth text-sky-500" />
              本次经验/时 <strong class="tabular-nums">{{ ranchExpRate }}</strong>
            </div>
          </div>
        </section>
        <RanchStats :snapshot="snapshot" :live-earnings="status.currentStatusReady ? status.status?.ranchDailyEarnings : null" />
        <div class="flex flex-wrap items-center gap-3">
          <RanchLevelForecast v-if="isOnline" :forecast="snapshot.levelForecast" />
        </div>
        <RanchCareerPanel v-if="snapshot.career" :key="currentAccountId" :career="snapshot.career" />
      </template>
      <!-- 操作台始终挂载（与 evolution 一致）：它自己负责首次读取、离线 / 未解锁提示与重试。 -->
      <RanchPanel ref="panel" :account-id="String(currentAccountId)" />

      <div class="flex flex-1 flex-col items-stretch gap-4">
        <!-- 运行日志按账号记录，与农场概览共用 -->
        <RunLogCard />
      </div>
    </section>
  </div>
</template>

<style scoped>
.ranch-page {
  min-width: 0;
  container: ranch-page / inline-size;
}
.ranch-metrics {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 1.5rem;
}
.ranch-metrics article + article {
  border-left: 1px solid var(--surface-border);
  padding-left: 1.4rem;
}
.ranch-meta {
  border-top: 1px solid var(--surface-border);
}
.gift-link {
  color: var(--theme-primary);
  font-weight: 600;
  min-height: 2rem;
  padding: 0.3rem 0.65rem;
  border-radius: 0.55rem;
  background: var(--surface-3);
}
.gift-link.ready {
  color: #b33750;
  background: #ffe3e8;
}
.gift-link:hover {
  text-decoration: underline;
}
.gift-link:disabled {
  opacity: 0.6;
}
@container ranch-page (min-width: 50rem) {
  .ranch-overview:has(> :nth-child(2)) {
    grid-template-columns: minmax(0, 1.9fr) minmax(20rem, 1fr);
  }
}
@container ranch-page (max-width: 43rem) {
  .ranch-metrics {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.9rem;
  }
  .ranch-metrics article + article {
    border-left: 0;
    padding-left: 0;
  }
}
@container ranch-page (max-width: 20rem) {
  .ranch-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>

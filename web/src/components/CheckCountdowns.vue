<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useStatusStore } from '@/stores/status'
import { formatDuration } from '@/utils/duration'

/**
 * 下次检查倒计时（移植自 evolution CheckCountdowns.vue）。
 * 3007 的 nextChecks 形状：farmRemainSec / helpRemainSec / stealRemainSec / *Enabled / *Quiet / harvestRemainSec。
 * 农场总开关取 automation.farm；到点由 status.automation 决定「已关闭」还是读数。
 */
const props = defineProps<{ ranch?: boolean }>()
const store = useStatusStore()
const now = ref(Date.now())
useIntervalFn(() => {
  now.value = Date.now()
}, 1000)
const status = computed(() => store.currentStatusReady ? store.status : null)
const checks = computed(() => props.ranch ? status.value?.ranchNextChecks : status.value?.nextChecks)
const connected = computed(() => status.value?.connection?.connected === true)
function remaining(seconds: number) {
  const elapsed = Math.max(0, Math.floor((now.value - store.statusReceivedAt) / 1000))
  return Math.max(0, Number(seconds || 0) - elapsed)
}
function countdown(seconds: number | undefined, enabled: boolean | undefined, quiet: boolean | undefined) {
  if (status.value && !connected.value)
    return '账号未登录'
  if (!checks.value)
    return '--:--:--'
  if (enabled === false)
    return '已关闭'
  if (quiet)
    return '静默时段'
  if (seconds == null || !Number.isFinite(Number(seconds)))
    return '--:--:--'
  const left = remaining(seconds)
  return left ? formatDuration(left) : '检查中...'
}
const nextHarvest = computed(() => {
  const seconds = checks.value?.harvestRemainSec
  if (!connected.value || seconds == null || !Number.isFinite(Number(seconds)))
    return ''
  const left = remaining(seconds)
  return left ? formatDuration(left) : '已到收获时间'
})
const nextFarmCheck = computed(() => countdown(
  checks.value?.farmRemainSec,
  status.value?.automation?.farm,
  checks.value?.farmQuiet,
))
const nextHelpCheck = computed(() => countdown(
  checks.value?.helpRemainSec,
  checks.value?.helpEnabled,
  checks.value?.helpQuiet,
))
const nextStealCheck = computed(() => countdown(
  checks.value?.stealRemainSec,
  checks.value?.stealEnabled,
  checks.value?.stealQuiet,
))
</script>

<template>
  <section class="countdowns ui-card" aria-label="下次检查倒计时">
    <header>
      <h2 class="inline-flex items-center gap-2 text-base font-semibold">
        <span class="i-carbon-time text-lg text-[var(--theme-primary)]" />下次检查
      </h2>
    </header>
    <div v-if="nextHarvest" class="harvest">
      <span class="inline-flex items-center gap-2"><span class="i-carbon-crop-growth text-lg" />最近收获</span>
      <strong>{{ nextHarvest }}</strong>
    </div>
    <dl>
      <div>
        <dt><span :class="ranch ? 'i-fas-horse' : 'i-carbon-sprout'" />{{ ranch ? '牧场' : '农场' }}</dt>
        <dd>{{ nextFarmCheck }}</dd>
      </div>
      <div>
        <dt><span class="i-carbon-user-multiple" />帮助</dt>
        <dd>{{ nextHelpCheck }}</dd>
      </div>
      <div>
        <dt><span class="i-carbon-run" />{{ ranch ? '偷产物' : '偷菜' }}</dt>
        <dd>{{ nextStealCheck }}</dd>
      </div>
    </dl>
    <p v-if="!ranch && checks?.stealRemainSec != null && connected" class="hint" title="偷菜按好友作物成熟时刻动态唤醒；未到成熟时间时显示下次探访倒计时">
      <span class="i-carbon-information" />偷菜按好友成熟时刻动态唤醒
    </p>
    <p v-if="ranch && checks?.stealRemainSec != null && connected" class="hint" title="根据好友动物生产和货架的最近一次观察安排复查">
      <span class="i-carbon-information" />偷产物按好友产物成熟时刻复查
    </p>
  </section>
</template>

<style scoped>
.countdowns {
  container-type: inline-size;
  min-width: 0;
  padding: 1rem 1.1rem;
  border-radius: 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 0.78rem;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}
header,
.harvest,
dt,
.hint {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
}
header,
.harvest {
  justify-content: space-between;
}
.harvest {
  font-size: 0.85rem;
  font-weight: 550;
  padding: 0.72rem 0.84rem;
  border-radius: 0.8rem;
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, transparent);
}
.harvest strong {
  font-size: 1.15rem;
  font-weight: 700;
}
dl {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.45rem;
}
dt {
  font-size: 0.78rem;
  color: var(--muted-text);
}
dt > span {
  font-size: 0.98rem;
}
dd {
  font-size: clamp(0.76rem, 5cqi, 0.97rem);
  font-weight: 650;
  margin-top: 0.28rem;
  overflow-wrap: anywhere;
}
.hint {
  color: var(--muted-text);
  font-size: 0.71rem;
}
@container (max-width: 17.5rem) {
  dl {
    grid-template-columns: 1fr;
  }
  dl > div {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  dd {
    margin-top: 0;
  }
}
</style>

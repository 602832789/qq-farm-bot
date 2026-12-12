<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import { ChuanshuPassTab } from '@/components/activity/gameplays/chuanshu'
import { travelAsset } from '@/components/activity/gameplays/chuanshu/assets'
import { summarizePass } from '@/components/activity/gameplays/chuanshu/pass-summary'
import { useAccountStore } from '@/stores/account'
import { useTravelStore } from '@/stores/travel'

/**
 * 活动「川蜀纪行」页：战令是活动内唯一内容，宠物旅行是长期玩法，已移到「宠物 → 宠物旅行」。
 * 页头只做活动身份与剩余时间，季情概览读的是旅行活动数据（城市 / 明信片 / 藏品 / 游历等级），
 * 积分与档位统一交给 ChuanshuPassTab，避免同一组数字在两处各算一遍。
 */
const emit = defineEmits<{ back: [] }>()

const accountStore = useAccountStore()
const travelStore = useTravelStore()
const { currentAccountId } = storeToRefs(accountStore)
const { pass, activity, passLoading, error, pending } = storeToRefs(travelStore)

const now = ref(Math.floor(Date.now() / 1000))
let clock: ReturnType<typeof setInterval> | null = null

function accountId() {
  return String(currentAccountId.value || '')
}

/** 页头底图：与宠物旅行页同一张官方场景图，右侧铺开、左侧压暗留白给标题。 */
const heroArt = `url("${travelAsset('img_petTravelRecord_topBg')}")`

const remainingText = computed(() => {
  const end = pass.value?.endTime ?? 0
  if (!end)
    return ''
  const left = end - now.value
  if (left <= 0)
    return '活动已结束'
  const days = Math.floor(left / 86400)
  const hours = Math.floor((left % 86400) / 3600)
  if (days > 0)
    return `剩余 ${days} 天 ${hours} 小时`
  const minutes = Math.floor((left % 3600) / 60)
  return hours > 0 ? `剩余 ${hours} 小时 ${minutes} 分` : `剩余 ${minutes} 分钟`
})

const summary = computed(() => summarizePass(pass.value))
const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})

/** 季情概览：只取旅行侧的真实进度，没有活动数据时整块隐藏，不留空壳。 */
const seasonTiles = computed(() => {
  const data = activity.value
  if (!data)
    return []
  const discovered = data.cities.filter(city => city.discovered).length
  const cardsOwned = data.collection.owned
  const cardsTotal = data.collection.total || data.collection.cards.length
  const collectedOwned = data.collections.filter(item => item.owned).length
  return [
    {
      key: 'city',
      label: '已发现城市',
      value: `${discovered}`,
      total: `/ ${data.cities.length}`,
      pct: data.cities.length ? Math.round(discovered / data.cities.length * 100) : 0,
    },
    {
      key: 'card',
      label: '明信片收录',
      value: `${cardsOwned}`,
      total: `/ ${cardsTotal}`,
      pct: cardsTotal ? Math.round(cardsOwned / cardsTotal * 100) : 0,
    },
    {
      key: 'collect',
      label: '文创藏品',
      value: `${collectedOwned}`,
      total: `/ ${data.collections.length}`,
      pct: data.collections.length ? Math.round(collectedOwned / data.collections.length * 100) : 0,
    },
    {
      key: 'level',
      label: '游历等级',
      value: `Lv.${data.level || 0}`,
      total: data.nextLevelExp ? `${data.exp || 0} / ${data.nextLevelExp}` : '',
      pct: data.nextLevelExp ? Math.round((data.exp || 0) / data.nextLevelExp * 100) : 0,
    },
  ]
})

async function refresh() {
  const id = accountId()
  if (!id)
    return
  await travelStore.loadPass(id)
  // 季情概览来自旅行活动数据。store 内部已按 loadedAccountId 做去重，
  // 这里必须无条件调用：只判 activity 是否为空会让切账号后继续显示上一个账号的进度。
  void travelStore.load(id)
}

/** 切账号后重拉：战令与季情都是按账号隔离的数据，不能沿用上一个账号的缓存。 */
watch(currentAccountId, (id) => {
  if (!id)
    return
  void travelStore.loadPass(String(id))
  void travelStore.load(String(id))
})

onMounted(() => {
  refresh()
  clock = setInterval(() => {
    now.value = Math.floor(Date.now() / 1000)
  }, 30000)
})

onUnmounted(() => {
  if (clock)
    clearInterval(clock)
  clock = null
})

function claimPass() {
  travelStore.claimPass(accountId())
}
</script>

<template>
  <ActivityShell theme="day">
    <div class="chuanshu">
      <header class="hero" :style="{ '--hero-art': heroArt }">
        <div class="hero__top">
          <button type="button" class="hero__back" aria-label="返回活动列表" @click="emit('back')">
            <span />
          </button>
          <div class="hero__title">
            <h1>{{ pass?.title || '川蜀纪行' }}</h1>
            <p>纪行积分战令 · 共 {{ summary.total || 40 }} 档</p>
          </div>
          <div class="hero__actions">
            <span v-if="remainingText" class="hero__clock">{{ remainingText }}</span>
            <button type="button" class="hero__refresh" :disabled="passLoading" @click="refresh">
              {{ passLoading ? '刷新中…' : '刷新' }}
            </button>
          </div>
        </div>

        <div class="hero__badges">
          <span class="hero__badge hero__badge--accent">
            可领取 <b>{{ summary.ready }}</b>
          </span>
          <span class="hero__badge">
            已领取 <b>{{ summary.claimed }}</b>
          </span>
          <span class="hero__badge hero__badge--ghost">
            <template v-if="summary.nextTier">
              距 {{ summary.nextTier.id }} 档还差 {{ summary.nextGap }} 积分
            </template>
            <template v-else-if="summary.total">
              全部档位已达成
            </template>
            <template v-else>
              正在读取档位…
            </template>
          </span>
        </div>
      </header>

      <div v-if="!currentAccountId" class="chuanshu__state">
        <strong>请先选择账号</strong>
        <span>战令进度按当前账号读取</span>
      </div>
      <div v-else-if="passLoading && !pass" class="chuanshu__state">
        <span class="chuanshu__spinner" />
        <strong>正在读取川蜀纪行…</strong>
      </div>
      <div v-else-if="error && !pass" class="chuanshu__state chuanshu__state--error">
        <strong>{{ error }}</strong>
        <button type="button" @click="refresh">
          重试
        </button>
      </div>

      <main v-else class="chuanshu__body">
        <!-- 季情概览：旅行侧的真实进度，与战令档位互补 -->
        <section v-if="seasonTiles.length" class="season">
          <div class="season__head">
            <h2>本季纪行</h2>
            <span>宠物旅行产出纪行积分</span>
          </div>
          <div class="season__grid">
            <article v-for="tile in seasonTiles" :key="tile.key" class="season__tile">
              <span class="season__label">{{ tile.label }}</span>
              <div class="season__value">
                <b>{{ tile.value }}</b><small>{{ tile.total }}</small>
              </div>
              <div class="season__meter">
                <i :style="{ width: `${Math.min(100, tile.pct)}%` }" />
              </div>
            </article>
          </div>
        </section>

        <ChuanshuPassTab
          :pass="pass"
          :pending="pendingMap.claimPass"
          @claim="claimPass"
        />

        <p class="chuanshu__note">
          纪行积分由宠物旅行与游历结算累积；出发与领取在「宠物 → 宠物旅行」里操作。
        </p>
      </main>
    </div>
  </ActivityShell>
</template>

<style scoped>
.chuanshu {
  --cs-accent: #c96a35;
  --cs-accent-soft: #fbeee2;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: color-mix(in srgb, var(--ui-bg-soft) 62%, var(--ui-surface-solid));
}

/* ---------- 页头 ---------- */
.hero {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px 12px;
  overflow: hidden;
  background:
    linear-gradient(
      100deg,
      color-mix(in srgb, var(--ui-surface-solid) 96%, transparent) 0%,
      color-mix(in srgb, var(--ui-surface-solid) 84%, transparent) 46%,
      color-mix(in srgb, var(--ui-surface-solid) 40%, transparent) 100%
    ),
    var(--hero-art) right 38% / cover no-repeat,
    var(--ui-surface-solid);
  border-bottom: 1px solid var(--ui-border);
}
.dark .hero {
  background:
    linear-gradient(100deg, rgb(26 31 37 / 96%) 0%, rgb(26 31 37 / 86%) 46%, rgb(26 31 37 / 46%) 100%),
    var(--hero-art) right 38% / cover no-repeat,
    var(--ui-surface-solid);
}
.hero__top {
  display: flex;
  align-items: center;
  gap: 12px;
}
.hero__back {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: color-mix(in srgb, var(--ui-surface-solid) 88%, transparent);
  cursor: pointer;
}
.hero__back span {
  width: 8px;
  height: 8px;
  margin-left: 3px;
  border-left: 1.6px solid var(--ui-ink);
  border-bottom: 1.6px solid var(--ui-ink);
  transform: rotate(45deg);
}
.hero__back:hover {
  border-color: var(--ui-border-strong);
}
.hero__title {
  flex: 1;
  min-width: 0;
}
.hero__title h1 {
  margin: 0;
  overflow: hidden;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--ui-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hero__title p {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.hero__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}
.hero__clock {
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--cs-accent) 26%, var(--ui-border));
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--cs-accent);
  background: color-mix(in srgb, var(--cs-accent-soft) 82%, transparent);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.hero__refresh {
  padding: 5px 13px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: color-mix(in srgb, var(--ui-surface-solid) 88%, transparent);
  cursor: pointer;
  white-space: nowrap;
}
.hero__refresh:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.hero__refresh:disabled {
  cursor: progress;
  opacity: 0.7;
}
.hero__badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.hero__badge {
  padding: 3px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: color-mix(in srgb, var(--ui-surface-solid) 86%, transparent);
}
.hero__badge b {
  margin-left: 2px;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.hero__badge--accent {
  color: var(--cs-accent);
  border-color: color-mix(in srgb, var(--cs-accent) 32%, var(--ui-border));
  background: color-mix(in srgb, var(--cs-accent-soft) 86%, transparent);
}
.hero__badge--accent b {
  color: var(--cs-accent);
}
.hero__badge--ghost {
  color: var(--ui-subtle);
  background: transparent;
  border-style: dashed;
  font-variant-numeric: tabular-nums;
}

/* ---------- 内容区 ---------- */
.chuanshu__body {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px 18px 20px;
}
.chuanshu__body > * {
  flex: none;
}
.chuanshu__note {
  margin: 0;
  padding: 2px 2px 4px;
  font-size: 11.5px;
  color: var(--ui-subtle);
}

/* ---------- 季情概览 ---------- */
.season {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.season__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.season__head h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-ink);
}
.season__head span {
  font-size: 11px;
  color: var(--ui-subtle);
}
.season__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(136px, 1fr));
  gap: 8px;
}
.season__tile {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.season__label {
  font-size: 11px;
  color: var(--ui-subtle);
}
.season__value {
  display: flex;
  align-items: baseline;
  gap: 3px;
}
.season__value b {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.season__value small {
  font-size: 10.5px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}
.season__meter {
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-ink) 8%, transparent);
}
.season__meter i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: color-mix(in srgb, var(--cs-accent) 68%, transparent);
  transition: width 0.3s ease;
}

/* ---------- 状态占位 ---------- */
.chuanshu__state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ui-muted);
}
.chuanshu__state strong {
  font-weight: 600;
  color: var(--ui-ink);
}
.chuanshu__state--error strong {
  color: var(--ui-danger);
}
.chuanshu__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.chuanshu__spinner {
  width: 18px;
  height: 18px;
  border: 2px solid color-mix(in srgb, var(--ui-ink) 14%, transparent);
  border-top-color: var(--cs-accent);
  border-radius: 50%;
  animation: chuanshu-spin 0.8s linear infinite;
}
@keyframes chuanshu-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .hero {
    padding: 12px 12px 10px;
  }
  .chuanshu__body {
    padding: 12px 12px 18px;
  }
  .hero__title h1 {
    font-size: 17px;
  }
  .season__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>

<script setup lang="ts">
import type { TravelItemDto, TravelPassDto, TravelPassTierDto } from '@/stores/travel'
import { computed, ref } from 'vue'
import { travelAsset, travelItemIcon } from './assets'
import { passLootKey, passRatio, passStateLabel, passTarget, summarizePass } from './pass-summary'

const props = defineProps<{
  pass: TravelPassDto | null
  pending?: boolean
}>()
const emit = defineEmits<{ claim: [] }>()

/**
 * 战令协议里一档只有一个 `repeated corepb.Item reward`（GrowthFundTierView.reward = 3），
 * 没有「免费 / 进阶」两条奖励轨。旧实现把同一个数组渲染两遍，界面上两份奖励完全重复，
 * 这里改成单轨：一档一条奖励行，`unlocked` 只作为解锁状态提示，不复制奖励。
 */
const tiers = computed<TravelPassTierDto[]>(() => props.pass?.tiers ?? [])
const summary = computed(() => summarizePass(props.pass))
const claimable = computed(() => new Set(props.pass?.claimable ?? []))

const numberFormatter = new Intl.NumberFormat('zh-CN')
function number(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? numberFormatter.format(parsed) : String(value ?? '0')
}

const unlockText = computed(() => {
  if (summary.value.unlocked)
    return '进阶已解锁'
  if (!summary.value.costs.length)
    return '进阶未解锁'
  return `进阶解锁需 ${summary.value.costs.map(item => `${item.name || '道具'} ×${number(item.count)}`).join(' · ')}`
})

/** 素材底图：与宠物旅行页同一张官方场景图，靠遮罩淡成水印，不抢文字。 */
const boardArt = `url("${travelAsset('img_petTravelRecord_topBg')}")`

/** 奖励图标：服务端给的是种子贴图路径，这批道具不在那个目录，加载失败回落文字牌。 */
const failedLoot = ref(new Set<string>())
function markLootFailed(key: string) {
  failedLoot.value = new Set(failedLoot.value).add(key)
}
function lootIcon(item: TravelItemDto) {
  return travelItemIcon(item.id, item.image)
}

type Filter = 'all' | 'ready' | 'claimed'
const filter = ref<Filter>('all')

const visibleTiers = computed<TravelPassTierDto[]>(() => {
  if (filter.value === 'ready')
    return tiers.value.filter(tier => tier.state === 2)
  if (filter.value === 'claimed')
    return tiers.value.filter(tier => tier.state === 3)
  return tiers.value
})

const filterRows = computed(() => [
  { key: 'all' as Filter, label: '全部', count: summary.value.total },
  { key: 'ready' as Filter, label: '可领取', count: summary.value.ready },
  { key: 'claimed' as Filter, label: '已领取', count: summary.value.claimed },
])
</script>

<template>
  <div class="pass">
    <!-- 概览：积分 / 已达成档位 / 下一档缺口 / 一键领取 -->
    <section class="board" :style="{ '--board-art': boardArt }">
      <div class="board__main">
        <div class="board__score">
          <b>{{ number(summary.progress) }}</b>
          <span>纪行积分</span>
        </div>
        <div class="board__meter" :title="`已达成 ${summary.reached} / ${summary.total} 档`">
          <i :style="{ width: `${summary.reachedPct}%` }" />
        </div>
        <p class="board__hint">
          <template v-if="summary.nextTier">
            已达成 <b>{{ summary.reached }}</b> / {{ summary.total }} 档 · 距 {{ summary.nextTier.id }} 档还差
            <b>{{ number(summary.nextGap) }}</b> 积分
          </template>
          <template v-else-if="summary.total">
            全部 {{ summary.total }} 档已达成
          </template>
          <template v-else>
            暂未读到档位数据
          </template>
        </p>
      </div>

      <div class="board__side">
        <span class="board__unlock" :class="{ 'board__unlock--on': summary.unlocked }">{{ unlockText }}</span>
        <button
          type="button"
          class="board__claim"
          :disabled="pending || !claimable.size"
          @click="emit('claim')"
        >
          {{ pending ? '领取中…' : claimable.size ? `一键领取 ${claimable.size} 档` : '暂无可领取' }}
        </button>
      </div>
    </section>

    <!-- 统计与筛选 -->
    <div class="bar">
      <div class="bar__stats">
        <span class="bar__chip bar__chip--ready">
          可领取 <b>{{ summary.ready }}</b>
        </span>
        <span class="bar__chip">
          已领取 <b>{{ summary.claimed }}</b>
        </span>
        <span class="bar__chip bar__chip--ghost">
          未达成 <b>{{ Math.max(0, summary.total - summary.reached) }}</b>
        </span>
      </div>
      <div class="bar__filters" role="tablist">
        <button
          v-for="row in filterRows"
          :key="row.key"
          type="button"
          role="tab"
          class="bar__filter"
          :class="{ 'bar__filter--on': filter === row.key }"
          :aria-selected="filter === row.key"
          @click="filter = row.key"
        >
          {{ row.label }}<em>{{ row.count }}</em>
        </button>
      </div>
    </div>

    <!-- 档位：单轨奖励，一档一条 -->
    <div class="grid">
      <article
        v-for="tier in visibleTiers"
        :key="tier.id"
        class="tier"
        :class="{
          'tier--claimed': tier.state === 3,
          'tier--ready': tier.state === 2,
        }"
      >
        <header class="tier__head">
          <span class="tier__no">{{ tier.id }}</span>
          <div class="tier__meta">
            <b>{{ passTarget(tier) ? `${number(passTarget(tier))} 积分` : '无门槛' }}</b>
            <small>{{ passStateLabel(tier) }}</small>
          </div>
          <span class="tier__dot" aria-hidden="true" />
        </header>

        <ul v-if="tier.rewards.length" class="tier__loot">
          <li
            v-for="(item, index) in tier.rewards"
            :key="passLootKey(tier, item, index)"
            :title="`${item.name || item.id} ×${number(item.count)}`"
          >
            <span class="tier__icon">
              <img
                v-if="lootIcon(item) && !failedLoot.has(passLootKey(tier, item, index))"
                :src="lootIcon(item)"
                alt=""
                loading="lazy"
                @error="markLootFailed(passLootKey(tier, item, index))"
              >
              <i v-else>{{ (item.name || item.id || '奖').slice(0, 1) }}</i>
            </span>
            <span class="tier__name">{{ item.name || item.id }}</span>
            <small class="tier__count">×{{ number(item.count) }}</small>
          </li>
        </ul>
        <p v-else class="tier__empty">
          本档无奖励
        </p>

        <div v-if="tier.state !== 3" class="tier__meter" :title="`${passRatio(tier)}%`">
          <i :style="{ width: `${passRatio(tier)}%` }" />
        </div>
      </article>

      <p v-if="!visibleTiers.length" class="grid__empty">
        <template v-if="!summary.total">
          正在读取战令档位…
        </template>
        <template v-else-if="filter === 'ready'">
          当前没有可领取的档位，继续旅行攒积分吧
        </template>
        <template v-else>
          还没有已领取的档位
        </template>
      </p>
    </div>
  </div>
</template>

<style scoped>
.pass {
  --cs-accent: #c96a35;
  --cs-accent-soft: #fbeee2;
  --cs-jade: #5f9a86;
  --cs-jade-soft: #e8f2ee;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ---------- 概览卡 ---------- */
.board {
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 18px;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background:
    linear-gradient(
      96deg,
      color-mix(in srgb, var(--ui-surface-solid) 94%, transparent) 0%,
      color-mix(in srgb, var(--ui-surface-solid) 78%, transparent) 58%,
      color-mix(in srgb, var(--ui-surface-solid) 46%, transparent) 100%
    ),
    var(--board-art) right center / cover no-repeat,
    var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.dark .board {
  background:
    linear-gradient(96deg, rgb(26 31 37 / 94%) 0%, rgb(26 31 37 / 80%) 58%, rgb(26 31 37 / 52%) 100%),
    var(--board-art) right center / cover no-repeat,
    var(--ui-surface-solid);
}
.board__main {
  flex: 1;
  min-width: 0;
}
.board__score {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.board__score b {
  font-size: 30px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--cs-accent);
  font-variant-numeric: tabular-nums;
}
.board__score span {
  font-size: 12px;
  color: var(--ui-muted);
}
.board__meter {
  height: 7px;
  margin: 9px 0 7px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-ink) 10%, transparent);
}
.board__meter i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, color-mix(in srgb, var(--cs-accent) 55%, transparent), var(--cs-accent));
  transition: width 0.3s ease;
}
.board__hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.board__hint b {
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.board__side {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.board__unlock {
  font-size: 11px;
  color: var(--ui-subtle);
  text-align: right;
}
.board__unlock--on {
  color: var(--cs-jade);
}
.board__claim {
  padding: 8px 18px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  color: #fff;
  background: var(--cs-accent);
  cursor: pointer;
  white-space: nowrap;
  transition:
    filter 0.16s ease,
    transform 0.16s ease;
}
.board__claim:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.board__claim:disabled {
  color: var(--ui-subtle);
  background: color-mix(in srgb, var(--ui-ink) 7%, transparent);
  border-color: var(--ui-border);
  cursor: not-allowed;
}

/* ---------- 统计 + 筛选 ---------- */
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.bar__stats {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.bar__chip {
  padding: 3px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
}
.bar__chip b {
  margin-left: 3px;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.bar__chip--ready {
  color: var(--cs-accent);
  border-color: color-mix(in srgb, var(--cs-accent) 34%, var(--ui-border));
  background: var(--cs-accent-soft);
}
.bar__chip--ready b {
  color: var(--cs-accent);
}
.bar__chip--ghost {
  color: var(--ui-subtle);
  background: transparent;
}
.bar__filters {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-ink) 5%, transparent);
}
.bar__filter {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 12px;
  border: 0;
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  transition:
    color 0.16s ease,
    background 0.16s ease;
}
.bar__filter em {
  font-style: normal;
  font-size: 10.5px;
  color: var(--ui-subtle);
  font-variant-numeric: tabular-nums;
}
.bar__filter:hover {
  color: var(--ui-ink);
}
.bar__filter--on {
  color: var(--ui-ink);
  font-weight: 600;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}
.bar__filter--on em {
  color: var(--cs-accent);
}

/* ---------- 档位网格 ---------- */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(206px, 1fr));
  gap: 10px;
}
.grid__empty {
  grid-column: 1 / -1;
  margin: 0;
  padding: 28px 12px;
  border: 1px dashed var(--ui-border);
  border-radius: 12px;
  font-size: 12px;
  color: var(--ui-subtle);
  text-align: center;
}
.tier {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
  transition:
    transform 0.16s ease,
    box-shadow 0.16s ease,
    border-color 0.16s ease;
}
.tier:hover {
  transform: translateY(-2px);
  box-shadow: var(--ui-shadow-md);
}
.tier--ready {
  border-color: color-mix(in srgb, var(--cs-accent) 46%, var(--ui-border));
  background: linear-gradient(
    180deg,
    var(--cs-accent-soft),
    color-mix(in srgb, var(--ui-surface-solid) 92%, transparent)
  );
}
.dark .tier--ready {
  background: linear-gradient(180deg, rgb(201 106 53 / 14%), rgb(26 31 37 / 0%));
}
.tier--claimed {
  background: color-mix(in srgb, var(--ui-surface-soft) 62%, var(--ui-surface-solid));
  box-shadow: none;
}
.tier--claimed .tier__no {
  color: var(--ui-subtle);
  background: color-mix(in srgb, var(--ui-ink) 7%, transparent);
}
.tier__head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tier__no {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 8px;
  font-size: 11.5px;
  font-weight: 700;
  color: #fff;
  background: var(--cs-jade);
  font-variant-numeric: tabular-nums;
}
.tier--ready .tier__no {
  background: var(--cs-accent);
}
.tier__meta {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}
.tier__meta b {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tier__meta small {
  font-size: 10.5px;
  color: var(--ui-subtle);
}
.tier--ready .tier__meta small {
  color: var(--cs-accent);
  font-weight: 600;
}
.tier__dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: color-mix(in srgb, var(--ui-ink) 14%, transparent);
}
.tier--ready .tier__dot {
  background: var(--cs-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--cs-accent) 18%, transparent);
}
.tier--claimed .tier__dot {
  background: var(--cs-jade);
}

.tier__loot {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tier__loot li {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--ui-ink) 4%, transparent);
}
.tier__icon {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: none;
  overflow: hidden;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-surface-solid) 88%, transparent);
}
.tier__icon img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.tier__icon i {
  font-style: normal;
  font-size: 10px;
  font-weight: 700;
  color: var(--ui-muted);
}
.tier__name {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tier__count {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}
.tier--claimed .tier__name,
.tier--claimed .tier__count {
  color: var(--ui-subtle);
}
.tier__empty {
  margin: 0;
  padding: 4px 6px;
  font-size: 11px;
  color: var(--ui-subtle);
}
.tier__meter {
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-ink) 8%, transparent);
}
.tier__meter i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: color-mix(in srgb, var(--cs-jade) 72%, transparent);
  transition: width 0.3s ease;
}
.tier--ready .tier__meter i {
  background: var(--cs-accent);
}

@media (max-width: 860px) {
  .board {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }
  .board__side {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
  .board__unlock {
    text-align: left;
  }
}
@media (max-width: 720px) {
  .grid {
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  }
  .bar {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .board__score b {
    font-size: 26px;
  }
}
</style>

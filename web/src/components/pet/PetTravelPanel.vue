<script setup lang="ts">
import type { ActivityTabKey } from '@/stores/activity-center'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { ChuanshuMapTab, ChuanshuMemoryTab, ChuanshuTripTab } from '@/components/activity/gameplays/chuanshu'
import { useAccountStore } from '@/stores/account'
import { useTravelStore } from '@/stores/travel'

/**
 * 「宠物小屋 → 宠物旅行」面板：宠物旅行是长期玩法，故从活动页独立出来常驻，入口统一收在宠物页。
 * 自动化总开关与细项统一放在「农场设置 → 日常」，这里只显示旅行数据和操作。
 */

type TravelTab = Extract<ActivityTabKey, 'trip' | 'map' | 'memory'> | 'coop' | 'diary'

const accountStore = useAccountStore()
const travelStore = useTravelStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activity, loading, error, pending } = storeToRefs(travelStore)

/** 接受邀请后待出发的同游伙伴：服务端没有独立的「接受」接口，出发时把 uid + 邀请码一起带上即可。 */
const companion = ref<{ uid: string, inviteCode: string, nickname: string } | null>(null)

const TABS: Array<{ key: TravelTab, label: string }> = [
  { key: 'trip', label: '宠物旅行' },
  { key: 'coop', label: '同游' },
  { key: 'map', label: '游历地图' },
  { key: 'memory', label: '旅行纪念' },
  { key: 'diary', label: '游历日记' },
]

const activeTab = ref<TravelTab>('trip')

function accountId() {
  return String(currentAccountId.value || '')
}

/** 旅行中「自己」的那张头像：账号资料里的头像与昵称 */
const selfAvatar = computed(() => String(accountStore.currentAccount?.avatar || ''))
const selfName = computed(() => String(accountStore.currentAccount?.nick || accountStore.currentAccount?.name || '我'))

const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})

/**
 * 有数据就直接渲染：刷新时只有 loading 变 true、activity 还在，
 * 若把 loading 当成「整块隐藏」的条件，手动刷新会让整个页面闪一下再回来。
 */
const showBody = computed(() => !!currentAccountId.value && (!!activity.value || (!loading.value && !error.value)))
const showLoading = computed(() => !!currentAccountId.value && loading.value && !activity.value)
const showError = computed(() => !!currentAccountId.value && !!error.value && !activity.value)

async function refresh() {
  const id = accountId()
  if (!id)
    return
  await travelStore.load(id, true)
}

refresh()

watch(currentAccountId, (nextId) => {
  companion.value = null
  activeTab.value = 'trip'
  // 切换账号时同步清空上一账号的页面快照，再为新账号发起全量初始化。
  void travelStore.load(String(nextId || ''), true)
}, { flush: 'sync' })

function place(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  travelStore.place(accountId(), input).then(() => {
    companion.value = null
  }).catch(() => {})
}
/**
 * 出发前要收回看家的狗再出发。
 * 守护与旅行只对**同一只狗**互斥（抓包「看护和收回.har」：另一只狗在旅行时
 * 仍可对空闲狗 DeployDog），所以只有当选中的出游狗就是看家那只时才需要
 * WithdrawDog → PlaceItem；否则直接出发，别把用户正在看家的狗收掉。
 */
async function recallAndPlace(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, inviteCode?: string }) {
  const guardId = String(activity.value?.guardDogId || '')
  if (guardId && guardId === String(input.dogId)) {
    // mutate 失败返回 null（并已弹失败 toast），收回没成功就别继续出发
    const withdrawn = await travelStore.withdrawGuardDog(accountId())
    if (!withdrawn)
      return
  }
  place(input)
}
/** 行囊食物购买：缺货卡片点开弹层，确认后按 goods_id + 份数发 BuyGoods。 */
function buyFood(input: { goodsId: string, count: number }) {
  travelStore.buyFood(accountId(), input)
}
/** 领取宠物寄回的信件奖励（ClaimLetter），成功后 store 会刷新。 */
function claimLetter() {
  travelStore.claimLetter(accountId())
}
/** 归家后的游历结算（ClaimSettle）：点领取把本次旅行奖励与游历经验入账。 */
function claimSettle() {
  travelStore.claimSettle(accountId())
}
/** 启用看护：另一只狗在旅行中也能启用空闲的这只（守护与旅行只对同一只狗互斥）。 */
function deployDog(dogId: string) {
  if (!dogId)
    return
  travelStore.deployGuardDog(accountId(), dogId)
}
/** 收回守护中的宠物犬，收回后同一只狗才能出门旅行。 */
function withdrawDog() {
  travelStore.withdrawGuardDog(accountId())
}
/** 明信片：用卡牌碎片解锁 / 查好友持卡（CardBookService） */
function unlockCard(cardId: string) {
  if (!cardId)
    return
  travelStore.unlockCard(accountId(), cardId)
}
function loadCardHolders(cardId: string) {
  if (!cardId)
    return
  travelStore.loadCardHolders(accountId(), cardId)
}
/** 明信片社交：求卡 / 赠送 / 收取赠卡 / 同意求卡 / 谢绝求卡 / 标为已读 */
function requestCard(uid: string, cardId: string) {
  if (!uid || !cardId)
    return
  travelStore.requestCard(accountId(), uid, cardId)
}
function giftCard(uid: string, cardId: string) {
  if (!uid || !cardId)
    return
  travelStore.giftCard(accountId(), uid, cardId)
}
function claimCardGift(message: string) {
  if (!message)
    return
  travelStore.claimCardGift(accountId(), message)
}
function agreeCardRequest(message: string) {
  if (!message)
    return
  travelStore.agreeCardRequest(accountId(), message)
}
function declineCardRequest(message: string) {
  if (!message)
    return
  travelStore.declineCardRequest(accountId(), message)
}
function markCardsRead(ids: string[]) {
  if (!ids?.length)
    return
  travelStore.markCardsRead(accountId(), ids)
}
function joinPartner(partner: { uid: string, inviteCode: string, nickname: string }) {
  companion.value = partner
  activeTab.value = 'trip'
}
function unjoinPartner() {
  companion.value = null
}
function invite(uid: string) {
  travelStore.sendInvite(accountId(), uid)
}
/** 回应同游邀请：上游精简后只剩「接受」，谢绝由邀请列表刷新自然过期。 */
function accept(uid: string) {
  travelStore.replyInvite(accountId(), uid)
}
function claimInitial() {
  travelStore.claimInitial(accountId())
}
</script>

<template>
  <div class="pet-travel">
    <div class="pet-travel__bar">
      <nav class="pet-travel__tabs" role="tablist" aria-label="宠物旅行">
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          role="tab"
          class="pet-travel__tab"
          :class="{ 'pet-travel__tab--on': activeTab === tab.key }"
          :aria-selected="activeTab === tab.key"
          @click="activeTab = tab.key"
        >
          {{ tab.label }}
        </button>
      </nav>
      <button
        type="button"
        class="pet-travel__refresh"
        :disabled="!currentAccountId || loading"
        title="重新读取旅行状态"
        aria-label="重新读取旅行状态"
        @click="refresh"
      >
        <span class="i-carbon-renew" :class="{ 'pet-travel__refresh--spin': loading }" aria-hidden="true" />
      </button>
    </div>

    <div v-if="!currentAccountId" class="pet-travel__state">
      <span class="pet-travel__mark" aria-hidden="true">·</span>
      <b>请先选择账号</b>
      <p>切到已登录的农场账号后，这里才会显示旅行数据。</p>
    </div>
    <div v-else-if="showLoading" class="pet-travel__state">
      <span class="pet-travel__mark pet-travel__mark--pulse" aria-hidden="true">·</span>
      <b>正在读取旅行状态…</b>
    </div>
    <div v-else-if="showError" class="pet-travel__state pet-travel__state--error">
      <span class="pet-travel__mark pet-travel__mark--error" aria-hidden="true">!</span>
      <b>旅行数据读取失败</b>
      <p>{{ error }}</p>
      <button type="button" @click="refresh">
        重试
      </button>
    </div>

    <div v-if="showBody" class="pet-travel__body">
      <ChuanshuTripTab
        v-if="activeTab === 'trip' || activeTab === 'coop'"
        :section="activeTab === 'coop' ? 'coop' : 'main'"
        :activity="activity"
        :pending="pendingMap"
        :companion="companion"
        :self-avatar="selfAvatar"
        :self-name="selfName"
        :letter-log="travelStore.letterLog"
        @place="place"
        @recall-place="recallAndPlace"
        @invite="invite"
        @accept="accept"
        @join="joinPartner"
        @unjoin="unjoinPartner"
        @initial="claimInitial"
        @withdraw-dog="withdrawDog"
        @deploy-dog="deployDog"
        @claim-letter="claimLetter"
        @claim-settle="claimSettle"
        @buy-food="buyFood"
      />
      <ChuanshuMapTab v-else-if="activeTab === 'map'" :activity="activity" />
      <ChuanshuMemoryTab
        v-else-if="activeTab === 'memory' || activeTab === 'diary'"
        :section="activeTab === 'diary' ? 'diary' : 'memory'"
        :activity="activity"
        :card-holders="travelStore.cardHolders"
        :pending="pendingMap"
        @unlock-card="unlockCard"
        @load-holders="loadCardHolders"
        @request-card="requestCard"
        @gift-card="giftCard"
        @claim-gift="claimCardGift"
        @agree-request="agreeCardRequest"
        @decline-request="declineCardRequest"
        @mark-read="markCardsRead"
      />
    </div>
  </div>
</template>

<style scoped>
.pet-travel {
  /* 川蜀暖橙主色提到面板根：子面板（旅行 / 地图 / 纪念）靠 DOM 继承拿到同一套主色，
     不必各自重复定义；深色下提亮一档，保证在深底上仍可读。 */
  --chuanshu-accent: #c8693a;
  --chuanshu-accent-soft: #fdf1e7;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 3px;
  scrollbar-gutter: stable;
  color: var(--ui-ink);
}
.dark .pet-travel {
  --chuanshu-accent: #f0a476;
  --chuanshu-accent-soft: rgb(240 164 118 / 14%);
}
.pet-travel__bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
/* 分段胶囊：页签不再用下划线，五个入口一眼能看全，窄屏仍可横向滑动 */
.pet-travel__tabs {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
  max-width: 100%;
  padding: 3px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
  overflow-x: auto;
  scrollbar-width: none;
}
.pet-travel__tabs::-webkit-scrollbar {
  display: none;
}
.pet-travel__tab {
  padding: 6px 15px;
  border: none;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: var(--fw-500);
  line-height: 18px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
  transition:
    color 0.15s ease,
    background 0.15s ease;
}
.pet-travel__tab:hover {
  color: var(--ui-ink);
}
.pet-travel__tab--on {
  color: var(--chuanshu-accent);
  font-weight: var(--fw-600);
  background: var(--ui-surface-solid);
  box-shadow: 0 1px 3px rgb(0 0 0 / 9%);
}
.pet-travel__refresh {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  margin-left: auto;
  border: 1px solid var(--ui-border);
  border-radius: 50%;
  font-size: 15px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  cursor: pointer;
  transition:
    color 0.15s ease,
    border-color 0.15s ease;
}
.pet-travel__refresh:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.pet-travel__refresh:disabled {
  color: var(--ui-subtle);
  cursor: not-allowed;
}
.pet-travel__refresh--spin {
  animation: pet-travel-spin 0.9s linear infinite;
}
@keyframes pet-travel-spin {
  to {
    transform: rotate(360deg);
  }
}
.pet-travel__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 48px 16px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-soft);
  text-align: center;
}
.pet-travel__state b {
  font-size: 13px;
  font-weight: var(--fw-600);
  color: var(--ui-ink);
}
.pet-travel__state p {
  max-width: 340px;
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--ui-muted);
}
.pet-travel__mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  margin-bottom: 2px;
  border-radius: 50%;
  font-size: 20px;
  line-height: 1;
  color: var(--ui-subtle);
  background: var(--ui-surface-solid);
  border: 1px solid var(--ui-border);
}
.pet-travel__mark--pulse {
  color: var(--chuanshu-accent);
  animation: pet-travel-pulse 1.2s ease-in-out infinite;
}
.pet-travel__mark--error {
  font-size: 15px;
  font-weight: var(--fw-700);
  color: var(--ui-danger);
  border-color: color-mix(in srgb, var(--ui-danger) 34%, var(--ui-border));
  background: var(--ui-danger-soft);
}
@keyframes pet-travel-pulse {
  50% {
    opacity: 0.35;
  }
}
.pet-travel__state--error b {
  color: var(--ui-danger);
}
.pet-travel__state button {
  margin-top: 6px;
  padding: 5px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.pet-travel__state button:hover {
  border-color: var(--ui-border-strong);
}
.pet-travel__body {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}
@media (prefers-reduced-motion: reduce) {
  .pet-travel__refresh--spin,
  .pet-travel__mark--pulse {
    animation: none;
  }
}
</style>

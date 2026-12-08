import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'
import { useAccountStore } from './account'

export interface PlantBlacklistItem {
  seedId: number
  name: string
}

export const usePlantBlacklistStore = defineStore('plant-blacklist', () => {
  const blacklist = ref<number[]>([])
  const loading = ref(false)
  // 最近一次发起请求的账号。切账号后旧请求的响应必须丢弃：
  // 否则 A 号的慢响应回来会把 B 号的名单覆盖成 A 号的。
  let activeAccountId = ''

  /**
   * 把服务端返回的名单写进本地状态。
   * 只在「响应回来时账号仍是发起请求的那个」时才写，避免切号竞态。
   */
  function applyIfCurrent(accountId: string, data: unknown) {
    if (activeAccountId !== accountId)
      return
    blacklist.value = Array.isArray(data) ? data as number[] : []
  }

  async function fetchBlacklist() {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      return
    activeAccountId = accountId
    loading.value = true
    try {
      const res = await api.get('/api/plant-blacklist', {
        headers: { 'x-account-id': accountId },
      })
      if (res.data.ok)
        applyIfCurrent(accountId, res.data.data)
    }
    catch { /* ignore */ }
    finally {
      // 只有仍是当前账号才收 loading，否则会把新账号的加载态提前关掉。
      if (activeAccountId === accountId)
        loading.value = false
    }
  }

  async function addToBlacklist(seedId: number) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      return
    activeAccountId = accountId
    const res = await api.post('/api/plant-blacklist', { seedId }, {
      headers: { 'x-account-id': accountId },
    })
    if (res.data.ok)
      applyIfCurrent(accountId, res.data.data)
  }

  async function removeFromBlacklist(seedId: number) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      return
    activeAccountId = accountId
    const res = await api.delete(`/api/plant-blacklist/${seedId}`, {
      headers: { 'x-account-id': accountId },
    })
    if (res.data.ok)
      applyIfCurrent(accountId, res.data.data)
  }

  async function toggleBlacklist(seedId: number) {
    if (blacklist.value.includes(seedId)) {
      await removeFromBlacklist(seedId)
    }
    else {
      await addToBlacklist(seedId)
    }
  }

  function isBlacklisted(seedId: number) {
    return blacklist.value.includes(seedId)
  }

  async function addAllToBlacklist(seedIds: number[]) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      return
    activeAccountId = accountId
    const res = await api.post('/api/plant-blacklist/batch', { seedIds }, {
      headers: { 'x-account-id': accountId },
    })
    if (res.data.ok)
      applyIfCurrent(accountId, res.data.data)
  }

  async function clearBlacklist() {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      return
    activeAccountId = accountId
    const res = await api.delete('/api/plant-blacklist', {
      headers: { 'x-account-id': accountId },
    })
    // 后端清空接口固定回 data: []，但仍按同一套 applyIfCurrent 走，
    // 保证「切号后才回来的清空响应」不会把新账号的名单抹掉。
    if (res.data.ok)
      applyIfCurrent(accountId, res.data.data)
  }

  return {
    blacklist,
    loading,
    fetchBlacklist,
    addToBlacklist,
    removeFromBlacklist,
    toggleBlacklist,
    isBlacklisted,
    addAllToBlacklist,
    clearBlacklist,
  }
})

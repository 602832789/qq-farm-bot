import assert from 'node:assert/strict'
import test from 'node:test'

// 活动开关可见性判定的行为测试。
// 这个文件是纯逻辑测试（不读源码文本），跑的是真实函数，覆盖三种判定来源的优先级。

const { isActivityGameplayEnded, activityGameplayName } = await import('../src/utils/activity-visibility.ts')

const NOW = Date.UTC(2026, 11, 12, 0, 0, 0) // 2026-12-12
const DAY = 24 * 60 * 60 * 1000

function at(offsetDays) {
  return NOW + offsetDays * DAY
}

test('目录命中：endTime 已过 → 判定结束', () => {
  const source = {
    activities: [{ gameplayKey: 'muge', name: '牧歌初启', endTime: at(-1) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source), true)
})

test('目录命中：endTime 未到 → 判定未结束', () => {
  const source = {
    activities: [{ gameplayKey: 'muge', name: '牧歌初启', endTime: at(5) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source), false)
})

test('目录命中：多期同玩法只要还有一期没结束就算未结束', () => {
  const source = {
    activities: [
      { gameplayKey: 'muge', endTime: at(-10) / 1000 },
      { gameplayKey: 'muge', endTime: at(3) / 1000 },
    ],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source), false)
})

test('目录命中：多期全部结束才算结束', () => {
  const source = {
    activities: [
      { gameplayKey: 'muge', endTime: at(-10) / 1000 },
      { gameplayKey: 'muge', endTime: at(-2) / 1000 },
    ],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source), true)
})

test('目录命中但 endTime 缺失 → 退回兜底窗口，不误判结束', () => {
  const source = {
    activities: [{ gameplayKey: 'muge', endTime: null }],
    nowMs: NOW,
  }
  // 没有兜底 → 视为未结束
  assert.equal(isActivityGameplayEnded('muge', source), false)
  // 有兜底且已过 → 判定结束
  assert.equal(isActivityGameplayEnded('muge', source, { startMs: at(-30), endMs: at(-5) }), true)
})

test('目录里没有该玩法 → 退回兜底窗口', () => {
  const source = { activities: [], nowMs: NOW }
  assert.equal(isActivityGameplayEnded('happy', source, { startMs: at(-60), endMs: at(-30) }), true)
  assert.equal(isActivityGameplayEnded('happy', source, { startMs: at(-60), endMs: at(30) }), false)
})

test('目录与兜底都没有 → 视为未结束（宁可多显示，不误藏）', () => {
  assert.equal(isActivityGameplayEnded('unknown', { activities: [], nowMs: NOW }), false)
})

test('毫秒与秒级时间戳都能识别', () => {
  // 秒级
  assert.equal(isActivityGameplayEnded('x', { activities: [{ gameplayKey: 'x', endTime: at(-1) / 1000 }], nowMs: NOW }), true)
  // 毫秒级
  assert.equal(isActivityGameplayEnded('x', { activities: [{ gameplayKey: 'x', endTime: at(-1) }], nowMs: NOW }), true)
})

test('未开始的活动不隐藏（用户可以提前配置）', () => {
  const source = {
    activities: [{ gameplayKey: 'chuanshu', endTime: at(30) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('chuanshu', source), false)
})

test('activityGameplayName 取目录里的活动名', () => {
  const activities = [{ gameplayKey: 'muge', name: '牧歌初启' }]
  assert.equal(activityGameplayName('muge', activities), '牧歌初启')
  assert.equal(activityGameplayName('none', activities), '')
})

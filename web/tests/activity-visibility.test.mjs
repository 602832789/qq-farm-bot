import assert from 'node:assert/strict'
import test from 'node:test'

// 活动开关可见性判定的行为测试。
// 这个文件是纯逻辑测试（不读源码文本），跑的是真实函数，覆盖目录匹配与回退规则。

const { isActivityGameplayEnded, activityGameplayName } = await import('../src/utils/activity-visibility.ts')

const NOW = Date.UTC(2026, 11, 12, 0, 0, 0) // 2026-12-12
const DAY = 24 * 60 * 60 * 1000

function at(offsetDays) {
  return NOW + offsetDays * DAY
}

const mugeIdentity = {
  activityIds: ['2026111700', '2026111702', '2026111703', '2026111704', '2026111705'],
  names: ['牧歌初启'],
  unknownIsEnded: true,
}
const yishuIdentity = {
  activityIds: ['2026111707', '2026111708', '2026111709'],
  names: ['以薯换福'],
  unknownIsEnded: true,
}

test('目录玩法键命中：endTime 已过 → 判定结束', () => {
  const source = {
    activities: [{ gameplayKey: 'muge', name: '牧歌初启', endTime: at(-1) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, null, mugeIdentity), true)
})

test('目录玩法键命中：endTime 未到 → 判定未结束', () => {
  const source = {
    activities: [{ gameplayKey: 'muge', name: '牧歌初启', endTime: at(5) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, null, mugeIdentity), false)
})

test('多期同玩法：只要还有一期未结束就算未结束', () => {
  const source = {
    activities: [
      { gameplayKey: 'muge', endTime: at(-10) / 1000 },
      { gameplayKey: 'muge', endTime: at(3) / 1000 },
    ],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, null, mugeIdentity), false)
})

test('多期同玩法：全部结束才算结束', () => {
  const source = {
    activities: [
      { gameplayKey: 'muge', endTime: at(-10) / 1000 },
      { gameplayKey: 'muge', endTime: at(-2) / 1000 },
    ],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, null, mugeIdentity), true)
})

test('目录缺 gameplayKey：按牧歌活动 ID 匹配往期条目', () => {
  const source = {
    activities: [{ name: '牧歌初启', activityIds: ['2026111700', '2026111702'], endTime: at(-1) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, null, mugeIdentity), true)
})

test('目录缺 gameplayKey 与 ID 关联：按以薯换福名称匹配往期条目', () => {
  const source = {
    activities: [{ name: '以薯换福', activityIds: ['server-renamed-id'], endTime: at(-1) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('yishuhuanfu', source, null, yishuIdentity), true)
})

test('目录玩法键/ID/名称有任一匹配，就按目录 endTime 决定状态', () => {
  const source = {
    activities: [{ name: '以薯换福', activityIds: ['server-renamed-id'], endTime: at(5) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('yishuhuanfu', source, null, yishuIdentity), false)
})

test('已加载目录缺少限时活动：unknownIsEnded 时按往期/下架隐藏', () => {
  const source = {
    activities: [{ gameplayKey: 'stellar', name: '千星游记', endTime: at(30) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, null, mugeIdentity), true)
})

test('目录未提供 endTime：unknownIsEnded 时隐藏，不默认当有效活动', () => {
  const source = {
    activities: [{ gameplayKey: 'muge', name: '牧歌初启', endTime: null }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, null, mugeIdentity), true)
})

test('通用活动目录缺 endTime：退回硬编码兜底窗口', () => {
  const source = {
    activities: [{ gameplayKey: 'muge', endTime: null }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('muge', source, { startMs: at(-30), endMs: at(-5) }), true)
  assert.equal(isActivityGameplayEnded('muge', source, { startMs: at(-30), endMs: at(5) }), false)
})

test('通用活动目录缺失：退回硬编码兜底窗口', () => {
  const source = { activities: [], nowMs: NOW }
  assert.equal(isActivityGameplayEnded('happy', source, { startMs: at(-60), endMs: at(-30) }), true)
  assert.equal(isActivityGameplayEnded('happy', source, { startMs: at(-60), endMs: at(30) }), false)
})

test('严格目录策略下，即使有兜底也不把“未在目录中”的活动误判为有效', () => {
  const source = { activities: [], nowMs: NOW }
  assert.equal(isActivityGameplayEnded('yishuhuanfu', source, { startMs: at(-1), endMs: at(30) }, yishuIdentity), true)
})

test('无目录、无兜底、无严格策略时按未知状态返回未结束', () => {
  assert.equal(isActivityGameplayEnded('unknown', { activities: [], nowMs: NOW }), false)
})

test('秒级与毫秒级时间戳都能识别，endTime 到达当秒即算结束', () => {
  assert.equal(isActivityGameplayEnded('x', { activities: [{ gameplayKey: 'x', endTime: at(-1) / 1000 }], nowMs: NOW }), true)
  assert.equal(isActivityGameplayEnded('x', { activities: [{ gameplayKey: 'x', endTime: at(-1) }], nowMs: NOW }), true)
  assert.equal(isActivityGameplayEnded('x', { activities: [{ gameplayKey: 'x', endTime: NOW }], nowMs: NOW }), true)
})

test('未开始的活动不隐藏（用户可以提前配置）', () => {
  const source = {
    activities: [{ gameplayKey: 'chuanshu', endTime: at(30) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('chuanshu', source), false)
})

test('名称归一忽略空白和中点', () => {
  const source = {
    activities: [{ name: '以 薯・换福', endTime: at(-1) / 1000 }],
    nowMs: NOW,
  }
  assert.equal(isActivityGameplayEnded('yishuhuanfu', source, null, yishuIdentity), true)
})

test('activityGameplayName 取目录里的活动名', () => {
  const activities = [{ gameplayKey: 'muge', name: '牧歌初启' }]
  assert.equal(activityGameplayName('muge', activities), '牧歌初启')
  assert.equal(activityGameplayName('none', activities), '')
})

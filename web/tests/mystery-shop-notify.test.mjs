import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const settings = read('../src/components/settings/AutomationSettingsForm.vue')
const settingStore = read('../src/stores/setting.ts')

/** 截取神秘商人 SettingsSection 模板块，避免断言命中其它模块。 */
function merchantTemplate() {
  const start = settings.indexOf('id="auto-mystery"')
  assert.notEqual(start, -1, '神秘商人分区不存在')
  return settings.slice(start, settings.indexOf('</SettingsSection>', start))
}

test('功能模块提供「到货提醒」「购买通知」两个开关', () => {
  const block = merchantTemplate()
  assert.match(block, /消息与外部推送/)
  assert.match(block, /v-model="settings\.automation\.mystery_shop_arrival_notify" label="到货提醒"/)
  assert.match(block, /v-model="settings\.automation\.mystery_shop_purchase_notify"/, '购买通知开关存在')
  assert.match(block, /:disabled="!settings\.automation\.mystery_shop_auto_buy"/, '购买通知需先开自动购买')
  assert.match(block, /顶栏「消息」/, '说明局内消息的位置')
  assert.match(block, /无需配置任何推送渠道/, '局内消息不依赖外部渠道')
  assert.match(block, /设置 → 下线提醒/, '说明外部推送渠道的配置位置')
  assert.match(block, /到货提醒单独开启也会启动每 10 分钟巡查/, '说明到货提醒会启动巡查')
  assert.match(block, /购买提醒需配合自动购买，仅在买成功后推送/, '说明购买通知是附属开关')
})

test('模块摘要与总开关状态同步提醒配置', () => {
  // 旧模块卡片摘要已被「已允许货币」汇总与「购买提醒禁用」替代，这里锁总开关清空联动。
  assert.match(settings, /watch\(\(\) => settings\.value\.automation\.mystery_shop_auto_buy/)
  assert.match(settings, /mystery_shop_arrival_notify = false/, '关闭总开关时清掉到货提醒')
  assert.match(settings, /mystery_shop_purchase_notify = false/, '关闭总开关时清掉购买提醒')
  assert.match(
    settings.indexOf('mystery_shop_arrival_notify = false') > 0
    && settings.indexOf('watch(() => settings.value.automation.mystery_shop_auto_buy')
      ? settings.slice(
          settings.indexOf('watch(() => settings.value.automation.mystery_shop_auto_buy'),
          settings.indexOf('</script>'),
        )
      : settings,
    /mystery_shop_arrival_notify = false[\s\S]*?mystery_shop_purchase_notify = false/,
    '两个提醒在同一个 watch 里被清掉',
  )
})

test('开关在配置类型中有对应字段', () => {
  assert.match(settingStore, /mystery_shop_arrival_notify\?: boolean/)
  assert.match(settingStore, /mystery_shop_purchase_notify\?: boolean/)
})

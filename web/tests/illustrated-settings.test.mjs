import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import test from 'node:test'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')
const ts = require('typescript')

test('farm and ranch illustrated switches save independently for the selected account', async (t) => {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const accounts = {
    farm: { automation: { farm_illustrated: true, ranch_illustrated: false } },
    ranch: { automation: { farm_illustrated: false, ranch_illustrated: true } },
  }
  const posts = []
  let release
  const api = {
    get: async (_url, options) => ({ data: { ok: true, data: accounts[options.headers['x-account-id']] } }),
    post: async (url, body, options) => {
      posts.push({ url, body, accountId: options.headers['x-account-id'] })
      if (release === null)
        await new Promise(resolve => release = resolve)
      return { data: { ok: true, data: body } }
    },
  }
  // 本地 setting store 还依赖 `@/utils/*` 下的 TS 小工具（时/分解析、模板归一化、请求守卫），
  // 上游没有这些依赖。这里按需把别名下的 .ts 现编成 CommonJS；相对路径（含 .json 模板）
  // 交给该文件自己的 createRequire 解析，避免把测试文件所在目录当成基准。
  // compileModule 与 loadAliasModule 互相递归（别名模块里还会 import 别的别名），
  // 用函数声明而不是 const 箭头函数，靠提升避免「先引用后定义」。
  function compileModule(fileUrl) {
    const compiled = ts.transpileModule(readFileSync(fileUrl, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    })
    const compiledModule = { exports: {} }
    const localRequire = createRequire(fileUrl)

    new Function('require', 'module', 'exports', compiled.outputText)(
      id => id.startsWith('@/') ? loadAliasModule(id) : localRequire(id),
      compiledModule,
      compiledModule.exports,
    )
    return compiledModule.exports
  }
  function loadAliasModule(spec) {
    if (spec === '@/api')
      return { __esModule: true, default: api, getApiErrorMessage: value => value.error }
    return compileModule(new URL(`../src/${spec.slice(2)}.ts`, import.meta.url))
  }
  const module = { exports: compileModule(new URL('../src/stores/setting.ts', import.meta.url)) }
  const store = module.exports.useSettingStore(pinia)

  await store.fetchSettings('farm')
  assert.deepEqual({ ...store.settings.automation }, accounts.farm.automation)
  const automation = { farm_illustrated: false }
  await store.saveSettings('farm', { automation })
  assert.deepEqual(posts[0], { url: '/api/settings/save', body: { automation }, accountId: 'farm' })

  release = null
  const pending = store.saveSettings('farm', { automation: { farm_illustrated: true } })
  await store.fetchSettings('ranch')
  assert.deepEqual({ ...store.settings.automation }, accounts.ranch.automation)
  release()
  await pending
  assert.deepEqual({ ...store.settings.automation }, accounts.ranch.automation, 'late response from the prior account must not overwrite the selected switches')
})

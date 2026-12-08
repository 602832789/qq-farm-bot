import antfu from '@antfu/eslint-config'

export default antfu(
  {
    vue: true,
    typescript: {
      tsconfigPath: './tsconfig.app.json',
      // 只保留「未处理 Promise」这一族规则；其余类型感知规则在现有代码库上噪声过大。
      overridesTypeAware: {
        'ts/await-thenable': 'error',
        'ts/no-floating-promises': 'error',
        'ts/no-misused-promises': ['error', { checksConditionals: false, checksSpreads: false }],
        'ts/no-for-in-array': 'off',
        'ts/no-unnecessary-type-assertion': 'off',
        'ts/no-unsafe-argument': 'off',
        'ts/no-unsafe-assignment': 'off',
        'ts/no-unsafe-call': 'off',
        'ts/no-unsafe-member-access': 'off',
        'ts/no-unsafe-return': 'off',
        'ts/promise-function-async': 'off',
        'ts/restrict-plus-operands': 'off',
        'ts/restrict-template-expressions': 'off',
        'ts/return-await': 'off',
        'ts/strict-boolean-expressions': 'off',
        'ts/switch-exhaustiveness-check': 'off',
        'ts/unbound-method': 'off',
      },
    },
    unocss: true,
    formatters: true,
    rules: {
      'no-alert': 'off',
    },
  },
  {
    // 本仓库的单测统一用 node:test（`node --test tests/*.test.mjs`），不接 vitest；
    // 且常靠 new Function / vm 把 TS 源码跑起来做静态断言，这里没有代码注入面。
    files: ['tests/**'],
    rules: {
      'test/no-import-node-test': 'off',
      'no-new-func': 'off',
    },
  },
  {
    // 两个上游同步文件：排版风格与本地规范不同（catch 与花括号同行、TS 类型用 `;` 分隔、
    // HTML 单行内容、CSS 单行规则）。这些全是纯排版，改它们只会让下次 `git merge-file`
    // 在这两个文件上产生上百行无意义冲突，而同步是本仓库的常态操作。
    //
    // 取舍：只关掉「纯排版」类规则，语义类规则（no-unused-vars、ts/no-use-before-define、
    // no-dupe-keys 等）继续生效 —— 那些才是真会藏 bug 的。
    files: ['src/stores/activity-center.ts', 'src/components/CloseFriendPanel.vue'],
    rules: {
      'style/indent': 'off',
      'style/brace-style': 'off',
      'style/member-delimiter-style': 'off',
      'style/max-statements-per-line': 'off',
      'style/no-multi-spaces': 'off',
      'style/no-multiple-empty-lines': 'off',
      'style/comma-dangle': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/max-attributes-per-line': 'off',
      'format/prettier': 'off',
    },
  },
)

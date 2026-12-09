require('./helpers/isolate-data');

/**
 * 商城单价 varint 解码。
 *
 * `mallpb.Goods.price` 是 `corepb.Item`，`count` 在 proto 里是 **int64**。
 * 旧实现用 32 位按位运算拼 varint（`val |= (b & 0x7F) << shift`），
 * `shift >= 32` 时 JS 的 `<<` 会把位移量取模 32 并回绕成负数，
 * 负数再被 `Math.max(0, ...)` 抹成 0 —— 单价读成 0 后，
 * `autoBuyOrganicFertilizer` 里所有 `singlePrice > 0` 的余额守卫全部失效，
 * 余额不足也会照买。这里钉死「大价格不塌成 0 / 不出负数」。
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseMallPriceValue } = require('../dist/services/mall');

/** 编码一个 varint（测试侧独立实现，不复用被测代码）。 */
function encodeVarint(value) {
    const out = [];
    let rest = value;
    while (rest > 0x7F) {
        out.push((rest % 0x80) | 0x80);
        rest = Math.floor(rest / 0x80);
    }
    out.push(rest);
    return out;
}

/** 构造 corepb.Item 的子集：field 1 = id，field 2 = count（价格）。 */
function encodeItem({ id = 0, count = 0 } = {}) {
    const bytes = [];
    bytes.push((1 << 3) | 0, ...encodeVarint(id));
    bytes.push((2 << 3) | 0, ...encodeVarint(count));
    return Buffer.from(bytes);
}

test('常规单价解码正确', () => {
    for (const price of [1, 100, 1000, 1000000]) {
        assert.equal(parseMallPriceValue(encodeItem({ id: 1001, count: price })), price, `单价 ${price} 应原样解出`);
    }
});

test('超过 2^31 的单价不能被 32 位回绕成负数或 0', () => {
    // 2^31 = 2147483648，恰好是 32 位有符号整数的溢出点。
    const prices = [2147483647, 2147483648, 4294967296, 9007199254740991];
    for (const price of prices) {
        const parsed = parseMallPriceValue(encodeItem({ id: 1001, count: price }));
        assert.ok(Number.isFinite(parsed), `单价 ${price} 解出非有限数`);
        assert.ok(parsed >= 0, `单价 ${price} 解出负数 ${parsed}`);
        assert.equal(parsed, price, `单价 ${price} 应原样解出，实际 ${parsed}`);
    }
});

test('价格字段位置不影响解码（field 1 的 id 在前）', () => {
    assert.equal(parseMallPriceValue(encodeItem({ id: 90004, count: 250 })), 250);
});

test('空字段 / null / 纯数字入参保持旧行为', () => {
    assert.equal(parseMallPriceValue(null), 0);
    assert.equal(parseMallPriceValue(undefined), 0);
    assert.equal(parseMallPriceValue(0), 0);
    assert.equal(parseMallPriceValue(1234), 1234);
    assert.equal(parseMallPriceValue(-5), 0, '负数价格按 0 处理');
    assert.equal(parseMallPriceValue(Buffer.alloc(0)), 0);
    assert.equal(parseMallPriceValue({ count: 88 }), 88);
});

test('脏数据（超长 varint）返回 0 而不是 Infinity/NaN', () => {
    // 12 个 0x80 后续字节 = 位移超过 63 位，属于畸形输入。
    const dirty = Buffer.from([(2 << 3) | 0, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]);
    const parsed = parseMallPriceValue(dirty);
    assert.equal(parsed, 0);
    assert.ok(Number.isFinite(parsed));
});

test('源码里不允许再出现位运算拼 varint 的写法', () => {
    const { readFileSync } = require('node:fs');
    const raw = readFileSync(require.resolve('../dist/services/mall'), 'utf8');
    // 剥注释：修复说明的注释里就写着旧写法，不剥会自我命中（v3.50.10 教训）。
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.doesNotMatch(
        code,
        /\|=\s*\(\s*\w+\s*&\s*0x7[Ff]\s*\)\s*<</,
        '`val |= (b & 0x7F) << shift` 在 shift >= 32 时回绕成负数，必须改成乘法累加',
    );
});

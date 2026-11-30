const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRanchExpEvents, calculateRanchLevelForecast } = require('../dist/services/ranch/level-forecast');

const now = 1800000000;
const hour = 3600;
const animal = (id, overrides = {}) => ({
    id, produceCount: 0, maxProduceCount: 2,
    growth: { produceExp: 100, harvestExp: 200, productRoundSec: 8 * hour, matureSec: 2 * hour },
    readyAtMs: {}, ...overrides,
});
const state = (animals) => ({ facilities: [{ ranch: { animals } }] });
const predict = options => calculateRanchLevelForecast({
    nowSec: now, remainingExp: 300, historyRate: 100, connected: true, autoHarvest: true, ...options,
});

test('ready harvest is credited now and can upgrade immediately', () => {
    const events = buildRanchExpEvents(state([animal(1, { canHarvest: true })]), now);
    assert.deepEqual(events, [{ animalId: 1, at: now, exp: 200, kind: 'harvest' }]);
    const value = predict({ state: state([animal(1, { canHarvest: true })]) });
    assert.equal(value.source, 'mixed');
    assert.equal(value.readyExp, 200);
    assert.equal(value.estimatedAt, (now + hour) * 1000);
    assert.equal(predict({ state: state([animal(1, { canHarvest: true })]), remainingExp: 200 }).source, 'ready');
});

test('scheduled produce cycles and final harvest are counted once per animal', () => {
    const scheduled = animal(2, { readyAtMs: { produce: (now + hour) * 1000, mature: (now + 11 * hour) * 1000 } });
    const events = buildRanchExpEvents(state([scheduled]), now);
    assert.deepEqual(events, [
        { animalId: 2, at: now + hour, exp: 100, kind: 'produce' },
        { animalId: 2, at: now + 9 * hour, exp: 100, kind: 'produce' },
        { animalId: 2, at: now + 11 * hour, exp: 200, kind: 'harvest' },
    ]);
    const value = predict({ state: state([scheduled]), remainingExp: 400 });
    assert.equal(value.scheduledExp, 400);
    assert.equal(value.animalCount, 1);
    assert.equal(value.source, 'planted');
    assert.equal(value.estimatedAt, (now + 11 * hour) * 1000);
});

test('already produced count shortens the projected production window', () => {
    const scheduled = animal(3, { produceCount: 1, readyAtMs: { produce: (now + hour) * 1000 } });
    const events = buildRanchExpEvents(state([scheduled]), now);
    assert.deepEqual(events, [
        { animalId: 3, at: now + hour, exp: 100, kind: 'produce' },
        { animalId: 3, at: now + 3 * hour, exp: 200, kind: 'harvest' },
    ]);
});

test('history rate only fills the final gap and is skipped in manual mode', () => {
    const scheduled = animal(4, { readyAtMs: { produce: (now + hour) * 1000 } });
    const options = { state: state([scheduled]), remainingExp: 500, historyRate: 100 };
    const mixed = predict(options);
    assert.equal(mixed.source, 'mixed');
    // 两次生产 200 + 收获 200 = 400，剩余 100 按 100/时补 1 小时。
    assert.equal(mixed.estimatedAt, (now + 12 * hour) * 1000);
    assert.equal(predict({ ...options, autoHarvest: false }).estimatedAt, null);
    assert.equal(predict({ ...options, historyRate: 0 }).estimatedAt, null);
});

test('blocked animals, zero-exp animals and disconnected accounts are excluded', () => {
    assert.deepEqual(buildRanchExpEvents(state([
        animal(1, { canHarvest: true, grassBlocked: true }),
        animal(2, { canHarvest: true, growth: { produceExp: 0, harvestExp: 0 } }),
    ]), now), []);
    const value = predict({ state: state([animal(1, { canHarvest: true })]), connected: false });
    assert.equal(value.source, 'unavailable');
    assert.equal(value.estimatedAt, null);
    assert.equal(predict({ state: state([animal(1, { canHarvest: true })]), remainingExp: 0 }).source, 'unavailable');
});

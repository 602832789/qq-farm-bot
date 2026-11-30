export {};
/**
 * 牧场经验升级预估（与农场 level-forecast.ts 同口径）。
 *
 * 牧场经验来自「生产」和「收获」两个动作，配置里 animal.produce_exp /
 * animal.harvest_exp 是每次动作的经验值。服务端下发的 *_ready_at_ms 是权威时刻，
 * 一次生产之后到作物成熟之间的重复生产按官方 product_round_sec / mature_sec 排期。
 * 历史均值只补最后一段缺口，避免把同一段过去经验重复计入。
 */

const { getServerTimeSec } = require('../../utils/utils');

const num = (value: any) => Number(value?.toString?.() ?? value) || 0;
const HISTORY_MIN_SECONDS = 60;
const MAX_EVENTS = 128;

interface RanchExpEvent {
    animalId: any;
    at: number;
    exp: number;
    kind: 'produce' | 'harvest';
}

/** 从牧场快照的 animals 构造经验事件；时刻一律用服务器秒。 */
function buildRanchExpEvents(state: any, nowSec: number): RanchExpEvent[] {
    const events: RanchExpEvent[] = [];
    const facilities = Array.isArray(state?.facilities) ? state.facilities : [];
    const push = (event: RanchExpEvent) => {
        if (event.exp > 0 && event.at > 0 && events.length < MAX_EVENTS) events.push(event);
    };
    for (const facility of facilities) {
        for (const animal of Array.isArray(facility?.ranch?.animals) ? facility.ranch.animals : []) {
            if (!animal || animal.grassBlocked) continue;
            const growth = animal.growth || {};
            const produceExp = Math.max(0, num(growth.produceExp));
            const harvestExp = Math.max(0, num(growth.harvestExp));
            if (!produceExp && !harvestExp) continue;
            const ready = animal.readyAtMs || {};
            const roundMs = Math.max(0, num(growth.productRoundSec)) * 1000;
            const matureMs = Math.max(0, num(growth.matureSec)) * 1000;
            const maxProduce = Math.max(0, num(animal.maxProduceCount ?? growth.maxProduceCount));
            const produced = Math.max(0, num(animal.produceCount));
            const id = animal.id;

            // 服务端标记可收：经验立刻可得，不再外推这只动物的后续周期。
            if (animal.canHarvest && harvestExp) {
                push({ animalId: id, at: nowSec, exp: harvestExp, kind: 'harvest' });
                continue;
            }

            // 服务端标记可生产：本次生产算一份，再按配置排期剩余生产与最终收获。
            let firstProduceAt = 0;
            if (animal.canProduce && produceExp) {
                firstProduceAt = nowSec;
                push({ animalId: id, at: nowSec, exp: produceExp, kind: 'produce' });
            } else {
                const produceAt = Math.max(0, num(ready.produce)) / 1000;
                if (produceAt > nowSec && produceExp) {
                    firstProduceAt = produceAt;
                    push({ animalId: id, at: produceAt, exp: produceExp, kind: 'produce' });
                }
            }

            if (firstProduceAt) {
                // 剩余可生产次数 = 上限 - 已生产 - 刚刚登记的一次。
                const rest = Math.max(0, maxProduce - produced - 1);
                let lastAt = firstProduceAt;
                if (roundMs > 0) {
                    for (let i = 0; i < rest; i++) {
                        lastAt += roundMs / 1000;
                        push({ animalId: id, at: lastAt, exp: produceExp, kind: 'produce' });
                    }
                }
                if (harvestExp) {
                    const serverMatureAt = Math.max(0, num(ready.mature)) / 1000;
                    const projected = lastAt + matureMs / 1000;
                    // 服务端给了明确成熟时刻就优先采用，否则退回官方成熟阶段时长。
                    const harvestAt = serverMatureAt > nowSec ? Math.min(projected, serverMatureAt) : projected;
                    push({ animalId: id, at: Math.max(nowSec, harvestAt), exp: harvestExp, kind: 'harvest' });
                }
                continue;
            }

            // 还没到生产期，但服务端给了成熟时刻（例如幼崽期直接到可收）。
            const matureAt = Math.max(0, num(ready.mature)) / 1000;
            if (matureAt > nowSec && harvestExp) {
                push({ animalId: id, at: matureAt, exp: harvestExp, kind: 'harvest' });
            }
        }
    }
    return events.sort((a, b) => a.at - b.at || String(a.animalId).localeCompare(String(b.animalId)) || a.kind.localeCompare(b.kind));
}

function calculateRanchLevelForecast(options: {
    state?: any; nowSec: number; remainingExp: number; historyRate: number;
    connected?: boolean; autoHarvest?: boolean;
}) {
    const { nowSec } = options;
    const remainingExp = Math.max(0, num(options.remainingExp));
    const base = {
        generatedAt: nowSec * 1000, remainingExp, scheduledExp: 0, animalCount: 0, readyExp: 0,
        estimatedAt: null as number | null, source: 'unavailable', automatic: !!options.autoHarvest,
        historyRate: Math.max(0, num(options.historyRate)),
    };
    if (!options.connected || remainingExp <= 0) return base;
    const events = buildRanchExpEvents(options.state, nowSec);
    base.scheduledExp = events.reduce((sum, event) => sum + event.exp, 0);
    base.animalCount = new Set(events.map(event => String(event.animalId))).size;
    base.readyExp = events.filter(event => event.at <= nowSec).reduce((sum, event) => sum + event.exp, 0);
    let total = 0;
    for (const event of events) {
        total += event.exp;
        if (total >= remainingExp) {
            return { ...base, source: event.at <= nowSec ? 'ready' : 'planted', estimatedAt: event.at * 1000 };
        }
    }
    const rate = Math.max(0, num(options.historyRate));
    if (rate <= 0 || !base.automatic) return base;
    const startAt = events.length ? events[events.length - 1].at : nowSec;
    return { ...base, source: events.length ? 'mixed' : 'history',
        estimatedAt: (startAt + Math.ceil((remainingExp - total) / rate * 3600)) * 1000 };
}

/**
 * 由牧场概览调用。historyRate 用「本次运行」的经验增量 / 运行时长，
 * 不用当日累计，否则同日重启后头几分钟的历史均值会被放大几十倍。
 */
function getRanchLevelForecast(state: any, expRun: any, auto: any): any {
    const nowSec = getServerTimeSec();
    const run = expRun || {};
    const elapsed = Math.max(0, num(run.elapsedSec ?? run.elapsed));
    const gained = Math.max(0, num(run.delta));
    const progress = state || {};
    const needed = num(progress.neededExp);
    const current = num(progress.currentExp);
    return calculateRanchLevelForecast({
        state, nowSec,
        remainingExp: needed > 0 ? Math.max(0, needed - current) : 0,
        historyRate: elapsed >= HISTORY_MIN_SECONDS && gained > 0 ? gained / elapsed * 3600 : 0,
        connected: true,
        autoHarvest: !!(auto && (auto.ranch_harvest || auto.ranch_produce)),
    });
}

module.exports = { buildRanchExpEvents, calculateRanchLevelForecast, getRanchLevelForecast };

// 餐厅「自动上架 / 换菜」纯逻辑（放置策略：按等级 / 经验 / 收益 / 指定菜品择优）。
// 本模块只做纯计算：不依赖 proto / 配置 JSON / 网络，输入为已整理的槽位与候选菜品，
// 输出「是否需要把哪个槽换成哪道菜」，真正执行 replaceDish 由 automation.ts 负责，便于单测。
//
// 关键游戏规则（对齐服务端）：ReplaceDish 对每一类（主餐/配餐）**只允许换售价最低的那个槽**。
// 因此本模块每类只产出「至多一条」计划，且只针对售价最低槽（空槽售价记为 0，天然优先被填充）。

export type ShelfStrategy = 'level' | 'exp' | 'profit' | 'preferred';
export type ScoringStrategy = 'level' | 'exp' | 'profit';

/** 一个餐槽（主餐槽或配餐槽）。dishId=0 表示空槽。 */
export interface ShelfSlot {
    slotId: number;
    dishId: number;
    remaining: number;
    capacity: number;
    unlocked: boolean;
    kind: 1 | 2;
}

/** 一道菜的静态属性 + 是否「已掌握/可上架」。 */
export interface ShelfDish {
    id: number;
    kind: 1 | 2;
    level: number;   // 需要餐厅达到的等级（来自 cond）
    exp: number;
    price: number;   // 售价（美食金币）
    profit: number;  // 售价 - 成本
    available: boolean;
    recyclePrice?: number; // 回收可退回的美食金币（0 表示免费起始菜，服务端拒绝回收）
}

export interface ShelfOptions {
    strategy: ShelfStrategy;
    fallbackStrategy: ScoringStrategy | 'preferred';
    preferredId: number;       // preferred 策略下的指定菜品（按槽类型由调用方分别传入）
    allowStockLoss: boolean;   // 是否允许「带库存换菜」（默认 false：仅售罄后才换，避免浪费库存）
    slotMode?: 'all' | 'single_best'; // all=填满所有已解锁槽位；single_best=只维护 1 号最优槽
}

export interface ShelfPlan {
    slotId: number;
    kind: 1 | 2;
    fromDishId: number;
    toDishId: number;
    reason: string;
}

const STRATEGY_LABEL: Record<ScoringStrategy, string> = { level: '等级', exp: '经验', profit: '利润' };

function scoreOf(dish: ShelfDish, strategy: ScoringStrategy): number {
    if (strategy === 'exp') return dish.exp;
    if (strategy === 'profit') return dish.profit;
    return dish.level;
}

function toScoring(strategy: ShelfStrategy | 'preferred' | undefined): ScoringStrategy {
    return strategy === 'exp' || strategy === 'profit' ? strategy : 'level';
}

/**
 * 计算「某一类（主餐或配餐）」这一轮是否要上架/换菜。
 * @param slots      该类的全部槽位
 * @param candidates 全部候选菜品（来自所有类，内部按 kind 过滤）
 * @param occupied   当前所有槽位上已占用的菜品 id 集（避免同类菜重复出现）
 * @param options    策略与开关
 * @param dishById   菜品 id -> 静态属性（用于读取「售价最低槽」的售价/经验）
 */
export function planShelfKind(
    slots: ShelfSlot[],
    candidates: ShelfDish[],
    occupied: Set<number>,
    options: ShelfOptions,
    dishById: Map<number, ShelfDish>,
): ShelfPlan | null {
    const active = slots.filter(s => s.unlocked && s.slotId > 0);
    if (!active.length) return null;

    // 单槽模式：只维护 1 号最优槽（不向 2/3 号空槽填菜，避免稀释客人点单到低收益菜）。
    const slotMode = options.slotMode === 'single_best' ? 'single_best' : 'all';
    const managed = slotMode === 'single_best'
        ? [active.find(s => s.slotId === 1) || [...active].sort((a, b) => a.slotId - b.slotId)[0]]
        : active;

    // 1. 找到本类「售价最低」的槽（同价取经验最低，再取槽位编号最小）。
    let target: ShelfSlot | undefined;
    let tPrice = Number.POSITIVE_INFINITY;
    let tExp = Number.POSITIVE_INFINITY;
    let tId = Number.POSITIVE_INFINITY;
    for (const s of managed) {
        let price = 0;
        let exp = 0;
        if (s.dishId > 0) {
            const d = dishById.get(s.dishId);
            // 存在未知在售菜品：无法安全判定「最低售价槽」，整类跳过（不能瞎猜次低槽）。
            if (!d) return null;
            price = d.price;
            exp = d.exp;
        }
        const better = price < tPrice
            || (price === tPrice && (exp < tExp || (exp === tExp && s.slotId < tId)));
        if (better) { target = s; tPrice = price; tExp = exp; tId = s.slotId; }
    }
    if (!target) return null;

    // 服务端只允许替换全类已占用槽中售价最低的那个槽；单槽模式若最低价槽不在受管范围，本轮跳过。
    if (target.dishId > 0 && slotMode === 'single_best') {
        let lowest: ShelfSlot | undefined;
        let lPrice = Number.POSITIVE_INFINITY;
        let lExp = Number.POSITIVE_INFINITY;
        let lId = Number.POSITIVE_INFINITY;
        for (const s of active) {
            if (s.dishId <= 0) continue;
            const d = dishById.get(s.dishId);
            if (!d) return null;
            const better = d.price < lPrice
                || (d.price === lPrice && (d.exp < lExp || (d.exp === lExp && s.slotId < lId)));
            if (better) { lowest = s; lPrice = d.price; lExp = d.exp; lId = s.slotId; }
        }
        if (!lowest || lowest.slotId !== target.slotId) return null;
    }

    // 2. 候选池：同类 + 可上架 + 未被任何槽占用。
    const pool = candidates.filter(c => c.kind === target!.kind && c.available && !occupied.has(c.id));
    if (!pool.length) return null;

    const currentId = target.dishId;
    const current = currentId > 0 ? dishById.get(currentId) : undefined;

    // 3. 选最优菜：
    let chosen: ShelfDish | undefined;
    let reason = '';
    let metric: ScoringStrategy | null = null;

    if (options.strategy === 'preferred' && options.preferredId > 0) {
        chosen = pool.find(c => c.id === options.preferredId);
        if (chosen) {
            reason = '指定菜品';
        } else {
            metric = toScoring(options.fallbackStrategy);
        }
    } else if (options.strategy === 'preferred') {
        metric = toScoring(options.fallbackStrategy);
    } else {
        metric = toScoring(options.strategy);
    }

    if (!chosen && metric) {
        let best: ShelfDish | undefined;
        for (const c of pool) {
            if (!best) { best = c; continue; }
            const cs = scoreOf(c, metric);
            const bs = scoreOf(best, metric);
            if (cs > bs || (cs === bs && c.id < best.id)) best = c;
        }
        chosen = best;
        if (chosen) reason = `${STRATEGY_LABEL[metric]}优先`;
    }
    if (!chosen) return null;

    // 4. 空槽 —— 直接上架。
    if (currentId === 0) {
        return { slotId: target.slotId, kind: target.kind, fromDishId: 0, toDishId: chosen.id, reason: `空槽上架·${reason}` };
    }

    // 5. 已占用槽 —— 默认只在售罄后换菜，避免浪费未售库存；allowStockLoss 才强换。
    if (target.remaining > 0 && !options.allowStockLoss) return null;
    if (!current) return null;

    // 指定菜品且与当前不同 —— 直接换。
    if (options.strategy === 'preferred' && options.preferredId > 0 && chosen.id === options.preferredId) {
        if (chosen.id === currentId) return null;
        return { slotId: target.slotId, kind: target.kind, fromDishId: currentId, toDishId: chosen.id, reason: `指定换菜·${reason}` };
    }

    // 按策略须严格更优才换（避免无意义来回换）。
    const m = metric || 'level';
    if (scoreOf(chosen, m) > scoreOf(current, m)) {
        return { slotId: target.slotId, kind: target.kind, fromDishId: currentId, toDishId: chosen.id, reason: `升级换菜·${reason}` };
    }
    return null;
}

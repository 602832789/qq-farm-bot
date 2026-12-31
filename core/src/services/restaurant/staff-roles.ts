// 餐厅员工岗位配比（纯逻辑）：按餐厅布局中的灶台数推导「厨师 / 服务员 / 安保」目标人数，
// 并为在岗员工生成可执行的换岗计划。只读取员工概览（employer_state）与餐厅布局，不做网络/落库操作。
//
// 岗位编号（与服务端及前端面板一致）：1 = 厨师，2 = 服务员，3 = 安保。
// 服务端 StaffQuota.max === 0 表示该岗位无单岗硬上限，仅受总人数 max_staffs 限制。

const cfg = require('../../config/restaurantConfig');

const ROLE_IDS = [1, 2, 3] as const;
export type StaffRole = typeof ROLE_IDS[number];

export interface StaffRoleTargets {
    1: number;
    2: number;
    3: number;
    stoveCount: number;
}

export interface RoleChangePlan {
    employmentId: number;
    name: string;
    from: StaffRole;
    to: StaffRole;
}

// 兼容 protobufjs Long（rpc 原始回包）与普通数值 / 字符串
const num = (value: any): number => {
    if (value && typeof value === 'object' && typeof value.toNumber === 'function') {
        const n = value.toNumber();
        return Number.isFinite(n) ? n : 0;
    }
    const n = Number(value ?? 0);
    return Number.isFinite(n) ? n : 0;
};
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

function isStaffRole(value: unknown): value is StaffRole {
    return value === 1 || value === 2 || value === 3;
}

function employerOf(overview: any): any {
    return overview?.employer_state || overview?.employerState || null;
}

export function employmentIdOf(value: unknown): number {
    const n = num(value);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * 统计餐厅当前布局中已摆放的灶台数量。
 * 布局不可读（未取到 layout.furnitures）时返回 null，表示无法判定配比，调用方应退回旧逻辑。
 */
export function countStoves(restaurant: any): number | null {
    const furnitures = restaurant?.layout?.furnitures;
    if (!Array.isArray(furnitures)) return null;
    let count = 0;
    for (const f of furnitures) {
        const meta = cfg.getRestaurantFurniture(num(f?.item_id ?? f?.itemId));
        const type = String(f?.furniture_type ?? f?.furnitureType ?? meta?.furniture_type ?? '');
        const typeCode = num(f?.furnitureTypeCode ?? f?.furniture_type_code);
        if (type === '灶台' || typeCode === 2) count += 1;
    }
    return count;
}

/** 读取某岗位的单岗硬上限；0 表示无上限（仅受总人数 max_staffs 限制）。 */
export function quotaMax(quotas: any[], role: number): number {
    if (!Array.isArray(quotas)) return 0;
    const row = quotas.find((q: any) => num(q?.job ?? q?.role) === role);
    if (!row) return 0;
    const raw = num(row.max);
    return Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
}

/**
 * 按餐厅灶台数计算「雇佣」时的各岗位目标人数：
 * - 厨师（1）= 灶台数量（不超过总容量及单岗上限）
 * - 安保（3）= 1 人（允许雇佣安保且总容量 >= 2 时）
 * - 服务员（2）= 剩余全部名额（为厨师与安保预留空位，避免服务员占满或全员厨师）
 */
export function computeHireRoleTargets(overview: any, restaurant: any, roles: number[] = [1, 2, 3]): StaffRoleTargets | null {
    const employer = employerOf(overview);
    const capacity = num(employer?.max_staffs ?? employer?.maxStaffs);
    if (!positive(capacity)) return null;
    const stoveCount = countStoves(restaurant);
    if (stoveCount === null) return null;
    const allowed = new Set<number>((Array.isArray(roles) ? roles : []).map(Number).filter(isStaffRole));
    if (!allowed.size) return null;

    const staffs = Array.isArray(employer?.staffs) ? employer.staffs : [];
    const countOf = (role: number) => staffs.filter((s: any) => num(s?.job ?? s?.role) === role).length;
    const quotas = employer?.quotas || [];

    const guardMax = quotaMax(quotas, 3);
    const guardTarget = allowed.has(3) && capacity >= 2
        ? (guardMax > 0 ? Math.min(1, guardMax) : 1)
        : 0;
    const reservedGuard = Math.max(countOf(3), guardTarget);

    const chefMax = quotaMax(quotas, 1);
    let chefTarget = 0;
    if (allowed.has(1)) {
        chefTarget = Math.min(stoveCount, Math.max(0, capacity - reservedGuard));
        if (chefMax > 0) chefTarget = Math.min(chefTarget, chefMax);
    }
    const reservedChef = Math.max(countOf(1), chefTarget);

    const waiterMax = quotaMax(quotas, 2);
    let waiterTarget = allowed.has(2) ? Math.max(0, capacity - reservedChef - reservedGuard) : 0;
    if (waiterMax > 0) waiterTarget = Math.min(waiterTarget, waiterMax);

    return { 1: chefTarget, 2: waiterTarget, 3: guardTarget, stoveCount };
}

/**
 * 计算在岗员工「换岗」时的最终目标人数。
 * 与雇佣目标不同：这里按完整容量计算最终配比；未勾选的岗位保留现有员工，
 * 只在勾选岗位之间重新分配剩余容量。
 */
export function computeRebalanceRoleTargets(overview: any, restaurant: any, roles: number[] = [1, 2, 3]): StaffRoleTargets | null {
    const employer = employerOf(overview);
    const capacity = num(employer?.max_staffs ?? employer?.maxStaffs);
    if (!positive(capacity)) return null;
    const stoveCount = countStoves(restaurant);
    if (stoveCount === null) return null;
    const allowed = new Set<number>((Array.isArray(roles) ? roles : []).map(Number).filter(isStaffRole));
    if (!allowed.size) return null;

    const staffs = Array.isArray(employer?.staffs) ? employer.staffs : [];
    const counts: Record<StaffRole, number> = { 1: 0, 2: 0, 3: 0 };
    for (const staff of staffs) {
        const role = num(staff?.job ?? staff?.role);
        if (isStaffRole(role)) counts[role] += 1;
    }
    const fixedCount = ROLE_IDS.filter(role => !allowed.has(role)).reduce((sum, role) => sum + counts[role], 0);
    const remaining = Math.max(0, capacity - fixedCount);
    const quotas = employer?.quotas || [];

    const guardMax = quotaMax(quotas, 3);
    const guardTarget = allowed.has(3) && remaining >= 2
        ? (guardMax > 0 ? Math.min(1, guardMax) : 1)
        : 0;

    const chefMax = quotaMax(quotas, 1);
    let chefTarget = allowed.has(1) ? Math.min(stoveCount, Math.max(0, remaining - guardTarget)) : 0;
    if (chefMax > 0) chefTarget = Math.min(chefTarget, chefMax);

    const waiterMax = quotaMax(quotas, 2);
    let waiterTarget = allowed.has(2) ? Math.max(0, remaining - chefTarget - guardTarget) : 0;
    if (waiterMax > 0) waiterTarget = Math.min(waiterTarget, waiterMax);

    return { 1: chefTarget, 2: waiterTarget, 3: guardTarget, stoveCount };
}

function isRoleSpecificBuff(buff: any, role: number): boolean {
    const scopeRole = num(buff?.scopeRole ?? buff?.scope_role);
    const scopeKind = num(buff?.scopeKind ?? buff?.scope_kind);
    return scopeKind !== 1 && scopeRole > 0 && scopeRole === role;
}

function roleBuffScore(buffs: any[], role: StaffRole): number {
    let score = 0;
    for (const buff of Array.isArray(buffs) ? buffs : []) {
        if (!isRoleSpecificBuff(buff, role)) continue;
        const grade = Math.max(1, num(buff?.grade) || 1);
        const effectValue = Math.max(0, num(buff?.effectValue ?? buff?.effect_value));
        score += grade * 1_000_000 + Math.min(effectValue, 999_999);
    }
    return score;
}

interface RebalanceItem {
    employmentId: number;
    name: string;
    original: StaffRole;
    assigned: StaffRole;
    movable: boolean;
    scores: Record<StaffRole, number>;
}

/**
 * 为当前在岗员工生成换岗计划：
 * 1. 先消除超出灶台配比上限的岗位，把人调到仍有缺口的岗位；
 * 2. 再在不突破目标人数的前提下，把岗位特长更对口的人换到对应岗位（含两两互换）；
 * 3. 只调整有雇佣编号、can_change_job !== false 且属于允许岗位的员工；
 * 4. 按目标岗位配额模拟排序，避免目标岗位满员时先调入后调出。
 */
export function planStaffRoleRebalance(overview: any, restaurant: any, roles: number[] = [1, 2, 3]): RoleChangePlan[] {
    const targets = computeRebalanceRoleTargets(overview, restaurant, roles);
    if (!targets) return [];
    const allowed = new Set<StaffRole>((Array.isArray(roles) ? roles : []).map(Number).filter(isStaffRole));
    if (!allowed.size) return [];
    const employer = employerOf(overview);
    const staffs = Array.isArray(employer?.staffs) ? employer.staffs : [];
    if (!staffs.length) return [];

    const items: RebalanceItem[] = [];
    const counts: Record<StaffRole, number> = { 1: 0, 2: 0, 3: 0 };
    for (const staff of staffs) {
        const role = num(staff?.job ?? staff?.role);
        if (!isStaffRole(role)) continue;
        counts[role] += 1;
        const id = employmentIdOf(staff?.employment_id ?? staff?.employmentId);
        const rawCanChange = staff?.can_change_job ?? staff?.canChangeJob;
        items.push({
            employmentId: id,
            name: String(staff?.profile?.name || (id ? `员工 #${id}` : `员工 ${role}`)),
            original: role,
            assigned: role,
            movable: id > 0 && rawCanChange !== false && allowed.has(role),
            scores: {
                1: roleBuffScore(staff?.buffs, 1),
                2: roleBuffScore(staff?.buffs, 2),
                3: roleBuffScore(staff?.buffs, 3),
            },
        });
    }
    if (!items.some(item => item.movable)) return [];
    const initialCounts = { ...counts };

    // 阶段一：把超出目标人数的岗位下调到仍有缺口的岗位（优先特长收益高、缺口大者）
    for (let guard = 0; guard < 64; guard++) {
        let best: { item: RebalanceItem; from: StaffRole; to: StaffRole; gain: number; deficit: number } | null = null;
        for (const item of items) {
            if (!item.movable) continue;
            const from = item.assigned;
            if (counts[from] <= targets[from]) continue;
            for (const to of ROLE_IDS) {
                if (!allowed.has(to) || to === from || counts[to] >= targets[to]) continue;
                const gain = item.scores[to] - item.scores[from];
                const deficit = targets[to] - counts[to];
                if (!best
                    || gain > best.gain
                    || (gain === best.gain && deficit > best.deficit)
                    || (gain === best.gain && deficit === best.deficit && item.employmentId < best.item.employmentId)) {
                    best = { item, from, to, gain, deficit };
                }
            }
        }
        if (!best) break;
        counts[best.from] -= 1;
        counts[best.to] += 1;
        best.item.assigned = best.to;
    }

    // 阶段二：不突破目标人数前提下，按岗位特长收益做单人调岗或两人互换优化
    const maxOptimizeSteps = Math.max(64, items.length * items.length * 2);
    for (let guard = 0; guard < maxOptimizeSteps; guard++) {
        let bestMove: { item: RebalanceItem; from: StaffRole; to: StaffRole; gain: number } | null = null;
        for (const item of items) {
            if (!item.movable) continue;
            const from = item.assigned;
            for (const to of ROLE_IDS) {
                if (!allowed.has(to) || to === from || counts[to] >= targets[to]) continue;
                const gain = item.scores[to] - item.scores[from];
                if (gain > 0 && (!bestMove || gain > bestMove.gain
                    || (gain === bestMove.gain && item.employmentId < bestMove.item.employmentId))) {
                    bestMove = { item, from, to, gain };
                }
            }
        }
        let bestSwap: { a: RebalanceItem; b: RebalanceItem; gain: number } | null = null;
        for (let i = 0; i < items.length; i++) {
            const a = items[i];
            if (!a.movable) continue;
            for (let j = i + 1; j < items.length; j++) {
                const b = items[j];
                if (!b.movable || a.assigned === b.assigned) continue;
                const ra = a.assigned;
                const rb = b.assigned;
                if (!allowed.has(ra) || !allowed.has(rb)) continue;
                const gain = (a.scores[rb] + b.scores[ra]) - (a.scores[ra] + b.scores[rb]);
                if (gain > 0 && (!bestSwap || gain > bestSwap.gain)) bestSwap = { a, b, gain };
            }
        }
        if (bestSwap && (!bestMove || bestSwap.gain > bestMove.gain)) {
            const fromA = bestSwap.a.assigned;
            const fromB = bestSwap.b.assigned;
            bestSwap.a.assigned = fromB;
            bestSwap.b.assigned = fromA;
        } else if (bestMove) {
            counts[bestMove.from] -= 1;
            counts[bestMove.to] += 1;
            bestMove.item.assigned = bestMove.to;
        } else {
            break;
        }
    }

    const pending = items
        .filter(item => item.movable && item.assigned !== item.original)
        .map(item => ({ item, from: item.original, to: item.assigned }));
    if (!pending.length) return [];

    // 按目标岗位配额模拟排序执行顺序，避免目标岗位已满员时先调入后调出
    const quotas = Array.isArray(employer?.quotas) ? employer.quotas : [];
    const sim = { ...initialCounts };
    const ordered: RoleChangePlan[] = [];
    while (pending.length) {
        const index = pending.findIndex(move => {
            const max = quotaMax(quotas, move.to);
            return max === 0 || sim[move.to] < max;
        });
        if (index < 0) break;
        const [move] = pending.splice(index, 1);
        sim[move.from] -= 1;
        sim[move.to] += 1;
        ordered.push({
            employmentId: move.item.employmentId,
            name: move.item.name,
            from: move.from,
            to: move.to,
        });
    }
    return ordered;
}

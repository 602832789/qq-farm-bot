// 餐厅任务「定向偷师」目标解析（纯逻辑，不依赖网络 / 配置加载）。
// 任务描述形如「在好友 29309 的餐厅偷师『糖醋里脊』」：优先读取 Task.params 中的菜谱 ID 与好友 GID，
// 旧回包缺少结构化参数时再从描述文本中识别菜名与 GID。任务列表可能来自 protobuf 解码（snake_case）
// 或 toObject 后的普通对象（camelCase），两种字段命名都兼容。

export interface StudyTaskTarget {
    gid: string;
    recipeId: number;
    recipeName: string;
}

const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

function validGid(value: unknown): string {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
    const text = String(value ?? '').trim();
    return /^[1-9]\d{0,18}$/.test(text) && BigInt(text) <= 9223372036854775807n ? text : '';
}

function field(task: any, camel: string, snake: string): any {
    if (!task) return undefined;
    const value = task[camel];
    return value !== undefined ? value : task[snake];
}

/**
 * 从任务列表中筛出「进行中的定向偷师任务」，返回去重后的 {gid, recipeId} 列表。
 * @param tasks 任务列表（TaskInfoReply 的 growth_tasks / daily_tasks / tasks 之一或合并后的数组）
 * @param dishes 菜谱配置（RSTRestaurantDish.json 行数据；只用到 dish_id 与 name）
 */
export function activeStudyTaskTargets(tasks: any[], dishes: any[]): StudyTaskTarget[] {
    const dishNameById = new Map<number, string>();
    for (const dish of Array.isArray(dishes) ? dishes : []) {
        const id = Number(dish?.dish_id ?? dish?.id ?? 0);
        if (!positive(id)) continue;
        dishNameById.set(id, String(dish?.name || ''));
    }
    const names = Array.from(dishNameById.entries())
        .filter(([, name]) => name)
        .map(([id, name]) => [name, id] as const)
        .sort((a, b) => b[0].length - a[0].length);

    const targets: StudyTaskTarget[] = [];
    const seen = new Set<string>();
    for (const task of Array.isArray(tasks) ? tasks : []) {
        if (!task) continue;
        if (field(task, 'isClaimed', 'is_claimed')) continue;
        if (field(task, 'isUnlocked', 'is_unlocked') === false) continue;
        const target = Number(field(task, 'totalProgress', 'total_progress') ?? task.target ?? 0);
        const progress = Number(task.progress ?? 0);
        if (target > 0 && progress >= target) continue;
        const desc = String(task.desc || '');
        if (!desc.includes('偷师')) continue;

        const params = Array.isArray(task.params) ? task.params : [];
        const tokens: string[] = params.flatMap((value: any) => String(value).match(/\d+/g) || []);
        const recipeId = Number(tokens.find(value => dishNameById.has(Number(value))) || 0)
            || Number(names.find(([name]) => desc.includes(name))?.[1] || 0);
        if (!positive(recipeId)) continue;

        const fromDesc = desc.match(/好友\s*(?:GID|ID)?\s*[:：#]?\s*(\d{1,19})/i)?.[1] || '';
        const fromParams = tokens.find(value =>
            validGid(value)
            && Number(value) !== recipeId
            && !dishNameById.has(Number(value))) || '';
        const gid = validGid(fromDesc || fromParams);
        if (!gid) continue;

        const key = `${gid}:${recipeId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        targets.push({ gid, recipeId, recipeName: dishNameById.get(recipeId) || '' });
    }
    return targets;
}

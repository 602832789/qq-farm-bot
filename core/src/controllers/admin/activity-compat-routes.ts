import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * E 版活动页（`web/src/views/Activity.vue` + PetTravel/GameUpdate/Festival 面板）
 * 需要的 HTTP 契约。本地已有：
 *   - `/api/activity/pet-travel*` 6 个接口（activity-center 已一比一挂载）
 * 这里补齐 E 面板直接请求、但本地缺失的端点，复用本地 provider / service：
 *   - `/api/activity/festival`（本地 solar-calendar 已是 E 契约，仅做外壳）
 *   - `/api/activity/{emails,game-update-evidence,game-update-catalog,dog-state,collection-state}`
 *   - `POST /api/dog/feed`
 * 真实的游历/节日读写都走本地已有的游戏 RPC；无本地能力处返回 ok:false，不伪造数据。
 */

const { getAccId } = require('./middleware');
const { handleActivityApiError } = require('./activity-center/error-handler');
const { readLocalUpdateCatalog } = require('../../services/update-catalog');

function list(value: unknown): any[] {
    return Array.isArray(value) ? value : [];
}

function dogState(pet: any): any {
    const currentDogId = Number(pet?.activeDogId) || 0;
    const current = list(pet?.dogs).find((entry: any) => entry?.active === true || Number(entry?.id) === currentDogId);
    const foods = list(pet?.foods).map((food: any) => {
        const count = Number(food?.count);
        const countDec = Number.isSafeInteger(count) && count >= 0 ? String(count) : '0';
        return {
            id: Number(food?.id),
            name: String(food?.name || ''),
            image: food?.image || '',
            countDec,
            durationSeconds: Math.max(1, Number(food?.duration) || 1),
            canFeed: count > 0,
        };
    });
    return {
        currentDogName: String(current?.name || ''),
        currentDogId,
        protectionKnown: true,
        protectionSeconds: Math.max(0, Number(pet?.protectDuration) || 0),
        capacitySeconds: Math.max(1, Number(pet?.maxProtectDuration) || Number(pet?.protectDuration) || 1),
        pendingGiftCountDec: String(Math.max(0, Number(pet?.pendingGiftCount) || 0)),
        foodInventoryKnown: true,
        foods,
        feedingEnabled: foods.length > 0,
        feedingReason: foods.length > 0 ? '仅在库存与护卫容量都满足时才能投喂 1 份现有狗粮。' : '当前账号未返回可投喂的狗粮。',
        fetchedAt: Date.now(),
    };
}

function collectionState(snapshot: any): any {
    const items = list(snapshot?.series).flatMap((group: any) => list(group?.items).map((item: any) => ({
        id: Number(item?.id),
        name: String(item?.name || ''),
        image: item?.image || '',
        star: Math.max(0, Number(item?.starLevel) || 0),
        ownedCountDec: String(Math.max(0, Number(item?.ownCount) || 0)),
    })));
    const displays = list(snapshot?.pedestals).map((slot: any) => ({
        slotType: Number(slot?.id),
        name: String(slot?.name || ''),
        image: slot?.image || '',
    }));
    return {
        items,
        displays,
        currentScore: Math.max(0, Number(snapshot?.score) || 0),
        claimedScore: Math.max(0, Number(snapshot?.claimedScore) || 0),
        writesEnabled: false,
        fetchedAt: Date.now(),
    };
}

/**
 * 节令日历适配：本地 `services/solar-calendar` 的结构已与 E 面板一致，
 * 这里只补 `missingEvents`（配置有、账号未下发）与 `automation` 托管块。
 */
function calendarWithAutomation(calendar: any, config: any, automation: any): any {
    if (!calendar || typeof calendar !== 'object') return calendar;
    const events = list(calendar.events);
    const configured = list(config?.events);
    const missingEvents = configured
        .filter((entry: any) => !events.some((event: any) => Number(event?.id) === Number(entry?.id)))
        .map((entry: any) => ({
            id: Number(entry?.id),
            name: String(entry?.name || '节令活动'),
            description: String(entry?.description || ''),
            question: String(entry?.question || ''),
            options: typeof entry?.answer === 'string' ? entry.answer.split(';') : [],
            stateAvailable: false,
            canClaim: false,
            canAnswer: false,
        }));
    const flags = {
        claim: automation?.solar_calendar_claim_events === true || automation?.solar_calendar_claim_seasons === true,
        answer: automation?.solar_calendar_answer_quiz === true,
        season: automation?.solar_calendar_claim_seasons === true,
    };
    // E 面板用 event.open 判定“进行中”，本地 solar-calendar 只给 status，这里按时间窗补 open。
    const serverTime = Number(calendar.serverTime) || Math.floor(Date.now() / 1000);
    const eventsView = events.map((event: any) => {
        const start = Number(event?.startTime);
        const end = Number(event?.endTime);
        const open = Number.isFinite(start) && Number.isFinite(end) && start <= serverTime && serverTime <= end;
        return { ...event, open, quizVerified: event?.quizVerified ?? event?.quizClaimed === true };
    });
    return {
        ...calendar,
        events: eventsView,
        missingEvents,
        automation: {
            revision: 1,
            policy: flags,
            blocked: [],
        },
    };
}

function mountActivityCompatRoutes(app: Application, ctx: AdminContext): void {
    const withAccount = (handler: (accountId: string, req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await handler(accountId, req, res);
            if (!res.headersSent) return res.json({ ok: true, data });
            return undefined;
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    };
    // 与 E 一致的顶层形状（store 读取 data.snapshot / data.evidence / data.catalog / data.state，
    // 节日面板读取 data.calendar），不能套 `{ ok, data }`。
    const withAccountTop = (handler: (accountId: string, req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const payload = await handler(accountId, req, res);
            if (!res.headersSent) return res.json(payload);
            return undefined;
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    };

    // ---- 节日签到 / 节令日历（本地 solar-calendar 已是 E 契约） ----
    const solarConfig = require('../../activity-data/solar-calendar.json');
    app.get('/api/activity/festival', withAccountTop(async (accountId: string) => {
        const calendar = await ctx.provider.getSolarCalendar(accountId);
        let automation: any = {};
        try {
            automation = (ctx.provider.getAutomation
                ? ctx.provider.getAutomation(accountId)
                : ctx.provider.getConfigSnapshot?.(accountId)?.automation)
                || {};
        } catch { /* 托管开关读取失败时按全关展示，不影响日历读取 */ }
        return { ok: true, calendar: calendarWithAutomation(calendar, solarConfig, automation) };
    }));
    app.post('/api/activity/festival', async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const result = await ctx.provider.operateSolarCalendar(accountId, String(req.body?.action || ''), req.body?.input || {});
            if (result && result.ok === false) {
                return res.status(400).json({ ok: false, error: result.message || '节日操作未确认，请重新查询核对' });
            }
            let calendar: any = result?.calendar || null;
            if (!calendar) {
                try { calendar = await ctx.provider.getSolarCalendar(accountId); } catch { calendar = null; }
            }
            if (calendar) {
                let automation: any = {};
                try {
                    automation = (ctx.provider.getAutomation
                        ? ctx.provider.getAutomation(accountId)
                        : ctx.provider.getConfigSnapshot?.(accountId)?.automation)
                        || {};
                } catch { /* ignore */ }
                calendar = calendarWithAutomation(calendar, solarConfig, automation);
            }
            return res.json({
                ok: true,
                message: result?.message || '操作已完成',
                rewards: list(result?.rewards),
                correct: result?.correct,
                calendar,
            });
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    });

    // ---- 只读邮箱（本地 getEmailOverview 的 boxes 是数组，E store 需要对象） ----
    app.get('/api/activity/emails', withAccountTop(async (accountId: string) => {
        const overview = await ctx.provider.getEmailOverview(accountId);
        const boxes: Record<number, any> = {};
        for (const box of list(overview?.boxes)) {
            if (!box || !Number.isSafeInteger(Number(box.boxType))) continue;
            boxes[Number(box.boxType)] = {
                ok: box.ok === true,
                total: Number(box.total) || 0,
                claimable: Number(box.claimable) || 0,
                error: box.ok === true ? undefined : String(box.error || '读取失败'),
                fetchedAt: Number(overview?.fetchedAt) || Date.now(),
            };
        }
        return { ok: true, snapshot: { boxes } };
    }));

    // ---- 游戏更新证据：E 版 worker 采集器（客户端版本 + 公告正文 + 邮件 / 节令 / 任务 / 图鉴 / 商城只读快照） ----
    // 采集在 worker 内跑（需要实盘 socket），主进程经 provider 代理；只读、不写奖励、不改账号。
    app.get('/api/activity/game-update-evidence', withAccountTop(async (accountId: string) => {
        const evidence = await (ctx.provider as any).getGameUpdateEvidence(accountId);
        return { ok: true, evidence };
    }));

    // ---- 游戏更新目录：静态配置 + 图片（不伪造账号持有/星级） ----
    app.get('/api/activity/game-update-catalog', withAccountTop(async () => {
        return {
            ok: true,
            catalog: readLocalUpdateCatalog(),
            localOnly: true,
            ownership: 'unknown',
            activation: 'unknown',
            note: '本地目录不含账号实时持有、星级和展台，仅供概览；未接入游戏写入口。',
        };
    }));

    // ---- 守卫犬只读状态（E `dog-state` 契约：顶层 state） ----
    app.get('/api/activity/dog-state', withAccountTop(async (accountId: string) => {
        const pet = await ctx.provider.getPetInfo(accountId);
        return { ok: true, state: dogState(pet) };
    }));

    // ---- 珍藏室只读状态（E `collection-state` 契约：顶层 state） ----
    app.get('/api/activity/collection-state', withAccountTop(async (accountId: string) => {
        const snapshot = await ctx.provider.getCollectionsSnapshot(accountId);
        return { ok: true, state: collectionState(snapshot) };
    }));

    // ---- 投喂守卫犬（代理到本地 useDogFood；store 读取 data.data.state） ----
    app.post('/api/dog/feed', async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const itemId = Number(req.body?.itemId);
            if (!Number.isSafeInteger(itemId) || itemId <= 0) {
                return res.status(400).json({ ok: false, error: 'itemId 必须是有效的正整数' });
            }
            const count = req.body?.count == null ? 1 : Number(req.body.count);
            if (!Number.isSafeInteger(count) || count <= 0) {
                return res.status(400).json({ ok: false, error: 'count 必须是有效的正整数' });
            }
            const result = await ctx.provider.useDogFood(accountId, itemId, count, 0);
            const pet = await ctx.provider.getPetInfo(accountId);
            return res.json({ ok: true, data: { confirmed: true, used: { itemId, count }, state: dogState(pet) } });
        } catch (error: any) {
            return handleActivityApiError(res, error);
        }
    });
}

module.exports = { mountActivityCompatRoutes };

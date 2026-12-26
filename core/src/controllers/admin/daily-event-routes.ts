import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 当日事件与异常降速接口（移植自 evolution admin-bag-routes.js）：
 * - GET  /api/daily-events                当天事件列表
 * - GET  /api/daily-events/download       脱敏后的可分享文本
 * - GET  /api/daily-events/steal-download 偷菜/被偷诊断文本（保留好友昵称）
 * - POST /api/breaker/clear               手动取消异常降速
 * Worker 不在时（被踢/断线）回退读取它退出前已落盘的当日事件。
 */

const {
    readPersistedTodayEvents,
    buildShareableDailyEventLog,
    buildStealDailyEventLog,
    todayKey,
} = require('../../services/daily-events');
const { getAccId, handleApiError } = require('./middleware');

async function getDailyEventsWithFallback(provider: any, accountId: string): Promise<any[]> {
    try {
        const events = await provider.getDailyEvents(accountId);
        if (Array.isArray(events)) return events;
    } catch {
        // 被踢/断线时 Worker 不存在，改读它退出前已经落盘的当日事件。
    }
    return readPersistedTodayEvents(accountId);
}

async function getInteractRecordsForDownload(provider: any, accountId: string): Promise<{ records: any[], available: boolean }> {
    if (!provider || typeof provider.getInteractRecords !== 'function')
        return { records: [], available: false };
    try {
        const records = await provider.getInteractRecords(accountId);
        return { records: Array.isArray(records) ? records : [], available: true };
    } catch {
        // 断线时仍允许下载已落盘的主动偷菜记录，不把接口错误或身份信息写入附件。
        return { records: [], available: false };
    }
}

function sendTextAttachment(res: Response, content: string, filename: string): void {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(`\uFEFF${content}`);
}

function mountDailyEventRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/daily-events', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const events = await getDailyEventsWithFallback(ctx.provider, id);
            res.json({ ok: true, data: { date: todayKey(), events } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/daily-events/download', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const date = todayKey();
            const events = await getDailyEventsWithFallback(ctx.provider, id);
            sendTextAttachment(res, buildShareableDailyEventLog(events, { date }), `farm-events-${date}.txt`);
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/daily-events/steal-download', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const date = todayKey();
            const [events, incoming] = await Promise.all([
                getDailyEventsWithFallback(ctx.provider, id),
                getInteractRecordsForDownload(ctx.provider, id),
            ]);
            const content = buildStealDailyEventLog(events, incoming.records, {
                date,
                incomingAvailable: incoming.available,
            });
            sendTextAttachment(res, content, `farm-steal-events-${date}.txt`);
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/breaker/clear', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const result = await ctx.provider.clearBreaker(id);
            res.json({ ok: true, data: result });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });
}

module.exports = { mountDailyEventRoutes, getDailyEventsWithFallback, getInteractRecordsForDownload };

/**
 * 活动中心公共 DTO、目录快照与川蜀纪行服务聚合。
 *
 * 本文件做过一次大裁剪：原有 12 个活动服务里只保留 `travel`（川蜀纪行），
 * 其余服务、快照编排里的多活动并发读取、以及活动目录上的玩法判定都已移除。
 * 保留的是川蜀纪行整条链路 + 活动目录：目录页要展示服务器下发的全部活动，
 * 已下线的活动由前端按「未实现」展示，不需要后端为每个活动准备 service 才能列出来。
 */

import type Long from 'long';
import pendingContent from '../activity-data/pending-content.json';

const LongModule = require('long');
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getItemById, getItemImageById } = require('../config/gameConfig');
const { getServerTimeSec } = require('../utils/utils');
const { getBag, getBagItems } = require('./warehouse');
const { getActivityWindows } = require('./activity-windows');
const { createTravelService } = require('./activity-center/travel');
const { createWinterWishActivityService } = require('./activity-center/winter-wish');

const MAX_SIGNED_INT64 = 9223372036854775807n;

type Int64Like = Long | number | string | null | undefined;

class ActivityBusinessError extends Error {
    code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'ActivityBusinessError';
        this.code = code;
    }
}

function businessError(code: string, message: string): ActivityBusinessError {
    return new ActivityBusinessError(code, message);
}

let mutationTail: Promise<void> = Promise.resolve();

function int64String(value: Int64Like): string {
    if (value == null) return '0';
    if (LongModule.isLong(value)) return (value as Long).toString();
    if (typeof value === 'string') return /^-?\d+$/.test(value) ? value : '0';
    return Number.isSafeInteger(value) ? String(value) : '0';
}

function int64Number(value: Int64Like): number {
    const parsed = Number(int64String(value));
    return Number.isSafeInteger(parsed) ? parsed : 0;
}

function bytesToText(value: Uint8Array | Buffer | string | null | undefined): string {
    if (!value) return '';
    if (typeof value === 'string') return value;
    const buffer = Buffer.from(value);
    const utf8 = buffer.toString('utf8');
    if (!utf8.includes('\uFFFD')) return utf8;
    try {
        return new TextDecoder('gb18030').decode(buffer);
    } catch {
        return utf8;
    }
}

function itemDto(item: any) {
    const rawId = item?.item_id ?? item?.itemId ?? item?.id;
    const id = int64String(rawId);
    const numericId = int64Number(rawId);
    const metadata = numericId > 0 ? getItemById(numericId) : undefined;
    return {
        id,
        count: int64String(item?.count),
        name: metadata?.name || bytesToText(item?.name),
        image: numericId > 0 ? getItemImageById(numericId) : '',
        rarity: Number(metadata?.rarity) || 0,
    };
}

function serializeMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = mutationTail.then(operation, operation);
    mutationTail = result.then(() => undefined, () => undefined);
    return result;
}

/**
 * 活动目录：把服务器 `ActivityList` 的时间窗口按「同名 + 时间重叠」聚合成一行。
 *
 * 这里不再做玩法判定（`buildActivityGameplayBindings` 已随多活动裁剪一起移除）。
 * 前端 `ActivityDirectoryPage` 自己按 `detailTarget` / 活动 ID / 名称推断玩法，
 * 认不出的条目按「未实现」展示，所以后端不需要为每个活动准备 service 才能列出来。
 */
function buildActivityDirectory(windows: any[]) {
    const CHUANSHU_GROUP_IDS = ['2026122500', '2026122501'];
    // 雪乡围炉：祈愿 / 商店 / 有福同享分享 / 随机掉落，同属一个活动入口。
    const WINTER_WISH_GROUP_IDS = ['2026122200', '2026122201', '2026122202', '2026122204', '2026122205'];
    const groups: any[] = [];
    for (const window of windows) {
        const id = String(window?.id || '').trim();
        if (!id) continue;
        const placeholder = pendingContent.activities.find(entry => entry.activityIds.includes(id));
        const name = String(window?.name || '').trim() || placeholder?.name || `活动 ${id}`;
        const startTime = Number(window?.beginTime) || 0;
        const endTime = Number(window?.endTime) || 0;
        const group = groups.find((entry: any) => (
            entry.name === name
            && (entry.endTime <= 0 || startTime <= 0 || entry.endTime >= startTime)
            && (endTime <= 0 || entry.startTime <= 0 || endTime >= entry.startTime)
        ));
        if (group) {
            group.activityIds.push(id);
            group.startTime = group.startTime > 0 && startTime > 0 ? Math.min(group.startTime, startTime) : Math.max(group.startTime, startTime);
            group.endTime = Math.max(group.endTime, endTime);
            if (!group.id.endsWith('00') && id.endsWith('00')) group.id = id;
            continue;
        }
        groups.push({
            id,
            name,
            startTime,
            endTime,
            activityIds: [id],
        });
    }
    return groups.map((group: any) => {
        const isChuanshu = group.activityIds.some((id: string) => CHUANSHU_GROUP_IDS.includes(id));
        const isWinterWish = group.activityIds.some((id: string) => WINTER_WISH_GROUP_IDS.includes(id));
        return {
            ...group,
            instanceId: null,
            gameplayKey: isChuanshu ? 'chuanshu' : (isWinterWish ? 'winterwish' : null),
            gameplayKeys: isChuanshu ? ['chuanshu'] : (isWinterWish ? ['winterwish'] : []),
            // 川蜀纪行只保留战令（pass）与宠物旅行（trip），默认落在 trip。
            detailTarget: isChuanshu ? 'trip' : (isWinterWish ? 'wish' : null),
            gameplayTargets: isChuanshu ? ['trip'] : (isWinterWish ? ['wish'] : []),
        };
    });
}

async function getRanchActivityDirectorySnapshot() {
    const body = types.ActivityListRequest.encode({ game_scene_id: 2 }).finish();
    const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', body);
    const reply = types.ActivityListReply.decode(response.body);
    // all_activities 是两边共用的时间目录；牧场只展示场景 2 实际下发的活动组。
    const windows = reply.activities.flatMap((group: any) => [group, ...group.children]).map((entry: any) => ({
        id: String(entry.activity.activity_id), name: entry.activity.name,
        beginTime: int64Number(entry.activity.begin_time), endTime: int64Number(entry.activity.end_time),
    }));
    return { serverTime: getServerTimeSec(), activities: buildActivityDirectory(windows) };
}

async function getActivityDirectorySnapshot() {
    const activityWindows = await getActivityWindows();
    return {
        serverTime: getServerTimeSec(),
        activities: buildActivityDirectory(activityWindows),
    };
}

const travelService = createTravelService({
    types,
    sendMsgAsync,
    getBag,
    getBagItems,
    getServerTimeSec,
    int64String,
    int64Number,
    itemDto,
    businessError,
    serializeMutation,
    // 明信片持卡回包（GetFriendCardCounts）只有 uid，没有昵称：缺名字时回退到好友列表。
    // 好友列表自己会合并同优先级请求，这里按低优先级取，不抢巡田/活动的通道。
    getFriendList: (forceSync: boolean, priority: 'low' | 'normal') => (
        require('./friend/api').getAllFriends(forceSync, priority)
    ),
});

// 宠物游历面板（evolution `/api/activity/pet-travel`）**不在这里装配**：
// 折叠层 `activity-center/pet-travel.ts` 是进程无关的纯函数层，主进程那份
// `activity-center/pet-travel-panel.ts` 通过 worker 往返取游戏数据，只把策略存档留在本进程。
// 早先（v3.67.2）在这里 `createPetTravelService(travelService)` 让主进程直调，
// 而主进程从未 `loadProto()`、`sendMsgAsync` 又绑在 worker 的连接上，
// 于是面板整页静默拿不到数据（HTTP 200、内容为空）。

const winterWishService = createWinterWishActivityService();

module.exports = {
    buildActivityDirectory,
    getActivityDirectorySnapshot,
    getRanchActivityDirectorySnapshot,
    getWinterWishActivity: winterWishService.getWinterWishActivity,
    drawWinterWish: winterWishService.drawWinterWish,
    exchangeWinterWishGoods: winterWishService.exchangeWinterWishGoods,
    getTravelActivity: travelService.getTravelActivity,
    getTravelTrip: travelService.getTravelTrip,
    getTravelMemory: travelService.getTravelMemory,
    getTravelInvites: travelService.getTravelInvites,
    placeTravelItem: travelService.placeTravelItem,
    sendTravelInvite: travelService.sendTravelInvite,
    acceptTravelInvite: travelService.acceptTravelInvite,
    claimTravelInitialItem: travelService.claimTravelInitialItem,
    claimTravelLetter: travelService.claimTravelLetter,
    claimTravelSettle: travelService.claimTravelSettle,
    /** 行囊食物购买（TravelService.BuyGoods） */
    buyTravelFood: travelService.buyTravelFood,
    /** 明信片：碎片解锁 + 好友持卡查询（CardBookService） */
    unlockTravelCard: travelService.unlockTravelCard,
    getTravelCardHolders: travelService.getTravelCardHolders,
    /** 明信片社交：收件箱 / 赠卡 / 求卡 / 收赠卡 / 同意 / 谢绝 / 标已读 */
    getTravelCardInbox: travelService.getTravelCardInbox,
    giftTravelCard: travelService.giftTravelCard,
    requestTravelCard: travelService.requestTravelCard,
    claimTravelCardGift: travelService.claimTravelCardGift,
    agreeTravelCardRequest: travelService.agreeTravelCardRequest,
    declineTravelCardRequest: travelService.declineTravelCardRequest,
    markTravelCardsRead: travelService.markTravelCardsRead,
    /** 图鉴进度只读快照（自动化用） */
    getBookProgress: travelService.getBookProgress,
    /** 四川图鉴进度奖励（CardBookService.ClaimBookProgressReward） */
    claimBookProgressReward: travelService.claimBookProgressReward,
    withdrawTravelDog: travelService.withdrawTravelDog,
    deployTravelDog: travelService.deployTravelDog,
    getTravelMap: travelService.getTravelMap,
    getTravelDiaries: travelService.getTravelDiaries,
    getTravelPass: travelService.getTravelPass,
    claimTravelPass: travelService.claimTravelPass,
};

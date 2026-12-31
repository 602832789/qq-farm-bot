const test = require('node:test');
const assert = require('node:assert/strict');

function freshRequire(rel) {
    for (const key of Object.keys(require.cache)) {
        if (key.endsWith(rel)) delete require.cache[key];
    }
    return require(rel);
}

test('免费起始菜回收价为 0 时本地拦截且不发 RecycleDish，付费菜正常发送回收请求', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevState = network.getUserState;
    const calls = [];
    try {
        CONFIG.platform = 'wx';
        network.getUserState = () => ({ gid: 10001, globalSceneId: 1 });
        network.sendMsgAsync = async (service, method, body) => {
            calls.push({ service, method, body });
            if (method === 'RecycleDish') {
                return { body: types.RstRecycleDishReply.encode({ refund: [] }).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        const actions = require('../dist/services/restaurant/actions');
        store.applyConfigSnapshot({ knownFriendGids: [] }, { persist: false });

        // 1901001 酸辣土豆丝：buy=0 / recycle=0，服务端会返回 1000020
        await assert.rejects(
            () => actions.execute('recycleDish', { slotId: 1, dishId: 1901001, count: 5 }),
            /回收价为 0/,
        );
        assert.equal(calls.length, 0, '回收价为 0 的菜不应发起 RecycleDish');

        // 1901002 四川泡菜：buy=11 / recycle=11，正常回收
        await actions.execute('recycleDish', { slotId: 1, dishId: 1901002, count: 3 });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].method, 'RecycleDish');
        const req = types.RstRecycleDishRequest.decode(calls[0].body);
        assert.equal(Number(req.slot_id), 1);
        assert.equal(Number(req.dish_id), 1901002);
        assert.equal(Number(req.count), 3);
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getUserState = prevState;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
    }
});

test('菜品目录返回 recyclePrice / recyclable 供前端判断是否显示回收按钮', () => {
    const cfg = require('../dist/config/restaurantConfig');
    const service = require('../dist/services/restaurant/service');
    const free = service.decorateDish({ dish_id: 1901001 }, undefined, 10);
    const paid = service.decorateDish({ dish_id: 1901002 }, undefined, 10);
    assert.equal(free.recyclePrice, 0);
    assert.equal(free.recyclable, false);
    assert.equal(paid.recyclePrice, 11);
    assert.equal(paid.recyclable, true);
    assert.equal(cfg.getRestaurantDish(1901002).recycle_price, '1034:11');
});

test('QQ 开启更多好友授权后，SyncAll 推荐的 QQ 好友经校验后并入已知 GID 且不调用 GetAll', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevState = network.getUserState;
    const prevGids = store.getKnownFriendGids();
    const methods = [];
    try {
        CONFIG.platform = 'qq';
        network.getUserState = () => ({ gid: 10001, globalSceneId: 1 });
        network.sendMsgAsync = async (service, method, body) => {
            methods.push(method);
            if (method === 'GetAll') throw new Error('QQ 平台不应调用 GetAll');
            if (method === 'GetRecentVisitors') throw new Error('unexpected');
            if (method === 'SyncAll') {
                const SyncAllReplyType = types.SyncAllReply || types.SyncAllFriendsReply;
                return {
                    body: SyncAllReplyType.encode({
                        game_friends: [{ gid: 20003, name: '已有好友' }],
                        recommended_friends: [
                            { gid: 20002, name: '新授权好友', level: 12 },
                            { gid: 20004, name: '非游戏好友' },
                        ],
                    }).finish(),
                };
            }
            if (method === 'GetGameFriends') {
                const req = types.GetGameFriendsRequest.decode(body);
                const gids = (req.gids || []).map(Number);
                const rows = [];
                if (gids.includes(20002)) rows.push({ gid: 20002, name: '新授权好友', level: 12 });
                if (gids.includes(20003)) rows.push({ gid: 20003, name: '已有好友' });
                return { body: types.GetAllFriendsReply.encode({ game_friends: rows }).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };

        store.applyConfigSnapshot({ knownFriendGids: [] }, { persist: false });
        delete require.cache[require.resolve('../dist/services/friend/gid-manager')];
        const gidManager = require('../dist/services/friend/gid-manager');
        const added = await gidManager.discoverQqFriendsFromSyncAll();
        assert.deepEqual(added.sort(), [20002, 20003], '只并入能通过 GetGameFriends 校验的好友');
        assert.deepEqual(store.getKnownFriendGids().slice().sort(), [20002, 20003]);
        assert.ok(methods.includes('GetGameFriends'));
        assert.ok(!methods.includes('GetAll'));

        // 二次调用不应重复处理已存在的 GID
        const addedAgain = await gidManager.discoverQqFriendsFromSyncAll();
        assert.deepEqual(addedAgain, []);
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getUserState = prevState;
        store.applyConfigSnapshot({ knownFriendGids: prevGids }, { persist: false });
        delete require.cache[require.resolve('../dist/services/friend/gid-manager')];
    }
});

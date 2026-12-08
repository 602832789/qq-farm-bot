require('./helpers/isolate-data');

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * 官方资源热同步的离线判据：不碰网络，只钉住「能承诺」的部分。
 * 真正的下载路径要连官方 CDN，不适合进单测。
 */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sync-'));
process.env.FARM_DATA_DIR = dataDir;

const sync = require('../dist/services/game-resource-sync');
const runtimePaths = require('../dist/config/runtime-paths');

test('只允许访问官方 CDN 域名', () => {
    assert.doesNotThrow(() => sync.assertAllowedCdnUrl('https://cdn-resource.nqf.qq.com/release/'));
    assert.throws(() => sync.assertAllowedCdnUrl('https://evil.example.com/release/'), /不允许的 CDN 域名/);
    assert.throws(() => sync.assertAllowedCdnUrl('http://cdn-resource.nqf.qq.com/release/'), /必须使用 HTTPS/);
    assert.throws(() => sync.assertAllowedCdnUrl('not a url'), /无效的 CDN 地址/);
});

test('settings.json 解析出 server 与 bundle 版本', () => {
    const parsed = sync.parseSettingsPayload({
        assets: {
            server: 'https://cdn-resource.nqf.qq.com/release/',
            bundleVers: { mainscene: 'f7b25', mcRes: 'c3770', audio: '03b3c' },
        },
    });
    assert.equal(parsed.server, 'https://cdn-resource.nqf.qq.com/release/');
    assert.deepEqual(parsed.bundleVers, { mainscene: 'f7b25', mcRes: 'c3770', audio: '03b3c' });
    // 只挑资源包，音频等非资源包不该进同步队列
    assert.deepEqual(parsed.remoteBundles.map(b => b.name).sort(), ['mainscene', 'mcRes']);
});

test('settings.json 缺 server 或版本表时明确报错', () => {
    assert.throws(() => sync.parseSettingsPayload({}), /settings/);
    assert.throws(() => sync.parseSettingsPayload({ assets: { server: 'https://cdn-resource.nqf.qq.com/release/' } }), /版本|bundle/i);
});

test('PNG 校验认尺寸、拒非图片', () => {
    // 1x1 透明 PNG
    const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
    );
    const info = sync.validatePng(png);
    assert.equal(info.width, 1);
    assert.equal(info.height, 1);
    assert.throws(() => sync.validatePng(Buffer.from('not a png')), /PNG|png|图片/);
});

test('恢复内置配置会把覆盖层整目录删掉并触发重载', async () => {
    const overlayDir = runtimePaths.getGameConfigOverlayDir();
    fs.mkdirSync(path.join(overlayDir, 'ranch'), { recursive: true });
    fs.writeFileSync(path.join(overlayDir, 'ItemInfo.json'), '[]');
    fs.writeFileSync(path.join(overlayDir, 'ranch', 'MCItemInfo.json'), '[]');

    let reloaded = 0;
    const result = await sync.resetGameResourceOverlay({
        reloadAllGameConfigs: async () => {
            reloaded += 1;
            return { reloadedWorkers: 2, totalWorkers: 2 };
        },
    });

    assert.equal(fs.existsSync(overlayDir), false, '覆盖层目录必须被删掉');
    assert.equal(reloaded, 1, '删完必须触发一次热重载');
    assert.equal(result.reload.reloadedWorkers, 2);
    assert.equal(result.status.hasOverlay, false);
});

test('状态接口在无覆盖层时给出可用的空壳', () => {
    const status = sync.getGameResourceSyncStatus();
    assert.equal(status.hasOverlay, false);
    assert.equal(status.overlayFiles.configs, 0);
    assert.equal(typeof status.activeCounts.plants, 'number');
    assert.ok(status.activeCounts.plants > 0, '内置配置本来就有作物，统计不该是 0');
    assert.equal(status.job, null);
});

test('清理临时数据目录', () => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(dataDir), false);
});

// ---------- 降级守卫：旧客户端表不许覆盖内置表 ----------
// 2026-12-08 实测：本机残留旧版微信缓存（v73），同步回来的 Plant 只有 274 条，
// 内置 1.18.0.6 是 346 条。整份覆盖会抹掉红薯 1020307 等 72 种作物，
// 农场页随即认不出这些作物、以薯换福的领种子/卖薯也跟着受影响。

test('下发结果比内置表少行时判为降级', () => {
    const builtin = [
        { id: 1, name: '小麦' },
        { id: 2, name: '红薯' },
        { id: 3, name: '玉米' },
    ];
    const nextRows = [
        { id: 1, name: '小麦' },
        { id: 3, name: '玉米（改名）' },
    ];
    const missing = sync.diffMissingRows(builtin, nextRows);
    assert.equal(missing.length, 1, '只丢了 id=2 一行');
    assert.equal(missing[0].name, '红薯');
});

test('下发结果与内置表行集一致时不算降级（改名不算丢行）', () => {
    const builtin = [{ id: 1, name: '小麦' }, { id: 2, name: '红薯' }];
    const nextRows = [{ id: 1, name: '小麦·新' }, { id: 2, name: '红薯' }];
    assert.equal(sync.diffMissingRows(builtin, nextRows).length, 0);
});

test('下发结果多出行时不算降级', () => {
    const builtin = [{ id: 1, name: '小麦' }];
    const nextRows = [{ id: 1, name: '小麦' }, { id: 9, name: '新作物' }];
    assert.equal(sync.diffMissingRows(builtin, nextRows).length, 0);
});

test('没有稳定主键的表不参与降级判定，避免把改值误判成丢行', () => {
    // RoleLevel 是 {level, exp}：level 稳定，能判；这里测的是真正没主键的形状
    const builtin = [{ name: '无主键甲', value: 1 }, { name: '无主键乙', value: 2 }];
    const nextRows = [{ name: '无主键甲', value: 99 }];
    assert.deepEqual(sync.diffMissingRows(builtin, nextRows), [], '无主键时一律不拦，宁可放过也不误封');
});

test('level 作主键的表同样受保护（RoleLevel 少了等级会被拦下）', () => {
    const builtin = [{ level: 1, exp: 0 }, { level: 2, exp: 100 }, { level: 3, exp: 300 }];
    const nextRows = [{ level: 1, exp: 0 }, { level: 2, exp: 100 }];
    const missing = sync.diffMissingRows(builtin, nextRows);
    assert.equal(missing.length, 1);
    assert.equal(missing[0].level, 3);
});

test('点开头的内部文件不计入配置份数', async () => {
    const overlayDir = runtimePaths.getGameConfigOverlayDir();
    fs.mkdirSync(overlayDir, { recursive: true });
    fs.writeFileSync(path.join(overlayDir, '.sync-state.json'), '{"syncedAt":1}');
    fs.writeFileSync(path.join(overlayDir, 'Plant.json'), '[]');

    const status = sync.getGameResourceSyncStatus();
    assert.equal(status.overlayFiles.configs, 1, '.sync-state.json 不该被算成一份配置');
    assert.equal(status.hasOverlay, true);

    fs.rmSync(overlayDir, { recursive: true, force: true });
});

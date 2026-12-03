require('./helpers/isolate-data');

/**
 * SPA fallback 不能把静态资源请求回落成 index.html。
 *
 * 背景（上游 2026-12-02 的生产事故，本地同样成立）：
 * 首页白屏的真实成因不是「dist 目录不存在」——那种情况本地会明确返回
 * `web build not found`。真正难查的是**目录在、但某个带 hash 的 chunk 缺失**：
 *
 *   1. `express.static(webDist)` 找不到 `/assets/Settings-abc123.js`，交给 next()；
 *   2. 落到 `app.get('*')` 的 SPA 兜底，返回 `index.html`；
 *   3. 浏览器收到的 Content-Type 是 `text/html`，严格 MIME 检查直接拒绝执行：
 *        Failed to load module script: Expected a JavaScript module script
 *        but the server responded with a media type of "text/html"
 *   4. 界面一片空白，服务端日志里一条错误都没有。
 *
 * 上游的解法是「把 dist 入库」（295 个文件 / 46.8 MB）。本地不采用——三条启动路径
 * 各自保证构建（start.sh 输出缺失即构建、Dockerfile 镜像内 RUN pnpm -C web build、
 * 在线更新走 docker compose up -d --build）。这里改为治根因：静态资源后缀缺失时
 * 直接 404，让浏览器得到一个能看懂的错误，而不是 MIME 报错白屏。
 *
 * 关键是不能矫枉过正：`/settings`、`/friends` 这类前端路由没有扩展名，必须继续
 * 回落 index.html，否则刷新子页面就 404。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/** 取出 SPA fallback 那一段源码，避免断言命中文件里其它地方的相似写法。 */
function spaFallbackSource() {
    const index = read('src/controllers/admin/index.ts');
    const start = index.indexOf("// SPA fallback");
    assert.ok(start > 0, '找不到 SPA fallback 段');
    const end = index.indexOf('统一错误出口', start);
    assert.ok(end > start, '找不到 SPA fallback 的结束边界');
    return index.slice(start, end);
}

test('静态资源缺失时返回 404，不回落 index.html', () => {
    const src = spaFallbackSource();

    assert.match(src, /STATIC_ASSET_EXTS/, '必须按后缀白名单判断，而不是一律 404');
    assert.match(
        src,
        /res\.status\(404\)\.type\('text\/plain'\)\.send\(`static asset not found/,
        '静态资源缺失要显式 404 + text/plain，让浏览器报「文件不存在」而不是 MIME 错误',
    );

    // 拦截必须发生在 sendFile(index.html) 之前，否则先回落就永远走不到 404。
    const guardAt = src.indexOf('STATIC_ASSET_EXTS.has');
    const sendFileAt = src.indexOf('res.sendFile(');
    assert.ok(guardAt > 0, '缺少后缀判断');
    assert.ok(sendFileAt > guardAt, '静态资源判断必须早于回落 index.html');
});

test('前端路由（无扩展名）仍然回落 index.html', () => {
    const src = spaFallbackSource();

    // 只对「有扩展名且在白名单里」的路径拦截：`/settings` 这类没有扩展名，
    // path.extname 返回空串，会跳过拦截继续走 sendFile。
    assert.match(src, /const staticExt = path\.extname\(req\.path\)\.toLowerCase\(\);/, '必须用 extname 取值');
    assert.match(src, /if \(staticExt && STATIC_ASSET_EXTS\.has\(staticExt\)\)/, '无扩展名不能被拦');
    assert.match(src, /res\.sendFile\(path\.join\(webDist, 'index\.html'\)\);/, '前端路由仍要回落 index.html');
});

test('静态资源白名单只收会被 MIME 严格校验的后缀', () => {
    const index = read('src/controllers/admin/index.ts');
    const start = index.indexOf('const STATIC_ASSET_EXTS = new Set([');
    assert.ok(start > 0, '找不到 STATIC_ASSET_EXTS 定义');
    const end = index.indexOf(']);', start);
    const block = index.slice(start, end);

    for (const ext of ['.js', '.mjs', '.cjs', '.css', '.map', '.json', '.wasm']) {
        assert.ok(block.includes(`'${ext}'`), `${ext} 必须被拦（拿错 MIME 会直接报错）`);
    }
    // 图片 / 字体不拦：它们回落成 html 顶多显示不出来，不会白屏，
    // 拦了反而可能误伤「前端路由名恰好带点」的边缘情况。
    for (const ext of ['.png', '.jpg', '.svg', '.woff2']) {
        assert.ok(!block.includes(`'${ext}'`), `${ext} 不该拦（不造成白屏，拦了容易误伤）`);
    }
});

test('dist 目录整体缺失时给出可执行的提示', () => {
    const src = spaFallbackSource();
    assert.match(src, /web build not found\. Please build the web project\./, '缺目录时要提示去构建，而不是静默空白');
});

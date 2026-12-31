<div align="center">

<img src="web/public/icon.png" width="72" alt="QQ Farm Bot 项目图标">

# QQ Farm Bot

**把农活、养殖与餐厅经营交给小帮手，给每一次丰收留点期待。**

农场 · 牧场 · 餐厅 三空间统一管理 · 全流程自动化 · 图鉴与活动 · Web 控制面板

<p align="center">
  <a href="https://602832789.github.io/qq-farm-bot/">
    <img src="docs/images/current/preview-cover-glass.jpg" alt="点击进入 QQ Farm Bot 在线交互预览" width="100%">
  </a>
</p>

<kbd>🌱 Node.js 22.12+</kbd> &nbsp; <kbd>📦 pnpm 10</kbd> &nbsp; <kbd>💚 Vue 3</kbd> &nbsp; <kbd>🐳 Docker Compose</kbd>

<br><br>
<img src="docs/images/star-farm.png" width="320" alt="农场主题插画：绿植环绕的小屋与庭院">

<p align="center">
<a href="#功能">🌾&nbsp;能做什么</a>&nbsp;· <a href="#ai安装">🤖&nbsp;AI&nbsp;安装</a>&nbsp;· <a href="#源码部署">🚜&nbsp;源码部署</a>&nbsp;· <a href="#docker-部署">🐳&nbsp;Docker&nbsp;部署</a><br>
<a href="#账号登录">🔑&nbsp;账号登录</a>&nbsp;· <a href="#命令">🛠️&nbsp;常用命令</a>&nbsp;· <a href="#数据">🧺&nbsp;数据备份</a><br>
<a href="#文档">📖&nbsp;使用文档</a>&nbsp;· <a href="#赞助支持">❤️&nbsp;赞助支持</a>
</p>

</div>

> [!WARNING]
> 本项目仅供学习和研究。自动化操作可能违反游戏服务条款，账号限制、数据丢失等风险由使用者自行承担。请勿用于商业运营或破坏游戏公平性。

> [!IMPORTANT]
> 默认管理员 `admin` / `admin`，面板端口 `3007`。首次登录须在**运行服务的本机**设置新密码，远程/局域网访问会被直接拒绝；也可在启动前用 `FARM_ADMIN_INITIAL_PASSWORD` 预设密码。请勿把未加防护的面板暴露到公网。

TypeScript 后端直连游戏 WebSocket 与 Protobuf，Vue 3 单页面板兼顾桌面与移动端。账号、策略、日志与数据全部保存在本机，不依赖第三方托管。

<a name="功能"></a>

## 🌾 能做什么

<table>
<tr>
<td align="center" width="33%">
<img src="docs/images/readme-icons/farm.png" height="64" alt="农场农活图标">
<br><br><b>🌱 农场农活</b>
<p>收获、种植、浇水、除草、除虫<br>自动施肥、批量操作与多种种植策略</p>
</td>
<td align="center" width="33%">
<img src="docs/images/readme-icons/ranch.png" height="64" alt="牧场养殖图标">
<br><br><b>🐮 牧场养殖</b>
<p>喂养、生产、收获与清理动物<br>罐头牧草管理、好友偷取、闪耀装扮</p>
</td>
<td align="center" width="33%">
<img src="docs/images/readme-icons/restaurant.png" height="64" alt="餐厅经营图标">
<br><br><b>🍽️ 餐厅经营</b>
<p>上菜结账、补货、研发与偷师<br>16 项自动化与 2.5D 可视化房间布置</p>
</td>
</tr>
</table>

- 🤝 **好友与宠物**：自动拜访、帮忙偷菜，支持黑名单与安静时段；宠物守护、喂养与旅行。
- ⚙️ **控制面板**：三个平级空间，Socket.IO 实时状态，桌面与移动端均已适配。

活动与玩法随游戏更新，部分仅提供只读展示，可操作范围以面板为准。

<a name="ai安装"></a>

## 🤖 让 AI 帮你安装

把下面这段发给能操作终端的 AI 助手（Claude Code、Codex、Cursor、WorkBuddy 等）：

```text
请帮我安装 GitHub 项目 602832789/qq-farm-bot。
按 README 的「部署」章节执行：检查 Node.js ≥ 22.12 与 pnpm 10，
依次运行 pnpm install、pnpm build:web，再用 bash ./start.sh 后台启动，
确认 3007 端口监听且日志无报错。
完成后告诉我访问地址、停止方式（bash ./stop.sh）与数据目录。
注意：不要删除根目录 .npmrc（node-linker=hoisted），否则 tsc 会因 TS2742 构建失败。
首次登录用 admin / admin，改密码须在运行服务的本机完成。
```

<a name="部署"></a>

<a name="源码部署"></a>

## 🚜 源码部署

需要 Node.js 22.12+、Git 和 pnpm `10.30.2`。

```bash
git clone https://github.com/602832789/qq-farm-bot.git
cd qq-farm-bot
corepack enable && corepack prepare pnpm@10.30.2 --activate
pnpm install && pnpm build:web
pnpm dev:core
```

访问 `http://localhost:3007` 登录。日常建议用 `bash ./start.sh` 后台常驻（自动装依赖、构建并守护），`bash ./stop.sh` 停止，`bash ./update.sh` 更新，`bash ./status.sh` 查状态。

> [!TIP]
> 保留根目录 `.npmrc` 的 `node-linker=hoisted`。删除后 `tsc` 会因 TS2742 无法推断 Express 类型而中断构建。

<a name="docker-部署"></a>

## 🐳 Docker 部署

需要 Git 与 Docker Compose。

```bash
git clone https://github.com/602832789/qq-farm-bot.git
cd qq-farm-bot
docker compose up -d
```

默认拉取预构建镜像，无需本地编译；要从源码构建改用 `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`。

镜像仓库：[Docker Hub](https://hub.docker.com/r/602832789/qq-farm-bot)（默认） · [GitHub Container Registry](https://github.com/602832789/qq-farm-bot/pkgs/container/qq-farm-bot)，可用 `FARM_IMAGE` 切换。

| 项目 | 位置 |
| --- | --- |
| 面板 | `http://localhost:3007`，端口由 `.env` 的 `PORT` 控制（可 `cp .env.example .env` 后修改，不建默认 3007） |
| 数据 / 日志 | 命名卷 `qq-farm-bot-data` / `qq-farm-bot-logs` |

`docker compose down` 不会删除命名卷；加 `-v` 会连账号数据一起删，请勿使用。NapCat（QQ 扫码）默认不启动，需时加 `--profile napcat`。

**免装 Node.js**：从 [Releases](https://github.com/602832789/qq-farm-bot/releases) 下载二进制包，或 `pnpm package:release` 自行构建。

<a name="账号登录"></a>

## 🔑 账号登录

1. 用 `admin` / `admin` 登录，首次在本机设置新密码。
2. 「添加账号」选择登录方式，配置种植、自动化与好友策略。
3. 启动账号，在概览页确认连接状态与实时日志。

| 方式 | 说明 |
| --- | --- |
| 微信扫码授权 | 选「应用宝 / 手游助手 / 电脑管家」任一通道扫码，自动重连，无需自建扫码服务 |
| 输入 Code | 填游戏 Code，或粘贴含 Code 的 WebSocket 地址 |
| QQ 扫码 | 需在「系统设置 → QQ 扫码登录」启用 NapCat 容器或外接网关 |

<a name="命令"></a>

## 🛠️ 常用命令

| 命令 | 用途 |
| --- | --- |
| `bash ./start.sh` | 装依赖、构建并后台常驻启动（推荐） |
| `bash ./stop.sh` | 停止服务 |
| `bash ./update.sh` | 拉取更新、重建并重启 |
| `bash ./status.sh` | 查看服务与端口状态 |
| `pnpm dev:core` | 启动后端（需先构建前端） |
| `pnpm dev` | 构建前端后启动后端 |
| `pnpm dev:web` | 前端开发服务器 |
| `pnpm lint` / `pnpm typecheck:web` | 代码检查 / 前端类型检查 |

更多构建与打包脚本见 `package.json`。

<a name="数据"></a>

## 🧺 数据备份

| 运行方式 | 数据位置 |
| --- | --- |
| 源码运行 | `core/data/` |
| 二进制运行 | 可执行文件同级 `data/` |
| Docker | `qq-farm-bot-data` 命名卷 |

升级或迁移前先停服，备份整个数据目录或命名卷；不要把数据目录、`.env`、日志或密钥提交到仓库。

<a name="文档"></a>

## 📖 使用文档

- [更新记录](docs/CHANGELOG.md) —— 按日期的功能迭代与问题修复
- [功能说明](docs/features.md) —— 三大空间全貌与功能概览
- [部署与升级](docs/deployment.md) —— 部署、Windows 图形化启动器与升级
- [面板配置](docs/settings.md) —— 设置项、自动化开关与默认值
- [使用限制与验证范围](docs/feature-expansion.md) —— 各功能可用边界与已知限制
- [开发参考](docs/development.md) —— 技术栈、版本规则与项目结构
- [工具脚本](docs/tools.md) —— 工具、打包与备份命令
- [项目文档索引](docs/README.md) —— 全部文档总入口
- [网络并发模型](docs/network-concurrency.md) —— 请求班次与优先级分层
- [商城与购买](docs/shop-protocols.md) —— 神秘商人、游戏商城与购买协议
- [宠物协议](docs/pet-protocols.md) —— 宠物相关协议资料
- [好友宠物缓存](docs/friend-pet-cache.md) —— 缓存结构与每日同步机制

<a name="sponsor"></a>
<a name="赞助支持"></a>

<h2 align="center">❤️ 赞助支持</h2>

<p align="center">
  <strong>🌾 如果它帮你省下了打理农场、牧场与餐厅的时间，欢迎请我喝杯咖啡 ☕</strong>
</p>

<p align="center">你的支持会用在后续的开发、测试和维护上。</p>

<p align="center">
  <a href="docs/images/sponsor-wechat.png"><img src="docs/images/sponsor-wechat.png" alt="微信赞赏二维码" width="140"></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="docs/images/sponsor-alipay.png"><img src="docs/images/sponsor-alipay.png" alt="支付宝赞赏二维码" width="140"></a>
</p>

<p align="center">也感谢每一位点 Star、反馈问题、分享使用体验的朋友。</p>

---

<div align="center">

<img src="core/src/gameConfig/seed_images_named/1001_金币_golds.png" height="44" alt="金币图标"> &nbsp;
<img src="core/src/gameConfig/seed_images_named/10001_收获_icon_harvest.png" height="44" alt="收获图标"> &nbsp;
<img src="core/src/gameConfig/seed_images_named/41435.png" height="44" alt="作物果实图标">

**一块小田，一方牧场，一间餐厅。🌿**

感谢所有开源项目与参与反馈的使用者。如果觉得有用，欢迎点一个 Star。

</div>
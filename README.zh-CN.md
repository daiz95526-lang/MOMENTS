<div align="center">

# MOMENTS. 此刻

**把散落在手机与硬盘里的照片，变成一座属于你自己的摄影艺术馆、离线 3D 地球、人生时光长卷与私人电影放映厅。**

*完全开源免费 · 运行在自己的电脑上 · 无需云服务器、域名或会员订阅*

> [English](./README.md) · [**简体中文**](./README.zh-CN.md) · [**零基础 Windows 完整图文教程**](./docs/BEGINNER-GUIDE.zh-CN.md) · [**立即免费在线体验**](https://moments-public.pages.dev)

[真实界面一览](#真实界面一览) · [快速开始](#快速开始) · [文档导航](#文档导航) · [技术与安全架构](#技术与安全架构) · [素材署名与许可](./CREDITS.md)

</div>

<p align="center">
  <img src="./docs/assets/00-launch-cover.webp" alt="MOMENTS. 此刻 — 地球与胶片环主视觉封面" width="100%" />
</p>

### 选择你的开始方式

- **① 先逛逛 · 立即在线体验（免注册、免安装）：** 👉 [**打开在线公开体验版**](https://moments-public.pages.dev) — 立刻体验首页光场、艺术画墙、时光长卷、离线 3D 地球与私人放映厅。*（公开体验版仅使用示例摄影，不用于保存你的私人照片。）*
- **② 放自己的照片 · 零基础本地运行（推荐普通用户）：** 👉 [**零基础 Windows 完整图文教程（不会编程也能装）**](./docs/BEGINNER-GUIDE.zh-CN.md) — **不需要买云服务器，不需要买域名，也不需要付费。** 跟着 12 步图文教程，10 分钟在自己电脑上建好私人空间。
- **③ 高级自托管 · Docker / Linux 服务器：** 👉 [**服务器与 Docker 部署指南**](./docs/DEPLOYMENT.md) ｜ [**环境变量与安全配置**](./docs/CONFIGURATION.md) — 支持 Docker Compose、自有域名自动 HTTPS 与目录挂载。

> 如果 MOMENTS 打动了你，欢迎在页面右上角顺手点一颗 ⭐ **Star** 让更多人看到它*（完全自愿，不点 Star 也可以完整使用全部功能）*。

---

## 官方宣传片（36 秒）

https://github.com/user-attachments/assets/8129884e-1d9f-473e-b875-0b34a6f884fb

<sub><em>《留住那天的光》· One Orbit（36 秒，1080p60 网页版）</em> — 本宣传片作为独立影音作品以 <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> 许可发布（与采用 Apache-2.0 的项目源码相互独立）。完整摄影素材、NASA / Solar System Scope 地球纹理与原创配乐署名见 <a href="./CREDITS.md#7-official-launch-film-one-orbit--留住那天的光-36s">CREDITS.md</a> 及 <a href="https://moments-public.pages.dev/credits.html">Public Edition 署名页</a>。</sub>

---

## MOMENTS 是什么，和普通相册有什么不同？

大多数云相册和网盘围绕「容量焦虑」与「密密麻麻的缩略图网格」设计。**MOMENTS. 此刻** 想做的则是另一件事：**当你多年后重新打开生命里真正重要的照片，它们值得一座安静、体面、完全属于你自己的空间。**

- **像逛美术馆一样看自己的照片（首页 & 探索）** — 系统会依据每张照片的光影自动渲染柔和的环境光场，支持无裁剪画墙、3D 记忆空间与高清连续放大。
- **一颗完全离线的 3D 地球（足迹）** — 在地球上旋转缩放，看清自己去过的每一座城市；点击城市光点即可直接进入当地回忆，断网也能流畅运行，不依赖任何第三方在线地图。
- **诚实记录时间的生命长卷（时光）** — 在「人生全貌 → 年度轨道 → 事件长卷 → 单张照片」之间自由穿梭；没有确切拍摄日期的老照片会被诚实保留，绝不强行编造日期。
- **关灯看一场自己的电影（回忆 · 私人放映厅）** — 一键「熄灯放映」，把一次旅行或一段日常变成带节奏镜头与原创配乐的四幕私人放映，也支持上传你自己的 MP3 / WAV 背景音乐。
- **零月费、原图无损、完全私密** — 运行在你自己的电脑硬盘上，无需租服务器或买域名；原图按原字节只读保存在代码之外的独立文件夹，首次打开时由你自己设置私人访问密码。

---

## 真实界面一览

<p align="center">
  <img src="./docs/assets/01-home-hero.webp" alt="MOMENTS. 此刻 — 首页光圈序章" width="100%" />
  <br />
  <sub><strong>首页 · 光圈序章</strong> — 全屏影像叙事与随照片实时呼应的动态环境光场</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/03-places-earth.webp" alt="足迹 — 离线三维地球空间探索" width="100%" />
      <p align="center"><strong>足迹 · 离线三维地球</strong><br /><sub>离线 8K 全球 + 东亚超清卫星纹理、立体云层与城市记忆卡片</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/05-memories-cinema.webp" alt="回忆 — 私人电影收藏馆" width="100%" />
      <p align="center"><strong>回忆 · 私人电影收藏馆</strong><br /><sub>三种放映画幅预设、胶片记忆卷轴与内置原创配乐</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/02-explore-gallery.webp" alt="探索 — 策展摄影艺术馆" width="100%" />
      <p align="center"><strong>探索 · 策展摄影艺术馆</strong><br /><sub>动态环境光场、无裁剪主墙精选、3D 记忆空间与高清灯箱</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/04-timeline-zoom.webp" alt="时光 — 人生坐标长卷" width="100%" />
      <p align="center"><strong>时光 · 人生坐标长卷</strong><br /><sub>年 / 月 / 事件 / 照片四级时间缩放，诚实区分未标日期记忆</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./docs/assets/05b-cinema-player.webp" alt="Memory Cinema — 四幕私人放映厅" width="92%" />
  <br />
  <sub><strong>Memory Cinema 私人放映厅</strong> — 配乐节拍同步、主题画幅即时切换与自由镜头节奏</sub>
</p>

---

## 快速开始

在本地完整运行 MOMENTS **无需购买域名、云服务器或任何付费服务**。

### 方式一：Windows 普通用户本地运行（零基础首选，无需 Docker）

> **如果你没有编程经验、不确定怎么解压和打开终端：**  
> 请直接阅读一步一图的 [**零基础 Windows 完整中文图文教程**](./docs/BEGINNER-GUIDE.zh-CN.md)（含下载 ZIP、安装 Node.js 24 LTS、导入照片、创建回忆、日常重启与常见问题排查）。

如果你已经熟悉终端操作（环境要求：**Node.js `^22.13.0 || >=24.0.0`**，**推荐经实测的 Node.js 24 LTS**；**npm `>= 10.0.0`**）：

1. 下载最新源码压缩包 [**`main.zip`**](https://github.com/daiz95526-lang/MOMENTS/archive/refs/heads/main.zip) 并解压（或使用 `git clone`）。
2. 在包含 `package.json` 的项目根目录打开 PowerShell，依次运行：

```powershell
# 首次安装依赖与构建私人版（使用 npm.cmd 可安全避免 PowerShell 默认执行策略报错）
npm.cmd ci
npm.cmd run build:api

# 启动本地私人服务（默认自动在同级 ../MOMENTS-Data 目录保存你的照片与数据库，不依赖 D 盘）
npm.cmd run start:local
```

3. 浏览器打开 **`http://127.0.0.1:4173`**，在首次初始化页面设置你自己的私人密码（无默认共享密码），再点击右上角 **`+`** 或进入 **`/studio`** 导入照片并创建第一条回忆。
4. **以后日常重新打开：** 只需在项目目录打开终端运行 `npm.cmd run start:local` 即可，无需重复安装与构建。

> **本地零配置预览公开示例版（无需后端）：** `npm.cmd ci` 后运行 `npm.cmd run dev` → 打开 `http://127.0.0.1:5173`。

### 方式二：Docker Compose（推荐给熟悉容器与服务器的自托管用户）

环境要求：Docker Engine / Docker Desktop 与 Docker Compose v2（使用 overlay 配置时需 `>= 2.24.4`）。

```bash
git clone https://github.com/daiz95526-lang/MOMENTS.git
cd MOMENTS
docker compose up -d --build
```

浏览器打开 **`https://localhost:8443`**（本地首次访问请信任 Caddy 本地自签名证书）完成所有者初始化。  
本地同时运行隔离静态演示版：`docker compose --profile demo up -d --build` → `https://localhost:8444`。

> **公网服务器安全提醒：** 如部署到公网域名或云主机，请务必先在受保护环境下（例如通过 SSH 运行 `./deploy/moments-set-password.sh`）完成所有者密码初始化，再对外开放 443 端口，避免未初始化实例被他人抢先接管。详情见 [部署指南](./docs/DEPLOYMENT.md)。

---

## 文档导航

| 文档 | 适合人群与内容说明 |
| --- | --- |
| [**零基础 Windows 完整图文教程**](./docs/BEGINNER-GUIDE.zh-CN.md) | **普通观众首选：** 从下载解压、安装 Node.js 24 LTS、导入照片、创建回忆到日常开关、备份与中文故障排查 |
| [快速入门 (Quick Start · EN)](./docs/QUICKSTART.md) | Windows / Linux / macOS 与 Docker Compose 四种运行模式速查 |
| [部署指南 (Deployment · EN)](./docs/DEPLOYMENT.md) | 本地 Docker、自有域名自动 HTTPS、宿主机目录挂载、原生服务器与静态演示站导出 |
| [使用指南 (User Guide · EN)](./docs/USER-GUIDE.md) | 首页、探索、时光、足迹、Memory Cinema、全局光场/画质与 Studio 全功能说明 |
| [数据、备份与恢复 (Data & Backups · EN)](./docs/DATA-AND-BACKUPS.md) | 本地文件结构、Docker 数据卷保护、Manifest v2 一致性备份、隔离恢复与安全升级 |
| [配置说明 (Configuration · EN)](./docs/CONFIGURATION.md) | 完整环境变量清单、默认安全策略与公网部署检查表 |
| [技术架构 (Architecture · EN)](./docs/ARCHITECTURE.md) | 双模式构建隔离、单源媒体 URL 契约、统一加载调度器与离线 3D 地球 LOD 引擎 |
| [已知限制与兼容性 (Known Limitations · EN)](./docs/KNOWN-LIMITATIONS.md) | 跨浏览器/GPU 兼容现状与已验证边界的诚实说明 |
| [常见问题 (FAQ · EN)](./docs/FAQ.md) | 英文常见问题解答（中文故障排查请直接看[零基础教程底部](./docs/BEGINNER-GUIDE.zh-CN.md#常见问题与故障排查)） |
| [贡献指南](./CONTRIBUTING.md) · [安全策略](./SECURITY.md) | 本地开发门禁、架构红线与安全漏洞负责任披露方式 |

---

## 技术与安全架构

面向希望深入了解 MOMENTS 工程实现与安全设计的开发者与自托管用户：

### 隐私、安全与数据主权

- **代码与私人数据物理隔离** — 后端启动时强制校验 `MOMENTS_DATA_DIR` 必须位于代码仓库之外，从源头杜绝私人照片或数据库被误提交到 Git。
- **零共用默认密码与 Argon2id 鉴权** — 不预置任何默认密码或共享密钥；首次启动通过网页初始化门禁或 `npm run set-password` 设置独立密码，默认 `private_only` 访问隔离与 `HttpOnly` 会话 Cookie。
- **私人媒体严防残留缓存** — 所有私人媒体均返回 `Cache-Control: private, no-store` 与 `Vary: Cookie`；前端仅在当前标签页易失性内存中复用 Blob URL，退出、跨标签页撤权、BFCache 恢复或收到 `401` 时立即销毁。
- **100% 离线运行、零遥测** — 基于 Three.js 与自定义 GLSL 着色器的 3D 地球（2K 首显渐进升级至 8K 全球瓦片与东亚 21K 等效区域超清 + 4K 独立云层）、离线地名库、本地字体子集与 3 首 CC0 原创配乐（配合本地离线 DSP 节拍分析）全部随包内置。
- **原图无损与可验证备份** — 原图（JPEG / PNG / WebP / HEIC）按原字节保存并记录 SHA-256；Manifest v2 在线备份生成 SQLite 一致性快照并支持非破坏性隔离恢复（`npm run restore:verify` / `npm run restore:apply`）。

### 技术栈

| 层级 | 核心技术 |
| --- | --- |
| **前端** | React 19、TypeScript 5.8、Vite 6、React Router 7、TanStack Query 5、Three.js（自定义 GLSL）、GSAP 3、PhotoSwipe 5、Lucide |
| **后端与存储** | Node.js `^22.13.0 \|\| >=24.0.0`（CI 实测 **Node 24 LTS**）、Hono、SQLite（`better-sqlite3`，WAL + FTS5）、Drizzle ORM、Sharp、ExifTool、`heic-convert`、Argon2id |
| **容器与代理** | 多阶段 Docker（CI 实测 `linux/amd64`；含 `linux/arm64` 构建路径及 WASM HEIC 回退，未在 CI 实测）、Caddy 2.11（非 root UID 1000、只读根文件系统、`cap_drop: ALL`） |
| **工程门禁** | Vitest 3、ESLint 10（含自定义 AST 媒体 URL 契约规则）、Prettier、GitHub Actions CI |

---

## 许可证与第三方素材署名

- **本项目源码许可证：** MOMENTS. 此刻 原创源代码采用 **[Apache License, Version 2.0](./LICENSE)** 许可（`Copyright 2026 daiz95526-lang`），附带标准 [`NOTICE`](./NOTICE) 声明文件。
- **第三方素材、宣传片与软件依赖（不归入 Apache-2.0）：** 第三方媒体资产、主视觉封面（`docs/assets/00-launch-cover.webp`）、36 秒官方宣传片（作为独立影音作品采用 **[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)** 许可）、字体与外部运行依赖均严格保留各自原始许可证，**不会**被重新授权为 Apache-2.0——包括公开示意摄影（Wikimedia Commons CC0 / Public Domain / CC BY / CC BY-SA）、三维地球卫星纹理（NASA Visible Earth / Black Marble Public Domain & Solar System Scope CC BY 4.0）、内置放映厅原创合成音轨（CC0 1.0 Universal）、字体子集（SIL OFL 1.1）及通过 npm 安装的运行期软件依赖（特别包含非 OSI 的 **GSAP** Webflow Standard "No Charge" 许可与动态 LGPL-3.0 图像编解码库）。本仓库仅分发源码及经许可审计的公开资产，不发布预构建 Docker 镜像或捆绑第三方依赖的二进制安装包。完整可追溯清单详见 [`CREDITS.md`](./CREDITS.md) 与 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。

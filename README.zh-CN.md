<div align="center">

# MOMENTS. 此刻

**一个长期保存、策展、探索并重新体验人生记忆的自托管数字空间——连接摄影、时光、三维地球与私人放映厅。**

[English](./README.md) · [简体中文](./README.zh-CN.md)

[在线公开体验](https://moments-public.pages.dev) · [快速开始](#-快速开始) · [完整文档](#-文档导航) · [技术架构](./docs/ARCHITECTURE.md) · [素材署名与许可](./CREDITS.md)

</div>

<br />

<p align="center">
  <img src="./docs/assets/01-home-hero.webp" alt="MOMENTS. 此刻 — 首页光圈序章" width="100%" />
</p>

<!-- 正式宣传片发布后的展示预留位：
<p align="center">
  <a href="LAUNCH_FILM_URL">观看 MOMENTS. 此刻 官方宣传片</a>
</p>
-->

> **立即体验：** 访问 [Public Edition 在线演示](https://moments-public.pages.dev)——纯静态、零 Cookie 的公开展示版，仅包含经许可的 Wikimedia Commons 示意摄影、NASA / Solar System Scope 地球纹理与 CC0 原创合成配乐，不含任何私人档案数据。

---

## 为什么做 MOMENTS

大多数照片工具围绕「存储容量」和「无尽缩略图网格」设计。**MOMENTS. 此刻** 想回答的则是另一个问题：当我们在多年后重新打开生命中真正重要的照片时，它们值得怎样的空间？

它将你的私人影像档案转化为一座摄影艺术馆、一颗完全离线的三维地球、一条诚实记录时间的生命长卷，以及一间属于自己的私人放映厅——全部运行在你完全掌控的设备上。

- **摄影作品的艺术化展陈（首页 & 探索）** — 依据画面动态提取环境光场，支持精选展厅、全部作品、3D 记忆空间与 View Morph 流畅过渡，集成 PhotoSwipe 5 高清连续缩放与原位返回。
- **100% 离线三维地球（足迹）** — 基于 Three.js 与自定义 GLSL 着色器打造，2K 首显渐进升级至 8K 全球空间瓦片与东亚 21K 等效区域超清，搭配 4K 独立云层、昼夜城市灯光与离线地名库；运行期零外部地图瓦片服务器、零追踪。
- **四级时光缩放（时光）** — 在「人生全貌 → 年度轨道 → 事件长卷 → 单幅影像」之间顺滑切换，诚实保留未知日期或部分日期，绝不为缺失 EXIF 的老照片伪造拍摄时间。
- **私人电影放映厅（回忆 · Memory Cinema）** — 硬件音频主时钟驱动的四幕放映体验、六种镜头运动语言与三种主题画幅；内置 3 首 **CC0 1.0** 原创合成音轨，并在私人模式中支持导入自有 MP3/WAV 配乐进行本地离线节拍与能量峰分析。
- **默认私有、无损归档与独立 Studio 管理** — 代码与个人档案严格仓库外物理隔离；原图（JPEG / PNG / WebP / HEIC）无损保留，默认 `private_only` + Argon2id 鉴权、`Cache-Control: private, no-store`、会话隔离易失性内存 Blob 缓存与跨标签页/`401` 即时撤权，内置 Manifest v2 在线一致性备份与非破坏性隔离恢复。

---

## 真实界面一览

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/03-places-earth.webp" alt="足迹 — 离线三维地球空间探索" width="100%" />
      <p align="center"><strong>足迹 · 三维空间地球</strong><br /><sub>离线 8K 全球 + 东亚超清纹理、大气散射着色器与 Spatial Memory Popover</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/05-memories-cinema.webp" alt="回忆 — 私人电影收藏馆" width="100%" />
      <p align="center"><strong>回忆 · 私人电影收藏馆</strong><br /><sub>三种放映画幅预设、胶片记忆卷轴与节拍同步配乐</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/02-explore-gallery.webp" alt="探索 — 策展摄影艺术馆" width="100%" />
      <p align="center"><strong>探索 · 策展摄影艺术馆</strong><br /><sub>全局动态环境光场、无裁剪主墙精选、3D 记忆空间与 PhotoSwipe 灯箱</sub></p>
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
  <sub><strong>Memory Cinema 私人放映厅</strong> — 硬件音频主时钟驱动、主题画幅即时切换与本地节拍分析</sub>
</p>

---

## 快速开始

在本地完整运行 MOMENTS **无需购买域名、云服务器或任何付费服务**。

### 方式一：Docker Compose（推荐自托管方式）

```bash
git clone https://github.com/daiz95526-lang/MOMENTS.git
cd MOMENTS
docker compose up -d --build
```

浏览器打开 **`https://localhost:8443`**（本地首次访问请信任 Caddy 本地自签名证书），在内置的**所有者初始化页面**设置你的私人密码，随后进入 **Studio（`/studio`）** 导入照片并建立记忆档案。

> **本地同时运行静态公开演示版：** `docker compose --profile demo up -d --build` → 访问 `https://localhost:8444`。

### 方式二：本地 Node.js 直接运行（Windows / Linux / macOS）

环境要求：**Node.js ≥ 20**（实测 Node 24 LTS）、**npm ≥ 10**。

**1) 零配置演示模式**（无需后端与个人照片）：
```bash
npm ci
npm run dev
# 访问 http://127.0.0.1:5173
```

**2) 完整私人档案模式**（单命令本地启动）：
```bash
npm ci
npm run build:api

# Windows PowerShell（将数据目录置于代码仓库之外）
$env:MOMENTS_DATA_DIR = "D:\MyMomentsArchive"; npm run start:local

# Linux / macOS
MOMENTS_DATA_DIR="$HOME/moments-archive" npm run start:local
# 访问 http://127.0.0.1:4173
```

如需配置自有域名自动 HTTPS（`compose.domain.yaml`）、宿主机目录绑定（`compose.bind.yaml`）、无域名公网 IPv4 短期证书（`compose.private-ip.yaml`）或静态演示站导出（Cloudflare Pages），请参阅 [快速入门](./docs/QUICKSTART.md) 与 [部署指南](./docs/DEPLOYMENT.md)。

---

## 文档导航

| 文档 | 内容说明 |
| --- | --- |
| [快速入门 (Quick Start)](./docs/QUICKSTART.md) | Docker Compose、Windows 与 Linux 本地快速运行指南（演示模式 / 私人模式） |
| [部署指南 (Deployment)](./docs/DEPLOYMENT.md) | 容器部署、自有域名 HTTPS、无域名 IPv4 HTTPS、原生服务器与静态站导出 |
| [配置说明 (Configuration)](./docs/CONFIGURATION.md) | 完整环境变量参考、默认安全策略与公网部署检查表 |
| [使用指南 (User Guide)](./docs/USER-GUIDE.md) | 首页、探索、时光、足迹、Memory Cinema、全局光场/画质与 Studio 全功能介绍 |
| [数据、备份与恢复 (Data & Backups)](./docs/DATA-AND-BACKUPS.md) | 存储布局、Docker 卷与容器生命周期、Manifest v2 一致性备份、隔离恢复与安全升级 |
| [技术架构 (Architecture)](./docs/ARCHITECTURE.md) | 双模式构建隔离、单源媒体 URL 契约、统一加载调度器与离线 3D 地球 LOD 引擎 |
| [已知限制与兼容性 (Known Limitations)](./docs/KNOWN-LIMITATIONS.md) | 跨浏览器/GPU 兼容现状与已登记的功能/规模边界 |
| [常见问题 (FAQ)](./docs/FAQ.md) | 隐私边界、HEIC 支持、离线运行与忘记密码重置等常见问题 |
| [贡献指南](./CONTRIBUTING.md) · [安全策略](./SECURITY.md) | 本地开发门禁、架构红线与安全漏洞负责任披露方式 |

---

## 技术栈

| 层级 | 核心技术 |
| --- | --- |
| **前端** | React 19、TypeScript 5.8、Vite 6、React Router 7、TanStack Query 5、Three.js、GSAP 3、PhotoSwipe 5、Lucide |
| **后端与存储** | Node.js 24、Hono、SQLite（`better-sqlite3`，WAL + FTS5）、Drizzle ORM、Sharp、ExifTool、`heic-convert`、Argon2id |
| **容器与代理** | 多阶段 Docker（CI 实测 `linux/amd64`；提供 `linux/arm64` 构建路径及 WASM HEIC 回退，未在 CI 实测）、Caddy 2.11（非 root UID 1000、只读根文件系统、`cap_drop: ALL`） |
| **工程门禁** | Vitest 3、ESLint 10（含自定义 AST 媒体 URL 契约规则）、Prettier、GitHub Actions CI |

---

## 隐私、安全与数据主权

- **零共用默认密码** — 不预置任何默认账号、密码或共享会话密钥；首次启动通过网页初始化门禁或 `npm run set-password` 设置独立 Argon2id 凭据。
- **零遥测、零外部运行期 CDN** — 字体、三维地球纹理、离线地名库与内置 CC0 配乐均本地随包提供，局域网或完全离线环境均可正常使用。
- **私人媒体严防残留缓存** — 所有私人媒体均附带 `Cache-Control: private, no-store` 与 `Vary: Cookie`；前端仅在当前标签页易失性内存中复用 Blob URL，退出、跨标签页撤权、BFCache 恢复或收到 `401` 时立即销毁。
- **原图无损与可验证备份** — 原图按原字节保存并记录 SHA-256；Manifest v2 在线备份对 SQLite 快照及全部原图/私有音频做三向校验，支持非破坏性隔离目录恢复（`npm run restore:verify` / `npm run restore:apply`）。

---

## 许可证与第三方素材署名

- **本项目源码许可证：** MOMENTS. 此刻 原创源代码采用 **[Apache License, Version 2.0](./LICENSE)** 许可（`Copyright 2026 daiz95526-lang`），附带标准 [`NOTICE`](./NOTICE) 声明文件。
- **第三方素材与软件依赖（不归入 Apache-2.0）：** 第三方媒体资产、字体与外部运行依赖均严格保留各自原始许可证，**不会**被重新授权为 Apache-2.0——包括公开示意摄影（Wikimedia Commons CC0 / Public Domain / CC BY / CC BY-SA）、三维地球卫星纹理（NASA Visible Earth Public Domain & Solar System Scope CC BY 4.0）、内置放映厅原创合成音轨（CC0 1.0 Universal）、字体子集（SIL OFL 1.1）及通过 npm 安装的运行期软件依赖（特别包含非 OSI 的 **GSAP** Webflow Standard "No Charge" 许可与动态 LGPL-3.0 图像编解码库）。本仓库仅分发源码及经许可审计的公开资产，不发布预构建 Docker 镜像或捆绑第三方依赖的二进制安装包。完整可追溯清单详见 [`CREDITS.md`](./CREDITS.md) 与 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。

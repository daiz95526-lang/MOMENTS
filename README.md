<div align="center">

# MOMENTS. 此刻

**Turn your photographs into a private gallery, an offline 3D Earth, a life timeline, and a personal cinema — running free on your own computer.**

*把照片变成属于自己的摄影艺术馆、离线 3D 地球、人生时光长卷与私人电影放映厅。*

> **中文观众入口：** [**简体中文主页**](./README.zh-CN.md) · [**零基础 Windows 图文教程**](./docs/BEGINNER-GUIDE.zh-CN.md) · [**免费在线体验**](https://moments-public.pages.dev)

[Live Public Demo](https://moments-public.pages.dev) · [Visual Tour](#visual-tour) · [Quick Start](#quick-start) · [Documentation](#documentation) · [Technical Overview](#technical-overview) · [Credits](./CREDITS.md)

</div>

<p align="center">
  <img src="./docs/assets/00-launch-cover.webp" alt="MOMENTS. 此刻 — Earth and Filmstrip Orbital Launch Visual" width="100%" />
</p>

### Choose How You Want to Start

- **1. Try It Right Now (Free · No Signup · No Install):** 👉 [**Open Live Public Demo**](https://moments-public.pages.dev) — Explore Home, Gallery, Timeline, offline 3D Earth, and Memory Cinema instantly. *(Uses licensed public sample photos only — not for saving your own private photos.)*
- **2. Create Your Own Private MOMENTS (Windows Beginners):** 👉 [**零基础中文图文教程 (Windows)**](./docs/BEGINNER-GUIDE.zh-CN.md) ｜ [**Local Quick Start (EN)**](#quick-start) — **No cloud server, no domain name, and no paid subscription required.** Your photos stay 100% on your own hard drive.
- **3. Advanced Self-Hosting (Docker / Linux / Own Domain):** 👉 [**Deployment Guide**](./docs/DEPLOYMENT.md) ｜ [**Configuration Reference**](./docs/CONFIGURATION.md) — Hardened Docker Compose with automatic HTTPS on a home NAS or Linux VPS.

> If MOMENTS resonates with you, a ⭐ **Star** in the top-right corner helps more people discover it *(completely optional — never required to use)*.

---

## Official Launch Film (36s)

https://github.com/user-attachments/assets/8129884e-1d9f-473e-b875-0b34a6f884fb

<sub><em>One Orbit · 《留住那天的光》 (36s, 1080p60 web stream)</em> — Licensed independently under <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> (separate from MOMENTS' Apache-2.0 source code). Full photography, NASA / Solar System Scope Earth imagery, and original audio attribution: <a href="./CREDITS.md#7-official-launch-film-one-orbit--留住那天的光-36s">CREDITS.md</a> · <a href="https://moments-public.pages.dev/credits.html">Public Edition Credits</a>.</sub>

---

## Why MOMENTS

Most photo apps are built around cloud storage quotas and endless thumbnail grids. **MOMENTS. 此刻** is built for a quieter moment: *returning* to the photographs that actually shaped your life.

- **A Private Exhibition, Not a File Folder** — Each photograph gently tints the room around it with matching ambient light, with full-frame galleries and smooth high-resolution zooming.
- **An Offline 3D Earth of Your Footprints (`Places`)** — Spin a detailed 3D globe straight from your computer (works even offline with zero external map tracking) and jump straight from any city pin into the memories captured there.
- **An Honest Life Timeline (`Timeline`)** — Zoom smoothly across decades, years, events, and individual frames. Old photos without exact dates are honestly preserved instead of being forced onto a fake timestamp.
- **Your Own Private Screening Room (`Memory Cinema`)** — Turn any trip or chapter into a quiet, music-synced screening with built-in original ambient soundtracks or your own local MP3/WAV tracks.
- **100% Yours, Free & Local by Default** — No cloud fees, no domain required, no shared default password. Your original photos are stored losslessly on your own disk, completely separate from the program code.

---

## Visual Tour

<p align="center">
  <img src="./docs/assets/01-home-hero.webp" alt="MOMENTS. 此刻 — Home Prologue" width="100%" />
  <br />
  <sub><strong>Home · Aperture Prologue</strong> — Full-bleed narrative entry with dynamic ambient lighting</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/03-places-earth.webp" alt="Places — Offline 3D Earth Discovery" width="100%" />
      <p align="center"><strong>Places · Offline 3D Earth</strong><br /><sub>Global 8K + East Asia HD globe, animated clouds &amp; interactive city memory cards</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/05-memories-cinema.webp" alt="Memories — Private Cinematheque" width="100%" />
      <p align="center"><strong>Memories · Private Cinematheque</strong><br /><sub>Three screening aspect presets, curated reels &amp; built-in ambient soundtracks</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/02-explore-gallery.webp" alt="Explore — Curated Photography Gallery" width="100%" />
      <p align="center"><strong>Explore · Curated Gallery</strong><br /><sub>Ambient color stage, uncropped gallery wall, 3D spatial deck &amp; high-res zoom</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/04-timeline-zoom.webp" alt="Timeline — Life Atlas" width="100%" />
      <p align="center"><strong>Timeline · Life Atlas</strong><br /><sub>Four-level temporal zoom from life overview down to individual photographs</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./docs/assets/05b-cinema-player.webp" alt="Memory Cinema — Four-Act Screening Player" width="92%" />
  <br />
  <sub><strong>Memory Cinema Screening Room</strong> — Music-synchronized four-act screenings with custom camera pacing</sub>
</p>

---

## Quick Start

Running MOMENTS locally on your own computer requires **no domain name, no cloud VPS, and no paid service**.

> **New to GitHub or coding (Windows users)?**  
> Skip the commands below and follow our step-by-step illustrated guide: [**零基础 Windows 完整中文图文教程**](./docs/BEGINNER-GUIDE.zh-CN.md) (download ZIP → install Node.js 24 LTS → unzip → import your first photo → create your first memory).

### Option A: Local Private Archive on Windows / Linux / macOS (No Docker Required)

**Requirements:** **Node.js `^22.13.0 || >=24.0.0`** (CI-verified & recommended: **Node.js 24 LTS**) and **npm `>= 10.0.0`**.  
*(Download source ZIP from [`main.zip`](https://github.com/daiz95526-lang/MOMENTS/archive/refs/heads/main.zip) or clone this repository.)*

```powershell
# Windows PowerShell (npm.cmd works safely even under default PowerShell execution policy)
npm.cmd ci
npm.cmd run build:api
npm.cmd run start:local
```

```bash
# Linux / macOS
npm ci
npm run build:api
npm run start:local
```

1. Open **`http://127.0.0.1:4173`** in your browser.
2. Create your own private owner password on the first-launch initialization screen (no default password exists).
3. Click **`+`** in the top-right bar (or visit **`/studio`**) to import your photographs and create your first memory.
4. By default, your private archive is saved safely outside the code folder in the sibling directory **`../MOMENTS-Data`** (works on C: drive or any drive; set `MOMENTS_DATA_DIR` to customize). On subsequent launches, you only need to run `npm.cmd run start:local` (or `npm run start:local`).

> **Just want to run the sample Demo locally without a backend?** Run `npm ci` then `npm run dev` → `http://127.0.0.1:5173`.

### Option B: Docker Compose (Recommended for Home Servers & VPS)

Requires Docker Engine / Docker Desktop with Docker Compose v2 (`>= 2.24.4` recommended for overlay files).

```bash
git clone https://github.com/daiz95526-lang/MOMENTS.git
cd MOMENTS
docker compose up -d --build
```

Open **`https://localhost:8443`** (accept Caddy's local self-signed certificate on first local visit) and complete first-time owner password setup.  
To also run the isolated static Demo locally: `docker compose --profile demo up -d --build` → `https://localhost:8444`.

> **Deploying to a public server?** Always complete owner password initialization in a protected environment (or via `./deploy/moments-set-password.sh` over SSH) **before** exposing port 443 publicly. See [Deployment Guide](./docs/DEPLOYMENT.md).

---

## Documentation

| Guide | Audience & Contents |
| --- | --- |
| [**零基础中文图文教程 (Windows)**](./docs/BEGINNER-GUIDE.zh-CN.md) | **Start here for beginners:** download ZIP, install Node.js 24 LTS, first photo import, first memory, daily restart, backups & Chinese FAQ |
| [**简体中文产品主页**](./README.zh-CN.md) | Full Simplified Chinese product overview & navigation |
| [Quick Start](./docs/QUICKSTART.md) | Concise English setup for Windows, Linux/macOS & Docker Compose (Demo vs. Private modes) |
| [Deployment Guide](./docs/DEPLOYMENT.md) | Local Docker, domain HTTPS (Let's Encrypt), bind mounts, native servers & static Cloudflare Pages export |
| [User Guide](./docs/USER-GUIDE.md) | Walkthrough of Home, Explore, Timeline, 3D Earth Places, Memory Cinema, Studio & Global Controls |
| [Data Lifecycle & Backups](./docs/DATA-AND-BACKUPS.md) | Storage layout, Docker volumes, Manifest v2 online backups, isolated non-destructive restore & upgrades |
| [Configuration Reference](./docs/CONFIGURATION.md) | Environment variables, security defaults & public deployment checklist |
| [Technical Architecture](./docs/ARCHITECTURE.md) | Dual-mode isolation, media URL contract, load scheduler & offline WebGL Earth LOD |
| [Known Limitations](./docs/KNOWN-LIMITATIONS.md) | Honest browser/GPU compatibility matrix & current verified scope |
| [FAQ (EN)](./docs/FAQ.md) | Frequently asked questions about privacy, HEIC, offline assets & password resets |
| [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) | Development workflow, architectural guardrails & vulnerability disclosure |

---

## Technical Overview

For developers and self-hosters who want to inspect what powers MOMENTS under the hood:

### Architecture & Privacy Guarantees

- **Strict Code / Data Physical Separation** — Backend refuses startup if `MOMENTS_DATA_DIR` sits inside the repository, preventing accidental Git commits of private photos or databases.
- **Private-by-Default Access Control** — Zero shared default credentials. Fresh archives initialize an **Argon2id** owner password hash and opaque `HttpOnly` session cookies (`private_only` default).
- **Zero Disk Proxy/Browser Media Caching** — Authenticated private media responds with `Cache-Control: private, no-store` and `Vary: Cookie`. Frontend uses a volatile in-memory Blob URL cache cleared immediately on logout, cross-tab sign-out, BFCache restore, or `401`.
- **100% Offline Runtime Assets** — Custom Three.js GLSL 3D Earth (progressive 2K → 8K global tiles + East Asia 21K-equivalent HD patch + 4K clouds), offline city gazetteer, bundled fonts, and 3 original CC0 ambient soundtracks with local offline DSP beat analysis. Zero external CDNs or telemetry.
- **Lossless Originals & Verifiable Backups** — Original files (JPEG/PNG/WebP/HEIC) are stored verbatim with SHA-256 digests; **Manifest v2** online backups create atomic SQLite snapshots and support fail-closed isolated restores (`npm run restore:verify` / `npm run restore:apply`).

### Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript 5.8, Vite 6, React Router 7, TanStack Query 5, Three.js (custom GLSL), GSAP 3, PhotoSwipe 5, Lucide |
| **Backend & Storage** | Node.js `^22.13.0 \|\| >=24.0.0` (CI-verified on **Node 24 LTS**), Hono, SQLite (`better-sqlite3`, WAL + FTS5), Drizzle ORM, Sharp, ExifTool, `heic-convert`, Argon2id |
| **Containers & Proxy** | Multi-stage Docker (CI-verified `linux/amd64`; `linux/arm64` build path with WASM HEIC fallback included, not verified in CI), Caddy 2.11 (non-root UID 1000, read-only rootfs, `cap_drop: ALL`) |
| **Verification** | Vitest 3, ESLint 10 (incl. custom AST media URL contract guard), Prettier, GitHub Actions CI |

---

## License & Third-Party Attribution

- **Project Software License:** Original MOMENTS. 此刻 source code is licensed under the **[Apache License, Version 2.0](./LICENSE)** (`Copyright 2026 daiz95526-lang`). See [`NOTICE`](./NOTICE) for required attribution notices.
- **Third-Party Assets, Launch Film & Dependencies (Excluded from Apache-2.0):** Third-party media assets, promotional cover visual (`docs/assets/00-launch-cover.webp`), the 36s Official Launch Film (licensed independently under **[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)**), fonts, and external libraries are **not** relicensed under Apache-2.0 and remain governed by their own licenses — including sample photography (Wikimedia Commons CC0 / Public Domain / CC BY / CC BY-SA), 3D Earth satellite textures (NASA Visible Earth / Black Marble Public Domain & Solar System Scope CC BY 4.0), built-in Cinema soundtracks (CC0 1.0 original synthesis), bundled fonts (SIL OFL 1.1), and runtime npm dependencies (notably **GSAP** under Webflow's non-OSI Standard "No Charge" License, plus dynamic LGPL-3.0 image codecs). This repository distributes source code and audited public assets only (no prebuilt Docker images or bundled dependency binaries). See [`CREDITS.md`](./CREDITS.md) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for complete attribution and compliance details.

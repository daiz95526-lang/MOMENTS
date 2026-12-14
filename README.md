<div align="center">

# MOMENTS. 此刻

**A self-hosted personal space for preserving, curating, exploring, and reliving life's memories — across time, place, and cinema.**

[English](./README.md) · [简体中文](./README.zh-CN.md)

[Live Public Demo](https://moments-public.pages.dev) · [Quick Start](#-quick-start) · [Documentation](#-documentation) · [Architecture](./docs/ARCHITECTURE.md) · [Credits & Licenses](./CREDITS.md)

</div>

<br />

<p align="center">
  <img src="./docs/assets/01-home-hero.webp" alt="MOMENTS. 此刻 — Aperture Odyssey Home Prologue" width="100%" />
</p>

<!-- Reserved slot for the upcoming official Launch Film once published:
<p align="center">
  <a href="LAUNCH_FILM_URL">Watch the MOMENTS. 此刻 Launch Film</a>
</p>
-->

> **Try it now:** Visit the [Public Demo Edition](https://moments-public.pages.dev) — a static, cookie-free showcase built with licensed Wikimedia Commons photography, NASA & Solar System Scope Earth textures, and CC0 synthesized audio. It contains zero private archive data.

---

## Why MOMENTS

Most photo tools optimize for storage quotas and endless grids. **MOMENTS. 此刻** is built for the quieter act of *returning* to photographs that matter — turning a personal archive into an exhibition gallery, a three-dimensional atlas of where you have been, a life timeline, and a private screening room, all running on hardware you control.

- **Artful Photography Presentation** — Dynamic ambient lighting sampled from each photograph, curated exhibitions, View Morph transitions, and continuous high-resolution zooming powered by PhotoSwipe 5.
- **100% Offline 3D Earth (`Places`)** — Custom Three.js GLSL globe with progressive 2K → 8K global spatial tiles, 21K-equivalent East Asia regional HD detail, animated 4K clouds, day/night city lights, and an offline city gazetteer. Zero external map tile servers or geocoding APIs.
- **Temporal Zoom (`Timeline`)** — Move fluidly across Life Horizon, Year, Event, and Photograph scales while honestly preserving partial or unknown capture dates instead of fabricating timestamps.
- **Private Cinematheque (`Memory Cinema`)** — Four-act screenings driven by a hardware audio clock with six camera movements, three built-in **CC0 1.0** original ambient soundtracks, and local offline DSP beat analysis for your own uploaded MP3/WAV music.
- **Your Archive, Strictly Private by Default** — Physical code/data separation outside the repository, lossless original storage (JPEG/PNG/WebP/HEIC), Argon2id authentication, `private_only` access control, `Cache-Control: private, no-store`, volatile in-memory Blob caching with instant cross-tab sign-out & `401` revocation, and cryptographically verified Manifest v2 backups with non-destructive isolated restores.

---

## Visual Tour

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/03-places-earth.webp" alt="Places — Offline 3D Earth Discovery" width="100%" />
      <p align="center"><strong>Places · 3D Spatial Earth</strong><br /><sub>Offline 8K global + East Asia HD globe, atmospheric GLSL shader &amp; Spatial Memory Popover</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/05-memories-cinema.webp" alt="Memories — Private Cinematheque" width="100%" />
      <p align="center"><strong>Memories · Private Cinematheque</strong><br /><sub>Themed screening presets, curated reels &amp; hardware-clock audio sync</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/02-explore-gallery.webp" alt="Explore — Curated Photography Gallery" width="100%" />
      <p align="center"><strong>Explore · Curated Gallery</strong><br /><sub>Dynamic ambient color stage, curated salon, 3D spatial deck &amp; PhotoSwipe lightbox</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/04-timeline-zoom.webp" alt="Timeline — Temporal Zoom" width="100%" />
      <p align="center"><strong>Timeline · Life Atlas</strong><br /><sub>Four-level temporal zoom with honest handling of partial and undated memories</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./docs/assets/05b-cinema-player.webp" alt="Memory Cinema — Four-Act Screening Player" width="92%" />
  <br />
  <sub><strong>Memory Cinema Screening Room</strong> — Hardware audio clock, three visual presets, beat-aligned cuts &amp; private soundtrack support</sub>
</p>

---

## Quick Start

No domain name, cloud VPS, or paid service is required to run MOMENTS locally.

### 1. Docker Compose (Recommended for Self-Hosting)

```bash
git clone https://github.com/daiz95526-lang/MOMENTS.git
cd MOMENTS
docker compose up -d --build
```

Open **`https://localhost:8443`** (accept Caddy's local self-signed certificate on first local visit), create your own owner password on the initialization screen, and open **Studio** (`/studio`) to import your photographs.

> **Run the static Demo Edition locally with Docker:** `docker compose --profile demo up -d --build` → `https://localhost:8444`.

### 2. Local Node.js (Windows / Linux / macOS)

Requires **Node.js ≥ 20** (tested on Node 24 LTS) and **npm ≥ 10**.

**Instant Demo Mode** (no backend or personal data):
```bash
npm ci
npm run dev
# Open http://127.0.0.1:5173
```

**Full Private Archive Mode** (single-command local server):
```bash
npm ci
npm run build:api

# Linux / macOS
MOMENTS_DATA_DIR="$HOME/moments-archive" npm run start:local

# Windows PowerShell
$env:MOMENTS_DATA_DIR = "D:\MyMomentsArchive"; npm run start:local
# Open http://127.0.0.1:4173
```

See the [Quick Start Guide](./docs/QUICKSTART.md) and [Deployment Guide](./docs/DEPLOYMENT.md) for domain HTTPS (`compose.domain.yaml`), host bind mounts (`compose.bind.yaml`), optional public IPv4 HTTPS (`compose.private-ip.yaml`), and Cloudflare Pages static demo deployment.

---

## Documentation

| Guide | Description |
| --- | --- |
| [Quick Start](./docs/QUICKSTART.md) | Fast setup via Docker Compose, Windows, or Linux (Demo & Private modes) |
| [Deployment Guide](./docs/DEPLOYMENT.md) | Local Docker, domain HTTPS with Let's Encrypt, native servers & static demo export |
| [Configuration Reference](./docs/CONFIGURATION.md) | All environment variables, security rails & HTTPS checklist |
| [User Guide](./docs/USER-GUIDE.md) | Home, Explore, Timeline, 3D Earth Places, Memory Cinema, Studio & Global Controls |
| [Data Lifecycle & Backups](./docs/DATA-AND-BACKUPS.md) | Storage layout, Docker volumes vs. bind mounts, Manifest v2 backups, isolated restore & upgrades |
| [Technical Architecture](./docs/ARCHITECTURE.md) | Dual-mode isolation, single-source media URLs, load scheduler, WebGL Earth LOD |
| [Known Limitations](./docs/KNOWN-LIMITATIONS.md) | Honest browser/GPU compatibility matrix and current functional boundaries |
| [FAQ](./docs/FAQ.md) | Common questions about privacy, HEIC, offline assets & password recovery |
| [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) | Development workflow, architectural guardrails & vulnerability reporting |

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript 5.8, Vite 6, React Router 7, TanStack Query 5, Three.js, GSAP 3, PhotoSwipe 5, Lucide |
| **Backend & Storage** | Node.js 24, Hono, SQLite (`better-sqlite3`, WAL + FTS5), Drizzle ORM, Sharp, ExifTool, `heic-convert`, Argon2id |
| **Containers & Proxy** | Multi-stage Docker (CI-verified `linux/amd64`; `linux/arm64` build path included with WASM HEIC fallback, not verified in CI), Caddy 2.11 (non-root UID 1000, read-only rootfs, `cap_drop: ALL`) |
| **Verification** | Vitest 3, ESLint 10 (incl. custom AST media URL contract guard), Prettier, GitHub Actions CI |

---

## Privacy, Security & Data Ownership

- **Zero shared default passwords** — Every fresh archive initializes its own Argon2id owner credential through the browser setup gate or `npm run set-password`.
- **Zero telemetry or external runtime CDNs** — Fonts, 3D Earth textures, city reference coordinates, and built-in CC0 soundtracks are bundled locally.
- **Private media never cached on disk by proxies/browsers** — Authenticated responses send `Cache-Control: private, no-store` and `Vary: Cookie`; in-tab Blob URLs are cleared immediately on logout, cross-tab revocation, BFCache restore, or `401`.
- **Lossless originals & verifiable backups** — Originals are stored verbatim with SHA-256 checksums; Manifest v2 backups snapshot SQLite online and support non-destructive isolated restore (`npm run restore:verify` / `npm run restore:apply`).

---

## License & Third-Party Attribution

- **Project Software License:** Original MOMENTS. 此刻 source code is licensed under the **[Apache License, Version 2.0](./LICENSE)** (`Copyright 2026 daiz95526-lang`). See [`NOTICE`](./NOTICE) for required attribution notices.
- **Third-Party Assets & Dependencies (Excluded from Apache-2.0):** Third-party media assets, fonts, and external libraries are **not** relicensed under Apache-2.0 and remain governed by their own licenses — including sample photography (Wikimedia Commons CC0 / Public Domain / CC BY / CC BY-SA), 3D Earth satellite textures (NASA Visible Earth Public Domain & Solar System Scope CC BY 4.0), built-in Cinema soundtracks (CC0 1.0 original synthesis), bundled fonts (SIL OFL 1.1), and runtime libraries installed via npm (notably **GSAP** under Webflow's non-OSI Standard "No Charge" License, plus dynamic LGPL-3.0 image codecs). This repository distributes source code and audited public assets only (no prebuilt Docker images or bundled dependency binaries). See [`CREDITS.md`](./CREDITS.md) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for complete attribution and compliance details.

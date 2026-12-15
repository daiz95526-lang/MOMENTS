# Quick Start — MOMENTS. 此刻

Get **MOMENTS. 此刻** running in minutes—no domain name, cloud server, or paid service required.

> **简体中文零基础用户？** 请直接查看一步一图的 [**零基础 Windows 完整中文图文教程**](./BEGINNER-GUIDE.zh-CN.md)（含下载 ZIP、安装 Node.js 24 LTS、导入照片与创建回忆）。

---

## Choose Your Mode

| Mode | Best For | Requirements & Where Data Lives |
| --- | --- | --- |
| **Online Public Demo** | Exploring MOMENTS immediately without installing anything | Visit [`https://moments-public.pages.dev`](https://moments-public.pages.dev) — static sample showcase; does not store private photos |
| **Local Sample Demo** | Previewing the UI locally with licensed sample photography | Native Node.js (`npm run dev`) or Docker `--profile demo` — zero backend, zero personal data |
| **Local Private Archive (Recommended for Windows)** | Everyday personal use on your own PC without Docker | Native Node.js (`npm.cmd run build:api` + `npm.cmd run start:local`) — local SQLite + lossless vault saved in sibling `../MOMENTS-Data` |
| **Self-Hosted Private Server (Docker / Public HTTPS)** | Running 24/7 on a home NAS or Linux server | Docker Compose (`compose.yaml` + optional `compose.domain.yaml`) — isolated non-root API + Caddy HTTPS + persistent volume |

---

## Option 1: Windows Local Run (No Docker Required — Recommended for Desktop Users)

**Prerequisites:** **Node.js `^22.13.0 || >=24.0.0`** (CI-verified & recommended: **Node.js 24 LTS**) and **npm `>= 10.0.0`**.  
Download the latest source ZIP ([`main.zip`](https://github.com/daiz95526-lang/MOMENTS/archive/refs/heads/main.zip)) or clone the repo, then open PowerShell in the folder containing `package.json`:

> **Tip:** Using `npm.cmd` in Windows PowerShell works safely even under Windows' default `Restricted` execution policy without modifying global system policies.

### A. Full Private Archive Mode (Local Production)

```powershell
# 1. Install dependencies & build the isolated API frontend (first time only)
npm.cmd ci
npm.cmd run build:api

# 2. Launch API + Web UI on a single local origin
# Automatically stores your archive safely outside the repo in sibling ..\MOMENTS-Data (no D: drive required)
npm.cmd run start:local
```

Open **`http://127.0.0.1:4173`**, complete the first-time owner password setup in the browser (no default shared password), and click **`+`** (or open **`/studio`**) to import your photos.

On subsequent launches, simply run `npm.cmd run start:local` — no need to reinstall or rebuild.

> **Optional: Choose a custom archive directory** (works on any drive; must be outside the code folder):
> ```powershell
> $env:MOMENTS_DATA_DIR = "$env:USERPROFILE\Documents\MyMomentsArchive"
> npm.cmd run start:local
> ```

> **Optional: Test Private Mode with Sample Data**
> Want to explore Studio, editing, and backups with licensed sample photos before importing your own?
> ```powershell
> $env:MOMENTS_DATA_DIR = "$env:USERPROFILE\Documents\MomentsSampleArchive"
> npm.cmd run seed:sample
> npm.cmd run start:local
> ```
> No default password is installed—set your own password on first browser visit (or via `npm.cmd run set-password`).

### B. Local Sample Demo Mode (Zero Backend)

```powershell
npm.cmd ci
npm.cmd run dev
```

Open **`http://127.0.0.1:5173`** to explore Home, Explore, Timeline, 3D Earth Places, and Memory Cinema with licensed sample photography.

---

## Option 2: Docker Compose (Recommended for Home Servers & Linux Self-Hosting)

**Prerequisites:** Docker Engine / Docker Desktop with Docker Compose v2 (**`>= 2.24.4`** recommended; required when using `compose.bind.yaml`, `compose.domain.yaml`, or `compose.private-ip.yaml` overlays).

```bash
git clone https://github.com/daiz95526-lang/MOMENTS.git
cd MOMENTS

# Build and start Private Edition (API + Caddy HTTPS proxy)
docker compose up -d --build
```

1. Open **`https://localhost:8443`** in your browser (accept Caddy's local self-signed TLS certificate on first local visit).
2. On first launch, MOMENTS displays the **Owner Initialization Gate**. Choose a strong password (minimum 8 characters; 10+ recommended).
3. You are now inside your private archive! Click **`+`** or open **Studio** (`/studio`) to import your photographs, organize memories, bind locations, and create verified backups.

> **Want to also preview the static Public Demo locally?**
> ```bash
> docker compose --profile demo up -d --build
> # Open https://localhost:8444
> ```
> The `demo` container has no backend network and no access to your private archive volume.

---

## Option 3: Linux / macOS Local Run

**Prerequisites:** **Node.js `^22.13.0 || >=24.0.0`** (CI-verified on **Node.js 24 LTS**; note macOS is not verified in automated CI) and **npm `>= 10.0.0`**.

```bash
npm ci

# A) Local Sample Demo Mode -> http://127.0.0.1:5173
npm run dev

# B) Full Private Archive Mode -> http://127.0.0.1:4173
npm run build:api
MOMENTS_DATA_DIR="$HOME/moments-archive" npm run start:local
```

---

## Next Steps

- **Deploy on a server with HTTPS:** [Deployment Guide](./DEPLOYMENT.md)
- **All environment variables & security defaults:** [Configuration Reference](./CONFIGURATION.md)
- **Explore features & Studio workflows:** [User Guide](./USER-GUIDE.md)
- **Backups, isolated restore & upgrades:** [Data Lifecycle & Backups](./DATA-AND-BACKUPS.md)

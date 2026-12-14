# Quick Start — MOMENTS. 此刻

Get **MOMENTS. 此刻** running in minutes—no domain name, cloud server, or paid service required.

---

## Choose Your Mode

| Goal | Recommended Path | Backend & Data |
| --- | --- | --- |
| **Try the interface instantly** (Demo Mode) | Native Node.js (`npm run dev`) | Zero backend, zero personal data; uses built-in licensed Wikimedia/NASA sample archive |
| **Self-host your private archive (Docker)** | Docker Compose (`docker compose up -d --build`) | Isolated non-root API + Caddy HTTPS + persistent Docker volume |
| **Self-host locally on Windows or Linux** | Native Node.js (`npm run build:api` + `npm run start:local`) | Local SQLite + lossless vault stored outside the repository |

---

## Option 1: Docker Compose (Recommended for Self-Hosting)

**Prerequisites:** Docker Engine / Docker Desktop with Docker Compose v2 (**`>= 2.24.4`** recommended; required when using `compose.bind.yaml`, `compose.domain.yaml`, or `compose.private-ip.yaml` overlays).

```bash
git clone https://github.com/daiz95526-lang/MOMENTS.git
cd MOMENTS

# Build and start Private Edition (API + Caddy HTTPS proxy)
docker compose up -d --build
```

1. Open **`https://localhost:8443`** in your browser (accept Caddy's local self-signed TLS certificate on first local visit).
2. On first launch, MOMENTS displays the **Owner Initialization Gate**. Choose a strong password (minimum 8 characters; 10+ recommended).
3. You are now inside your private archive! Click **Studio** (`/studio`) to import your photographs, organize memories, bind locations, and create verified backups.

> **Want to also preview the static Public Demo locally?**
> ```bash
> docker compose --profile demo up -d --build
> # Open https://localhost:8444
> ```
> The `demo` container has no backend network and no access to your private archive volume.

---

## Option 2: Windows Local Run (No Docker Required)

**Prerequisites:** Node.js `>= 20.0.0` (tested on Node 24 LTS) and npm `>= 10.0.0`.

### A. Instant Demo Mode (Sample Gallery)

```powershell
npm ci
npm run dev
```

Open **`http://127.0.0.1:5173`** to explore Home, Explore, Timeline, 3D Earth Places, and Memory Cinema with licensed sample photography.

### B. Full Private Archive Mode (Local Production)

```powershell
# 1. Install dependencies & build the isolated API frontend
npm ci
npm run build:api

# 2. Choose an archive directory OUTSIDE the Git repository (optional; defaults to ..\MOMENTS-Data)
$env:MOMENTS_DATA_DIR = "D:\MyMomentsArchive"

# 3. Launch API + Web UI on a single local origin
npm run start:local
```

Open **`http://127.0.0.1:4173`**, complete the first-time owner password setup in the browser, and open **Studio** (`/studio`) to import your photos.

> **Optional: Test Private Mode with Sample Data**
> Want to explore Studio, editing, and backups with licensed sample photos before importing your own?
> ```powershell
> $env:MOMENTS_DATA_DIR = "D:\MomentsSampleArchive"
> npm run seed:sample
> npm run start:local
> ```
> No default password is installed—set your own password on first browser visit (or via `npm run set-password`).

---

## Option 3: Linux / macOS Local Run

```bash
npm ci

# A) Instant Demo Mode -> http://127.0.0.1:5173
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

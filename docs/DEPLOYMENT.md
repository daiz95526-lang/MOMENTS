# Deployment Guide — MOMENTS. 此刻

> **Looking for the simplest way to run MOMENTS privately on a personal Windows PC (no Docker, no server)?**  
> Follow our [**Zero-Experience Chinese Guide (零基础 Windows 图文教程)**](./BEGINNER-GUIDE.zh-CN.md) or [Quick Start — Option 1](./QUICKSTART.md).

MOMENTS supports four distinct operating scenarios built on two strictly isolated editions:

- **Online Public Demo (`https://moments-public.pages.dev`)**: Publicly hosted static `VITE_DATA_MODE=sample` showcase with licensed sample photos (never stores private user data).
- **Local Sample Demo (`npm run dev` / Docker `--profile demo`)**: Local static showcase with licensed sample photos and zero backend API.
- **Local Private Archive (`npm run start:local` / default `compose.yaml` on `127.0.0.1`)**: Personal private archive running solely on loopback (`127.0.0.1`) on your own computer—no domain or VPS required.
- **Public-Facing Private Deployment (`compose.domain.yaml` / `compose.private-ip.yaml` / native server behind TLS proxy)**: Private archive accessible over HTTPS from the Internet; requires strict owner initialization **before** opening public ingress.

**Editions & Isolation:**
- **Private Edition (`VITE_DATA_MODE=api`)**: Connects to the Hono + SQLite backend, enforces `private_only` Argon2id session authentication by default, never bundles sample media (`dist/media` is excluded and asserted absent at build time), and serves private photos with `Cache-Control: private, no-store`.
- **Public Demo Edition (`VITE_DATA_MODE=sample`)**: Purely static SPA bundle containing only licensed public photography, offline 3D Earth textures, and CC0 synthesized audio. Contains zero `/api/v1` runtime code, sets zero cookies, and never touches a private archive.

**Runtime Prerequisites:**
- **Native Node.js deployments:** **Node.js `^22.13.0 || >=24.0.0`** (CI-verified & recommended: **Node.js 24 LTS**) and **npm `>= 10.0.0`**.
- **Docker Compose deployments:** Docker Engine / Docker Desktop and Docker Compose v2 (**`>= 2.24.4`** required when using overlay files).

---

## 1. Local Docker Compose (Default)

The root [`compose.yaml`](../compose.yaml) runs two hardened non-root containers (`UID 1000`, read-only root filesystem, `cap_drop: [ALL]`, `no-new-privileges:true`):

- `api` (Node 24 + Hono + SQLite + Sharp + ExifTool) on an **internal-only** `backend` network (no host port exposed).
- `proxy` (Caddy 2.11) serving the compiled API frontend and reverse-proxying `/api/*` and `/media/*` to `api:3001` on `127.0.0.1:8443`.

```bash
docker compose up -d --build
```

Data is persisted automatically in the named Docker volume `moments-data` mounted at `/state` (archive lives in `/state/archive`), and Caddy's TLS state is persisted in `caddy-data`.

### Using a Host Bind Mount Instead of a Named Volume

> **Requirement:** Compose overlay files (`compose.bind.yaml`, `compose.domain.yaml`, `compose.private-ip.yaml`) use the YAML `!override` tag and require **Docker Compose `>= 2.24.4`**.

If you prefer storing your archive directly on a host filesystem path (e.g., `/srv/moments-data` or an external drive on Linux):

```bash
# 1. Pre-create the directory owned by UID/GID 1000 with 0700 permissions
sudo install -d -m 0700 -o 1000 -g 1000 /srv/moments-data

# 2. Start with the bind-mount overlay
MOMENTS_STATE_DIR=/srv/moments-data \
  docker compose -f compose.yaml -f compose.bind.yaml up -d --build
```

---

## 2. Public Server Deployment with Your Own Domain (Recommended for Remote Access)

Use the optional [`compose.domain.yaml`](../compose.domain.yaml) overlay with [`deploy/Caddyfile.domain`](../deploy/Caddyfile.domain). Caddy automatically obtains and renews trusted Let's Encrypt HTTPS certificates.

**Prerequisites:**
- A Linux server with Docker Engine and Docker Compose v2 (`>= 2.24.4`).
- A DNS `A` (and/or `AAAA`) record pointing `moments.example.com` to your server.
- Firewall / security group allowing inbound TCP `80` and `443` (keep API port `3001` closed—it is never published to the host).

```bash
cp .env.example .env
# Edit .env and set MOMENTS_DOMAIN=moments.example.com

docker compose -f compose.yaml -f compose.domain.yaml --env-file .env up -d --build
```

Or combine with a host bind mount:

```bash
docker compose -f compose.yaml -f compose.bind.yaml -f compose.domain.yaml --env-file .env up -d --build
```

**CRITICAL — Initialize Owner Password Before Exposing to the Public Internet:**
Never leave an uninitialized MOMENTS instance reachable on public ports `80`/`443` — otherwise the first visitor to reach the initialization gate could claim ownership of the empty instance. Always complete owner initialization in a protected environment first:
1. Keep public port `443` firewalled (or start the local loopback config first), then set the owner password privately over SSH:
   ```bash
   ./deploy/moments-set-password.sh
   ```
2. Verify that `https://moments.example.com` shows the locked sign-in gate (not the setup screen) before opening public access.

---

## 3. Optional: Direct Public IPv4 HTTPS (No Domain Name)

> **Optional / Advanced:** Only use this if you have a public static IPv4 server without a domain name and TCP 443 is reachable from the public Internet.

[`compose.private-ip.yaml`](../compose.private-ip.yaml) configures Caddy 2.11+ with Let's Encrypt's `shortlived` IP certificate profile (TLS-ALPN-01 on port 443; certificates auto-renew every few days and persist in the `caddy-data` volume—**never delete `caddy-data` casually**):

```bash
MOMENTS_PUBLIC_IP=203.0.113.10 \
  docker compose -f compose.yaml -f compose.private-ip.yaml up -d --build
```

> **Note on high-loss long-haul links:** If your network path suffers from severe TCP HTTP/2 head-of-line blocking, you can optionally switch `protocols h1 h2` to `protocols h1` in [`deploy/Caddyfile.private-ip`](../deploy/Caddyfile.private-ip). On normal low-loss connections, keep `protocols h1 h2`.

---

## 4. Native Linux / Windows Server (Without Docker)

**Prerequisites:** **Node.js `^22.13.0 || >=24.0.0`** (CI-verified on **Node.js 24 LTS**) and **npm `>= 10.0.0`**.

For local desktops, home labs, or Linux hosts managed by `systemd`:

```bash
npm ci
npm run build:api
```

Set `MOMENTS_DATA_DIR` to a directory outside the repository, then start via:

```bash
MOMENTS_DATA_DIR=/var/lib/moments npm run start:local
```

If exposing a native installation beyond `127.0.0.1`, always place a TLS-terminating reverse proxy (Caddy or Nginx) in front of it, and set:
- `MOMENTS_COOKIE_SECURE=true`
- `MOMENTS_PRIVATE_DEPLOYMENT=true`

Never expose `MOMENTS_HOST=0.0.0.0` over plain HTTP on an untrusted network.

---

## 5. Static Public Demo Hosting (Cloudflare Pages / Static Hosts)

To export and audit a self-contained static Public Demo bundle (including `/credits.html` and security headers):

```bash
npm run export:public
```

This builds `VITE_DATA_MODE=sample` into `.moments-tmp/public-pages`, generates `credits.html`, verifies that all bundled media/textures/audio are attributed in `CREDITS.md`, checks per-file size limits (`<= 25 MiB`), and scans for accidental local endpoints or private keys.

You can then deploy `.moments-tmp/public-pages` to Cloudflare Pages (e.g., `npx wrangler pages deploy .moments-tmp/public-pages --project-name <your-project>`) or any static web host with SPA fallback to `/index.html`.

---

## 6. Architecture & Multi-Platform Notes

- **Container architectures:** `Dockerfile` is written for both `linux/amd64` and `linux/arm64`. On `x86_64`, optional hash-verified `pillow-heif` wheels are installed for faster native HEIC decoding; on `arm64`, MOMENTS falls back to its built-in `heic-convert` WebAssembly decoder. *(Note: automated CI verifies `linux/amd64`; `linux/arm64`, domain Let's Encrypt issuance, and public IPv4 short-lived certificate overlays are not executed in hosted CI and should be tested in your target environment.)*
- **Resource limits:** Default `compose.yaml` caps `api` at `1200 MiB` RAM / `1.5` CPUs and `proxy` at `128 MiB` RAM / `0.35` CPUs, suitable for a compact 2 GB VPS.

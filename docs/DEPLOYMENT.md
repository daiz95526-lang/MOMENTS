# Deployment Guide — MOMENTS. 此刻

MOMENTS supports two strictly isolated build editions from the same codebase:

- **Private Edition (`VITE_DATA_MODE=api`)**: Connects to the Hono + SQLite backend, enforces `private_only` Argon2id session authentication by default, never bundles sample media (`dist/media` is excluded and asserted absent at build time), and serves private photos with `Cache-Control: private, no-store`.
- **Public Demo Edition (`VITE_DATA_MODE=sample`)**: Purely static SPA bundle containing only licensed public photography, offline 3D Earth textures, and CC0 synthesized audio. Contains zero `/api/v1` runtime code, sets zero cookies, and never touches a private archive.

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

**First-time Owner Password on a Public Server:**
Do **not** leave an uninitialized public server open for long. Immediately after containers report `healthy`, either:
1. Open `https://moments.example.com` and complete the Owner Initialization Gate right away, **or**
2. Set the password privately over SSH before exposing port 443:
   ```bash
   ./deploy/moments-set-password.sh
   ```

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

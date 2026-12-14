# Configuration Reference — MOMENTS. 此刻

MOMENTS follows a **secure-by-default** configuration model:
- No shared default passwords, session secrets, or hardcoded API tokens exist anywhere in the codebase.
- The backend binds to loopback (`127.0.0.1`) by default and refuses to store archive data inside the Git repository.
- Private archives default to `private_only` visibility with `HttpOnly`, `SameSite=Lax` opaque session cookies (256-bit random tokens hashed with SHA-256 in SQLite) and Argon2id password hashes.

Copy [`.env.example`](../.env.example) to `.env` to customize settings for your environment.

---

## Backend Runtime Variables

| Variable | Default | Description |
| --- | --- | --- |
| `MOMENTS_DATA_DIR` | `../MOMENTS-Data` | Absolute path to the archive root directory (`db/`, `vault/`, `backups/`). **Must be outside the Git repository.** |
| `MOMENTS_HOST` | `127.0.0.1` | Listen interface for the Hono API server. Docker Compose sets `0.0.0.0` inside an internal-only Docker network. |
| `MOMENTS_PORT` | `3001` | Listen port for the Hono API server. |
| `MOMENTS_COOKIE_SECURE` | `false` (`true` in Docker) | Sets the `Secure` flag on session cookies. **Must be `true` whenever serving over HTTPS.** |
| `MOMENTS_PRIVATE_DEPLOYMENT` | `false` (`true` in Docker) | Production safety rail: refuses startup unless `MOMENTS_COOKIE_SECURE=true`, storage is outside the repo, and site `accessMode` is `private_only`. |
| `MOMENTS_SESSION_TTL_HOURS` | `336` (14 days) | Session cookie validity duration in hours. |
| `MOMENTS_MIN_FREE_BYTES` | `268435456` (256 MiB) | Minimum free disk space safety floor enforced before initializing storage, importing media, or creating backups. |

---

## Frontend Build & Local Launcher Variables

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_DATA_MODE` | `sample` | Build/dev mode switch: `sample` (static public demo, zero API) or `api` (private archive mode, zero sample media). Use `npm run build:api` for cross-platform API builds. |
| `VITE_API_PROXY_TARGET` | `http://127.0.0.1:3001` | Target API URL used by Vite's dev/preview proxy. |
| `MOMENTS_WEB_HOST` | `127.0.0.1` | Listen interface for `npm run start:local`. |
| `MOMENTS_WEB_PORT` | `4173` | Listen port for `npm run start:local`. |

---

## Docker Compose & Caddy Variables

| Variable | Default | Used By | Description |
| --- | --- | --- | --- |
| `MOMENTS_IMAGE_TAG` | `local` | `compose.yaml` | Local image tag for `moments-api`, `moments-proxy`, and `moments-public`. |
| `MOMENTS_PROXY_PORT` | `8443` | `compose.yaml` | Host loopback port for local HTTPS (`https://127.0.0.1:<port>`). |
| `MOMENTS_STATE_DIR` | *(required with `compose.bind.yaml`)* | `compose.bind.yaml` | Host directory bound to `/state` (must exist on host, owned by UID/GID 1000, mode `0700`). |
| `MOMENTS_DOMAIN` | *(required with `compose.domain.yaml`)* | `compose.domain.yaml` | Public domain name for automatic Let's Encrypt HTTPS. |
| `MOMENTS_PUBLIC_IP` | *(required with `compose.private-ip.yaml`)* | `compose.private-ip.yaml` | Public IPv4 address for Let's Encrypt `shortlived` IP certificate. |
| `MOMENTS_API_CONTAINER` | `moments-api-1` | `deploy/*.sh` | Target container name for `deploy/cloud-backup.sh` and `deploy/moments-set-password.sh`. |
| `MOMENTS_BACKUP_RETAIN` | `5` | `deploy/cloud-backup.sh` | Number of rolling Manifest v2 backups to keep (minimum enforced floor: `1`). |
| `MOMENTS_BACKUP_MIN_FREE_MIB` | `1024` | `deploy/cloud-backup.sh` | Minimum free disk space in MiB required before running a scheduled Docker backup. |

---

## Public Export Audit Variables

| Variable | Default | Description |
| --- | --- | --- |
| `MOMENTS_FORBIDDEN_PATTERNS` | *(empty)* | Optional comma-separated list of custom strings (e.g., your own server IP or private identifiers) that `npm run export:public` will reject if found in the static Public Demo bundle. |

---

## Security Checklist for Public Deployments

1. Always serve Private Edition over trusted HTTPS (`compose.domain.yaml` or your own TLS reverse proxy).
2. Keep `MOMENTS_PRIVATE_DEPLOYMENT=true` and `MOMENTS_COOKIE_SECURE=true`.
3. Never expose port `3001` directly to the public Internet.
4. Initialize your owner password immediately after first boot using a strong unique password (10–128 characters).
5. Use `npm run set-password` or `./deploy/moments-set-password.sh` to rotate passwords; all prior sessions are immediately revoked.

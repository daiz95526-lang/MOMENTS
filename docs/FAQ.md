# Frequently Asked Questions — MOMENTS. 此刻

> **中文常见问题与故障排查：** 请直接阅读 [零基础中文图文教程 · 常见问题与故障排查](./BEGINNER-GUIDE.zh-CN.md#常见问题与故障排查)。

### Do I need a domain name or cloud server to use MOMENTS?
**No.** You can run MOMENTS completely locally on Windows, Linux, or macOS via native Node.js (`http://127.0.0.1:4173`, requires **Node.js `^22.13.0 || >=24.0.0`**, recommended **Node.js 24 LTS**) or Docker Compose (`https://localhost:8443`), with zero cloud dependencies or paid services.

### PowerShell blocks `npm` with an execution policy error (`npm.ps1 cannot be loaded`)
Do **not** disable Windows' global PowerShell execution policy. Use **`npm.cmd`** instead (e.g., `npm.cmd ci`, `npm.cmd run build:api`, `npm.cmd run start:local`), which runs safely under Windows' default policy.

### What is the difference between Demo Mode and Private Archive Mode?
- **Demo Mode (`npm run dev` / `VITE_DATA_MODE=sample`)** is a static showcase populated with 53 licensed Wikimedia Commons & NASA sample photographs. Changes are not saved to disk, and no backend API runs.
- **Private Archive Mode (`docker compose up -d --build` or `npm run build:api && npm run start:local`)** connects to your local SQLite database and lossless file vault, protected by your own Argon2id password, with full Studio import, curation, and backup capabilities.

### Is there a default password?
**No.** MOMENTS never ships with a shared default password. On first launch of a fresh archive, open the web UI to set your own owner password via the built-in initialization screen, or run `npm run set-password` (or `./deploy/moments-set-password.sh` for Docker).

### Why does MOMENTS refuse to store my archive inside the repository folder?
To eliminate the risk of accidentally committing private photographs, SQLite databases, or credentials to Git. Always keep `MOMENTS_DATA_DIR` outside the repository (the default for native runs is `../MOMENTS-Data`).

### Are my original photos modified or compressed when imported?
**Never.** Original files (JPEG, PNG, WebP, HEIC/HEIF) are stored verbatim in `vault/originals/` with SHA-256 verification. Responsive WebP display tiers are stored separately in `vault/derivatives/` and can be regenerated at any time.

### Does MOMENTS phone home or load maps/fonts from external CDNs?
**No.** All fonts (Inter, Noto Sans SC, Noto Serif SC), 3D Earth satellite textures (up to 8K + East Asia 21K regional HD), the city gazetteer, and built-in CC0 soundtracks are bundled locally. MOMENTS works 100% offline on a LAN or air-gapped machine.

### Why does my browser show a TLS certificate warning on `https://localhost:8443`?
In local Docker Compose mode, Caddy generates a local self-signed certificate (`tls internal`) so `Secure` session cookies work properly over HTTPS without requiring a domain name. For public servers with a domain, use [`compose.domain.yaml`](../compose.domain.yaml) for automatically trusted Let's Encrypt certificates.

### How do I reset my password if I forgot it?
If you have host/CLI access to your server or local machine:
- **Docker:** `./deploy/moments-set-password.sh`
- **Native:** `MOMENTS_DATA_DIR=/path/to/archive npm run set-password`
All existing sessions are revoked immediately when the password is updated.

### Are HEIC photos from iPhone supported?
**Yes.** MOMENTS decodes HEIC/HEIF with EXIF orientation normalization and preserves the original `.heic` file losslessly in `vault/originals/`. On Linux `x86_64` Docker images (or local machines with Python `pillow-heif`), it uses fast native decoding; otherwise it automatically falls back to its built-in `heic-convert` WebAssembly decoder.

# Known Limitations & Compatibility — MOMENTS. 此刻

MOMENTS is engineered for reliability and honesty about its boundaries. Please review the following known limitations before deploying in production.

---

## 1. Platform & Browser Compatibility

- **Desktop Chromium (Chrome / Edge):** Primary automated test and verification environment (Windows 11, WebGL2).
- **Mobile iOS / iPadOS Safari:** Designed with mobile safe-area insets, touch navigation, and render quality scaling, with informal manual checks during development, but **not** covered by automated WebKit browser CI.
- **macOS Safari & Firefox:** Standard Web APIs and WebGL2 are used, but automated cross-engine regression testing has not yet been established.
- **Low-power / Integrated GPUs:** In `High` or `Ultra` render quality on `/places`, the 3D Earth allocates an `8192×4096` RGBA8 atlas (~171 MiB VRAM with mipmaps) plus the regional HD atlas. Users on older integrated GPUs or constrained mobile devices should select `Auto`, `Eco` (2K), or `Balanced` (4K) in the top-bar Render Quality selector.

## 2. Functional & Scale Boundaries

- **Single-Owner Archive Model:** MOMENTS is designed as a personal or household single-owner archive (one owner credential per archive instance), not a multi-tenant SaaS platform.
- **Offline Earth Resolution:** The built-in offline satellite imagery provides macro global/regional/city-level exploration (~1.8 km/px in East Asia HD, 8K globally). It is **not** a street-level map. Non-East-Asia regions currently render using the 8K global layer.
- **Large Library Virtualization:** Studio's library grid uses cursor pagination and windowed rendering (designed for multi-thousand-item personal libraries; synthetic grid pagination has been exercised in automated tests, while multi-decade Timeline views with hundreds of events per month or thousands of simultaneous globe markers have not been stress-tested at tens-of-thousands scale).
- **Container & Deployment Verification Scope:** Standard `linux/amd64` Docker Compose (`compose.yaml` + `--profile demo`) and Windows/Ubuntu Node.js paths are covered by automated CI. `linux/arm64` container builds, live domain Let's Encrypt issuance (`compose.domain.yaml`), and public IPv4 short-lived certificate issuance (`compose.private-ip.yaml`) depend on target host architecture/network reachability and are not continuously tested in CI.
- **Still Photography Focus:** MOMENTS is focused on still photography (JPEG, PNG, WebP, HEIC/HEIF) and audio-backed Memory Cinema stories; native video transcoding/streaming is not implemented.

## 3. Known Minor Behavioral Notes

- **Cross-Tab Same-Owner Re-Login Race:** If a user opens a second tab on the same origin and explicitly signs in again (`owner → owner` session replacement) while the first tab has an in-flight private media request from the previous session, a late `401` on the first tab can briefly clear in-memory Blob previews and trigger an automatic reload. The new server session remains valid and both tabs recover automatically without re-entering credentials.
- **Volatile Memory Blob Cache Soft Threshold:** The in-tab private media Blob cache targets `96` entries / `48 MiB` as a soft limit (actively displayed items defer eviction up to a ~`72 MiB` hard ceiling; signing out immediately revokes all entries).
- **Static Public Demo 404 Semantics on SPA Hosts:** When hosting the static Public Demo Edition on generic SPA hosts (such as Cloudflare Pages), unmatched paths like `/api/v1/*` fall back to the static SPA `index.html` (`200`) unless host-level redirect/404 rules are added. (The included Docker `Caddyfile.public` explicitly returns `404` on `/api/*` and `405` on write methods.)
- **Interrupted Isolated Restore Lock:** Isolated restores create an OS-level exclusive lock file (`.moments-restore.lock`). If the host loses power or receives `SIGKILL` mid-restore, MOMENTS intentionally fails closed and refuses to auto-steal the lock; inspect for running processes and remove the stale lock file or choose a fresh empty target directory.
- **Downgrading Across Schema Migrations:** Always take a verified Manifest v2 backup before upgrading. Rolling back application code across database migrations requires restoring the matching pre-upgrade backup bundle.

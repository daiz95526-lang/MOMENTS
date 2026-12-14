# Technical Architecture — MOMENTS. 此刻

MOMENTS is a full-stack TypeScript application designed for **offline-first fidelity**, **strict privacy isolation**, and **long-term archive durability**.

---

## 1. High-Level System Overview

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Browser Client (React 19 + TypeScript + Vite 6)                     │
│  ├── Pages: Home, Explore, Timeline, Places (Three.js), Memories,    │
│  │          Memory Cinema, Studio                                    │
│  ├── Unified Load Scheduler (src/net/loadScheduler.ts)               │
│  │   Priority queue · Preview-first · Volatile session Blob cache    │
│  ├── Session Lifecycle (src/auth/sessionLifecycle.ts)                │
│  │   BFCache guard · Cross-tab logout/401 revocation · Epoch fencing │
│  └── Data Mode Boundary (src/data/modeRuntime.{api,sample}.ts)       │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTPS (Caddy 2.11) or local loopback
┌───────────────────────────────▼──────────────────────────────────────┐
│  Backend API (Node 24 + Hono + Drizzle ORM)                          │
│  ├── Auth & Access: Argon2id + HttpOnly opaque sessions + CSRF guard │
│  ├── Visibility: Default `private_only`, `Cache-Control: private,    │
│  │               no-store`, `Vary: Cookie` on all private media      │
│  ├── Media Pipeline: Sharp (WebP tiers) + ExifTool + HEIC decoder    │
│  └── Protection Engine: Manifest v2 online backups + isolated restore│
└───────────────────────────────┬──────────────────────────────────────┘
                                │ Physical separation outside repo
┌───────────────────────────────▼──────────────────────────────────────┐
│  Isolated Archive Storage (MOMENTS_DATA_DIR)                         │
│  ├── db/moments.db (SQLite WAL + FTS5)                               │
│  └── vault/{originals,derivatives,audio,trash} + backups/            │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 2. Core Engineering Pillars

### Dual-Mode Build Isolation (`VITE_DATA_MODE`)
- Configured in [`vite.config.ts`](../vite.config.ts) via two custom Vite plugins:
  - `momentsDataModePlugin` resolves `src/data/modeRuntime` at build time to either `modeRuntime.api.ts` or `modeRuntime.sample.ts`, ensuring API client code is completely tree-shaken from Public Demo builds.
  - `momentsPublicAssetsPlugin` copies only shared assets (`favicon.svg`, `textures/`, `audio/`) into `dist/` for API builds—strictly excluding `public/media/`.

### Single-Source Media URL Contract (`shared/mediaUrls.ts`)
- Both backend and frontend share one canonical URL builder (`shared/mediaUrls.ts`), verified by unit tests (`server/services/mediaUrlContract.test.ts`) and custom ESLint AST rules (`eslint.config.js`) to prevent bypassing authenticated media routes.

### Unified Resource Scheduler & Volatile Session Blob Cache (`src/net/loadScheduler.ts`)
- Coordinates image loading across cards, galleries, lightboxes, and Memory Cinema with priority escalation, staged timeouts (connection/stall/total), and preview-before-HD scheduling.
- In Private Edition, authenticated images are fetched with `no-store` and held only in an in-tab volatile memory Blob URL cache tagged with the current session epoch.
- On logout, cross-tab `BroadcastChannel` / `storage` sign-out, BFCache restore, or an authenticated media `401`, `sessionLifecycle.ts` immediately masks private UI, revokes all Blob URLs, tears down imperative overlays (PhotoSwipe), and advances the session epoch so late in-flight responses cannot repopulate memory.

### Offline 3D Earth LOD Engine (`src/components/globe/EarthGlobeEngine.ts`)
- Built directly on Three.js with custom GLSL atmosphere, day/night terminator, specular ocean, and animated cloud shaders.
- Progressive resolution pipeline: instant 1K/2K first paint → viewport-prioritized 8K global 4×2 spatial WebP tiles → 21K-equivalent East Asia 2×2 regional HD tiles (`95°E–145°E, 10°N–50°N`), controlled by five user-selectable render quality tiers (`Auto` / `Eco` / `Balanced` / `High` / `Ultra`).
- Zero external map tile servers or geocoding APIs at runtime.

### Lossless Vault & Manifest v2 Backup Engine (`server/media/`)
- Imported photos are hashed (SHA-256), stored verbatim in `vault/originals/` (never overwritten), and processed into multi-tier sRGB WebP derivatives (`480`, `960`, `1600`, `2560`, `ambient`).
- Backups use SQLite's online backup API (`better-sqlite3` `.backup()`), bundle all referenced originals and private audio tracks into a staging directory, verify 3-way consistency against the snapshot, and atomically promote the verified bundle.

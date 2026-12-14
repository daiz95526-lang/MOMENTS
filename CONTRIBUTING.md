# Contributing to MOMENTS. 此刻

Thank you for your interest in contributing to **MOMENTS. 此刻**.

## Development Setup

Requirements:
- Node.js `>= 22.0.0` (CI-verified on **Node 24 LTS**; ESLint 10 dev tooling requires `^20.19.0 || ^22.13.0 || >=24`)
- npm `>= 10.0.0`

```bash
npm ci
```

Run the interactive Demo Mode (no backend or personal data required):

```bash
npm run dev
```

Run the Private Archive backend + frontend locally:

```bash
# Terminal 1 (stores data outside the repo in ../MOMENTS-Data by default, or set MOMENTS_DATA_DIR)
npm run dev:server

# Terminal 2 (Linux/macOS)
VITE_DATA_MODE=api npm run dev

# Terminal 2 (Windows PowerShell)
$env:VITE_DATA_MODE='api'; npm run dev
```

## Quality Gates

Before opening a pull request, please ensure all checks pass:

```bash
npm run typecheck
npm run lint
npm test
npm run test:media-contract
npm run build:api
```

## Architectural Boundaries to Preserve

1. **Code / Data Physical Separation**: Never place personal databases, backups, or private photographs inside the repository. `server/config.ts` enforces that `MOMENTS_DATA_DIR` sits outside the Git working tree.
2. **Private-by-Default Security**: Private archives default to `private_only`, require Argon2id-authenticated HttpOnly sessions, serve media with `Cache-Control: private, no-store`, and route all media URLs through the single-source contract (`shared/mediaUrls.ts`).
3. **Sample / Private Build Isolation**: `VITE_DATA_MODE=api` builds must never include `public/media/`. `VITE_DATA_MODE=sample` builds must never reference `/api/v1` in the entry bundle.
4. **Offline-First & Zero Telemetry**: Do not introduce runtime external map tiles, font CDNs, analytics, or third-party tracking scripts.
5. **Asset Licensing**: Every third-party visual, audio, or font asset added to the repository must have a verified redistribution-compatible license documented in `CREDITS.md` and `THIRD_PARTY_NOTICES.md`.

## Submitting Changes

- Keep pull requests focused and well-scoped.
- Update relevant documentation in `docs/` when changing configuration, deployment, or user-facing workflows.
- Include sanitized test evidence; never attach personal photographs, private cookies, or credentials.

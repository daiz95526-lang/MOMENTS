# Data Lifecycle, Backups, Recovery & Upgrades — MOMENTS. 此刻

Your photographs and memories are the most valuable asset in MOMENTS. The storage layer is engineered around **lossless preservation**, **physical separation from application code**, and **cryptographically verified backups**.

---

## 1. Where Your Data Lives

MOMENTS enforces that `MOMENTS_DATA_DIR` always sits **outside** the Git repository.

```text
<MOMENTS_DATA_DIR>/
├── db/
│   ├── moments.db              # SQLite database (WAL mode + FTS5 search index)
│   ├── moments.db-wal / -shm   # Active WAL journals (never copy raw while running!)
├── vault/
│   ├── originals/              # Immutable lossless original photographs (SHA-256 indexed)
│   ├── derivatives/            # Regenerable multi-tier WebP derivatives (480..2560 + ambient)
│   ├── audio/                  # Uploaded private Memory Cinema audio tracks
│   └── trash/                  # Soft-deleted items (recoverable)
└── backups/
    └── backup-YYYY-MM-DD.../   # Self-contained Manifest v2 consistent backup bundles
```

### Docker Containers vs. Data Volumes (Read Carefully!)

- **Removing or recreating containers (`docker compose down` / `docker compose up -d --build`) does NOT delete your photos or database.** Your archive lives in the named Docker volume `moments-data` (or your host bind-mount directory if using `compose.bind.yaml`), and TLS certificates live in `caddy-data`.
- **DANGER:** Running `docker compose down -v` or `docker volume rm moments_moments-data` **permanently destroys** the named volume and all data inside it if you do not have an off-machine backup. Never pass `-v` unless intentionally wiping a test instance.
- **Keep `caddy-data` across upgrades:** Especially when using Let's Encrypt HTTPS (`compose.domain.yaml` or `compose.private-ip.yaml`), deleting `caddy-data` forces re-issuance and can hit ACME rate limits.

---

## 2. Creating Consistent Backups (Manifest v2)

Never back up a live SQLite database with plain `cp` or `rsync` while MOMENTS is running—that can corrupt WAL transactions. Always use MOMENTS' online consistent backup engine, which creates an atomic SQLite snapshot, copies every referenced original photo and private audio file, skips regenerable WebP derivatives to save space, and writes SHA-256 digests for every file into `manifest.json` (Manifest v2).

### Option A: From Studio UI
Open **Studio → Backups** and click **Create Backup**. You can inspect checksums and run read-only verification right from the UI.

### Option B: Native CLI (Windows / Linux)
```bash
# Uses MOMENTS_DATA_DIR (or ../MOMENTS-Data by default)
npm run backup:local
```

### Option C: Docker Compose
```bash
# On-demand backup inside the running API container
docker exec moments-api-1 node --import tsx scripts/backup_local.ts

# Or use the automated rolling-retention helper (ideal for cron)
MOMENTS_BACKUP_RETAIN=5 ./deploy/cloud-backup.sh
```

> **Off-Machine Backup Recommendation:** Periodically copy verified `backup-YYYY-MM-DD...` directories from `<MOMENTS_DATA_DIR>/backups/` (or `docker cp moments-api-1:/state/archive/backups/<bundle> ./`) to an external drive or separate storage location.

---

## 3. Verifying & Restoring a Backup (Isolated Restore)

MOMENTS follows a **fail-closed, non-destructive restore model**: restores never overwrite a live running archive. Instead, a backup bundle is verified and restored into a brand-new **isolated empty directory**.

### Step 1: Verify Bundle Integrity (Read-Only)
```bash
npm run restore:verify -- --bundle /path/to/backup-2026-12-14T06-07-57-481Z
```
Checks:
- `manifest.json` schema & Manifest v2 integrity
- SQLite `integrity_check=ok` and `foreign_key_check` = 0
- Byte-for-byte SHA-256 match of the database snapshot, every original photograph, and every private audio track
- Zero path traversal or symlink escapes

### Step 2: Execute Isolated Restore
```bash
npm run restore:apply \
  -- --bundle /path/to/backup-2026-12-14T06-07-57-481Z \
  --target /path/to/moments-restored
```
This restores `db/moments.db`, `vault/originals/`, and `vault/audio/` into the empty target directory and runs a post-restore 3-way consistency verification.

### Step 3: Start & Regenerate WebP Derivatives
Point `MOMENTS_DATA_DIR` to the restored directory, start MOMENTS, and regenerate display WebP derivatives (which are excluded from backups to keep backup size small):
```bash
MOMENTS_DATA_DIR=/path/to/moments-restored npm run ingest -- --rebuild
```
*(Or click **Rebuild Missing Derivatives** in Studio → Health.)*

---

## 4. Upgrading MOMENTS Safely

1. **Create and verify a backup first** (`npm run backup:local` or `./deploy/cloud-backup.sh`).
2. Pull the new release code:
   ```bash
   git pull origin main
   ```
3. **Docker Compose:**
   ```bash
   docker compose up -d --build
   ```
   SQLite schema migrations run automatically and idempotently on API startup (`openDatabase(..., { migrate: true })`).
4. **Native Windows / Linux:**
   ```bash
   npm ci
   npm run build:api
   npm run start:local
   ```
5. **Rollback Caution:** Application code rollbacks across database schema migrations are **not** automatically backward-compatible. If you ever need to downgrade across a schema change, restore the matching pre-upgrade backup bundle into an isolated directory and point the older version at it.

---

## 5. Uninstalling

- **Native:** Stop the Node process and remove the repository folder. Your personal archive at `MOMENTS_DATA_DIR` remains untouched until you manually move or delete it.
- **Docker Compose:**
  - Stop and remove containers while **keeping your archive data**: `docker compose down`
  - Permanently delete containers **and** named volumes (irreversible!): `docker compose down -v`

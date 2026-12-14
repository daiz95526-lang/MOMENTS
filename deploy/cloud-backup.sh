#!/bin/sh
# MOMENTS consistent Manifest v2 backup + rolling retention for Docker Compose deployments.
# Executes SQLite consistent online backup inside the running API container
# (never raw-copies a live SQLite database file) and prunes oldest bundles beyond RETAIN.
#
# Usage (manual or cron):
#   MOMENTS_API_CONTAINER=moments-api-1 MOMENTS_BACKUP_RETAIN=5 ./deploy/cloud-backup.sh
set -eu

CONTAINER="${MOMENTS_API_CONTAINER:-moments-api-1}"
RETAIN="${MOMENTS_BACKUP_RETAIN:-5}"
MIN_FREE_MIB="${MOMENTS_BACKUP_MIN_FREE_MIB:-1024}"

if ! docker inspect --format '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q '^true$'; then
  echo "$(date -Is) ERROR container $CONTAINER is not running; backup skipped" >&2
  exit 1
fi

FREE_MIB=$(docker exec "$CONTAINER" df -Pm /state/archive | awk 'NR==2 {print $4}')
if [ "${FREE_MIB:-0}" -lt "$MIN_FREE_MIB" ]; then
  echo "$(date -Is) WARN free disk ${FREE_MIB}MiB < ${MIN_FREE_MIB}MiB; skipping backup" >&2
  exit 1
fi

OUT=$(docker exec "$CONTAINER" node --import tsx scripts/backup_local.ts 2>&1) || {
  echo "$(date -Is) ERROR backup_local.ts failed: $OUT" >&2
  exit 1
}

BUNDLE=$(printf '%s' "$OUT" | grep -oE 'backup-[0-9T-]+Z' | head -n 1 || echo "unknown")
echo "$(date -Is) OK created consistent Manifest v2 backup: $BUNDLE (free=${FREE_MIB}MiB)"

# Rolling retention inside /state/archive/backups (always keeps at least 1 backup)
if [ "$RETAIN" -lt 1 ]; then
  RETAIN=1
fi
docker exec "$CONTAINER" sh -c '
  dir="/state/archive/backups"
  retain="$1"
  [ -d "$dir" ] || exit 0
  old_list=$(ls -1dt "$dir"/backup-* 2>/dev/null | tail -n +"$((retain + 1))" || true)
  for old in $old_list; do
    [ -d "$old" ] || continue
    rm -rf "$old"
    echo "PRUNE removed old backup: $(basename "$old")"
  done
' _ "$RETAIN"

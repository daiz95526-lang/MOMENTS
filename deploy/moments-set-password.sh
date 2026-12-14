#!/bin/sh
# Safe interactive owner password setup/rotation for a running MOMENTS Docker container.
# Reads the password silently from /dev/tty (no echo, no shell history),
# pipes it over stdin into the API container to hash with Node Argon2id,
# updates SQLite owner_credentials, and revokes all existing login sessions.
#
# Usage:
#   ./deploy/moments-set-password.sh
#   ./deploy/moments-set-password.sh --lock-random
set -eu

CONTAINER="${MOMENTS_API_CONTAINER:-moments-api-1}"

if ! docker inspect --format '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q '^true$'; then
  echo "Error: container $CONTAINER is not running." >&2
  echo "Hint: set MOMENTS_API_CONTAINER if your Compose project name differs." >&2
  exit 1
fi

if [ "${1:-}" = "--lock-random" ]; then
  exec docker exec -i "$CONTAINER" node --import tsx scripts/set_password.ts --lock-random
fi

if [ ! -r /dev/tty ]; then
  echo "Error: interactive TTY required (e.g. connect with ssh -t)." >&2
  exit 1
fi

echo "=== MOMENTS — Owner Password Setup / Rotation ===" > /dev/tty
echo "Requirement: 10-128 characters. Input is hidden." > /dev/tty

OLD_STTY=$(stty -g < /dev/tty)
trap 'stty "$OLD_STTY" < /dev/tty 2>/dev/null || true' EXIT INT TERM

stty -echo < /dev/tty
printf "Enter new owner password: " > /dev/tty
IFS= read -r PW1 < /dev/tty
printf "\nConfirm new owner password: " > /dev/tty
IFS= read -r PW2 < /dev/tty
printf "\n" > /dev/tty
stty "$OLD_STTY" < /dev/tty

if [ "$PW1" != "$PW2" ]; then
  echo "Error: passwords do not match. No changes were made." >&2
  exit 1
fi

LEN=$(printf '%s' "$PW1" | wc -c | tr -d ' ')
if [ "$LEN" -lt 10 ] || [ "$LEN" -gt 128 ]; then
  echo "Error: password length must be between 10 and 128 bytes (got ${LEN})." >&2
  exit 1
fi

printf '%s\n' "$PW1" | docker exec -i "$CONTAINER" node --import tsx scripts/set_password.ts --stdin
unset PW1 PW2

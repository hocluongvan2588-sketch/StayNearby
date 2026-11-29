#!/usr/bin/env bash
#
# P9B P1-08 — nightly logical backup (free tier: pg_dump, no vendor needed).
#
#   DATABASE_URL=postgres://... BACKUP_PASSPHRASE=... npm run db:backup
#
# What it does:
#   1. pg_dump -Fc (custom format, restorable with pg_restore).
#   2. Encrypts with gpg AES-256 when BACKUP_PASSPHRASE is set. An unencrypted
#      dump never leaves the host: guest PII + payment references.
#   3. Writes a manifest the preflight check reads (freshness gate).
#   4. Keeps BACKUP_RETENTION_DAYS (default 14) worth of dumps.
#
# Where the file goes:
#   BACKUP_DIR (default ./backups). Point it at a different disk/volume/bucket
#   mount than the database — "independent of the DB" is the requirement.
#
# This script never prints the database URL or the passphrase.
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "[backup] DATABASE_URL is not set — refusing to dump the local PGlite dev DB." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-$(pwd)/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="$BACKUP_DIR/vietnomad-$STAMP.dump"

mkdir -p "$BACKUP_DIR"
umask 077

echo "[backup] dumping to $BASE"
pg_dump --format=custom --no-owner --no-privileges --file="$BASE" "$DATABASE_URL"

SIZE_BEFORE=$(wc -c < "$BASE")

if [[ -n "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "[backup] encrypting (AES-256)"
  gpg --batch --yes --quiet \
    --passphrase "$BACKUP_PASSPHRASE" \
    --symmetric --cipher-algo AES256 \
    --output "$BASE.gpg" "$BASE"
  shred -u "$BASE" 2>/dev/null || rm -f "$BASE"
  FINAL="$BASE.gpg"
else
  echo "[backup] WARNING: BACKUP_PASSPHRASE not set — dump is NOT encrypted." >&2
  FINAL="$BASE"
fi

# Verify the artefact is readable before declaring success.
if [[ "$FINAL" == *.gpg ]]; then
  gpg --batch --quiet --passphrase "$BACKUP_PASSPHRASE" --decrypt "$FINAL" > /dev/null
else
  pg_restore --list "$FINAL" > /dev/null
fi

SIZE=$(wc -c < "$FINAL")
SHA=$(shasum -a 256 "$FINAL" | awk '{print $1}')

cat > "$BACKUP_DIR/manifest.json" <<JSON
{
  "takenAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "file": "$(basename "$FINAL")",
  "encrypted": $([[ "$FINAL" == *.gpg ]] && echo true || echo false),
  "bytes": $SIZE,
  "bytesBeforeEncryption": $SIZE_BEFORE,
  "sha256": "$SHA",
  "retentionDays": $RETENTION_DAYS,
  "tool": "pg_dump --format=custom"
}
JSON

echo "[backup] ok: $(basename "$FINAL") ($SIZE bytes, sha256 ${SHA:0:12}…)"

find "$BACKUP_DIR" -maxdepth 1 -name 'vietnomad-*.dump*' -type f -mtime "+$RETENTION_DAYS" -print -delete | sed 's/^/[backup] pruned /'

# Restore drill reminder: run `npm run db:restore -- <file>` into a scratch
# database at least once per quarter (docs/backup-restore.md).

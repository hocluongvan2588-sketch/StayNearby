#!/usr/bin/env bash
#
# P9B P1-08 — restore drill / disaster recovery.
#
#   RESTORE_DATABASE_URL=postgres://scratch... RESTORE_CONFIRM=yes \
#     npm run db:restore -- backups/vietnomad-20261201T020000Z.dump.gpg
#
# Safety rules baked in:
#   * refuses to run without RESTORE_CONFIRM=yes (this wipes the target schema);
#   * refuses to restore into the same URL the app uses (RESTORE_DATABASE_URL is
#     a separate scratch database — never restore over production by accident);
#   * decrypts only when the file ends in .gpg (needs BACKUP_PASSPHRASE);
#   * prints row counts afterwards so the drill has evidence.
set -euo pipefail

FILE="${1:-}"
if [[ -z "$FILE" || ! -f "$FILE" ]]; then
  echo "Usage: npm run db:restore -- <backup-file>" >&2
  exit 1
fi
if [[ "${RESTORE_CONFIRM:-}" != "yes" ]]; then
  echo "[restore] set RESTORE_CONFIRM=yes to acknowledge this destroys the target database." >&2
  exit 1
fi
if [[ -z "${RESTORE_DATABASE_URL:-}" ]]; then
  echo "[restore] RESTORE_DATABASE_URL is required (use a scratch database)." >&2
  exit 1
fi
if [[ -n "${DATABASE_URL:-}" && "$RESTORE_DATABASE_URL" == "$DATABASE_URL" ]]; then
  echo "[restore] target equals the live DATABASE_URL — refusing." >&2
  exit 1
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

SOURCE="$FILE"
if [[ "$FILE" == *.gpg ]]; then
  if [[ -z "${BACKUP_PASSPHRASE:-}" ]]; then
    echo "[restore] BACKUP_PASSPHRASE is required to decrypt this file." >&2
    exit 1
  fi
  echo "[restore] decrypting"
  gpg --batch --quiet --passphrase "$BACKUP_PASSPHRASE" --decrypt "$FILE" > "$WORK/restore.dump"
  SOURCE="$WORK/restore.dump"
fi

echo "[restore] dropping and recreating public schema on the target"
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -c 'DROP SCHEMA IF EXISTS public CASCADE' -c 'CREATE SCHEMA public'

echo "[restore] restoring $(basename "$FILE")"
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$RESTORE_DATABASE_URL" "$SOURCE"

echo "[restore] evidence:"
psql "$RESTORE_DATABASE_URL" -q -c "
  SELECT 'bookings' AS table, COUNT(*) FROM bookings
  UNION ALL SELECT 'payment_transactions', COUNT(*) FROM payment_transactions
  UNION ALL SELECT 'refund_requests', COUNT(*) FROM refund_requests
  UNION ALL SELECT 'users', COUNT(*) FROM users
  UNION ALL SELECT 'room_night_locks', COUNT(*) FROM room_night_locks
  UNION ALL SELECT 'schema_migrations', COUNT(*) FROM schema_migrations;"

echo "[restore] done. Record the drill (date, file, row counts) in docs/backup-restore.md."

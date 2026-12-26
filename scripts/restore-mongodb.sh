#!/usr/bin/env bash
set -euo pipefail

# Ghost Request MongoDB restore script with optional checksum verification.
# Usage:
#   MONGODB_URI="mongodb://user:pass@host:27017/ghost-request?authSource=admin" \
#   ./scripts/restore-mongodb.sh ./backups/ghost-request-YYYYMMDDTHHMMSSZ.archive.gz [--drop]

: "${MONGODB_URI:?MONGODB_URI must be set}"

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup-archive.gz> [--drop]" >&2
  exit 1
fi

ARCHIVE_PATH="$1"
DROP_FLAG=""
if [ "${2:-}" = "--drop" ]; then
  DROP_FLAG="--drop"
fi

if [ ! -f "${ARCHIVE_PATH}" ]; then
  echo "Error: backup archive not found: ${ARCHIVE_PATH}" >&2
  exit 1
fi

if ! command -v mongorestore >/dev/null 2>&1; then
  echo "Error: mongorestore is not installed in PATH." >&2
  exit 1
fi

CHECKSUM_PATH="${ARCHIVE_PATH}.sha256"
if [ -f "${CHECKSUM_PATH}" ]; then
  echo "Verifying archive checksum..."
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "${CHECKSUM_PATH}"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c "${CHECKSUM_PATH}"
  fi
else
  echo "Warning: checksum file ${CHECKSUM_PATH} not found; skipping integrity check." >&2
fi

echo "Restoring MongoDB backup from ${ARCHIVE_PATH} ..."
# shellcheck disable=SC2086
mongorestore \
  --uri="${MONGODB_URI}" \
  --gzip \
  --archive="${ARCHIVE_PATH}" \
  ${DROP_FLAG}

echo "Restore completed successfully."

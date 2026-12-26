#!/usr/bin/env bash
set -euo pipefail

# Ghost Request MongoDB backup script (mongodump gzip archive + SHA-256 checksum).
# Usage:
#   MONGODB_URI="mongodb://user:pass@host:27017/ghost-request?authSource=admin" \
#   BACKUP_DIR="./backups" \
#   RETENTION_DAYS=14 \
#   ./scripts/backup-mongodb.sh

: "${MONGODB_URI:?MONGODB_URI must be set}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE_PATH="${BACKUP_DIR}/ghost-request-${TIMESTAMP}.archive.gz"
CHECKSUM_PATH="${ARCHIVE_PATH}.sha256"

if ! command -v mongodump >/dev/null 2>&1; then
  echo "Error: mongodump is not installed in PATH." >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
umask 077

echo "Creating MongoDB backup at ${ARCHIVE_PATH} ..."
mongodump \
  --uri="${MONGODB_URI}" \
  --gzip \
  --archive="${ARCHIVE_PATH}"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "${ARCHIVE_PATH}" > "${CHECKSUM_PATH}"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "${ARCHIVE_PATH}" > "${CHECKSUM_PATH}"
fi

# Prune local backup archives older than RETENTION_DAYS
find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name 'ghost-request-*.archive.gz' -o -name 'ghost-request-*.archive.gz.sha256' \) -mtime "+${RETENTION_DAYS}" -delete

echo "Backup completed successfully: ${ARCHIVE_PATH}"

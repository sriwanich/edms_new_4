#!/bin/bash
set -e

# ==========================================================
# EDMS Rollback Script for Plesk Production
# Usage:
#   ./scripts/rollback.sh frontend [backup_timestamp]
#   ./scripts/rollback.sh backend  [backup_timestamp]
# ==========================================================

TARGET=$1
BACKUP_TAG=$2

VHOST_PATH="/var/www/vhosts/${DOMAIN:-edms.local}"
BACKUP_DIR="${VHOST_PATH}/backups/releases"

if [ -z "$TARGET" ]; then
    echo "❌ Usage: $0 [frontend|backend] [timestamp]"
    exit 1
fi

echo "🔄 Initiating rollback for: ${TARGET}..."

if [ "$TARGET" == "frontend" ]; then
    if [ -d "${BACKUP_DIR}/frontend_${BACKUP_TAG}" ]; then
        echo "📦 Restoring frontend from: ${BACKUP_DIR}/frontend_${BACKUP_TAG}"
        rsync -av --delete "${BACKUP_DIR}/frontend_${BACKUP_TAG}/" "${VHOST_PATH}/httpdocs/"
        echo "✅ Frontend rollback completed successfully."
    else
        echo "⚠️ Target backup not found: ${BACKUP_DIR}/frontend_${BACKUP_TAG}"
        echo "Available backups:"
        ls -la "${BACKUP_DIR}" | grep "frontend_"
        exit 1
    fi
elif [ "$TARGET" == "backend" ]; then
    if [ -f "${BACKUP_DIR}/server_${BACKUP_TAG}.cjs" ]; then
        echo "📦 Restoring server bundle from: ${BACKUP_DIR}/server_${BACKUP_TAG}.cjs"
        cp "${BACKUP_DIR}/server_${BACKUP_TAG}.cjs" "${VHOST_PATH}/api-service/dist/server.cjs"
        pm2 reload deploy/ecosystem.config.cjs --update-env
        echo "✅ Backend API rollback and reload completed successfully."
    else
        echo "⚠️ Target server backup not found: ${BACKUP_DIR}/server_${BACKUP_TAG}.cjs"
        exit 1
    fi
fi

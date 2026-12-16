#!/usr/bin/env bash
# alcop-backup-cron.sh — Backup diario de alcop_prd (pg_dump custom + sha256), retención 14 días.
# Instalado en el VPS PRD como /root/alcop-backup-cron.sh, junto a /root/02-backup-db.sh.
# Crontab de root (TZ del VPS = America/Santiago):
#   30 3 * * * /root/alcop-backup-cron.sh >> /root/backups/alcop/cron.log 2>&1
# Si se recrea el recurso Postgres en Coolify, cambiar el nombre del contenedor (= UUID del recurso).
set -euo pipefail
bash /root/02-backup-db.sh wyplgkqrkwtemjwbcd78cwba
find /root/backups/alcop -name "alcop_*.dump*" -mtime +14 -delete
# TODO (stand by 15-12-2026): copia offsite a OneDrive (analitica@alcop.cl) vía rclone —
#   rclone copy /root/backups/alcop onedrive:ALCOP-Backups-PRD --include "alcop_*.dump*"
#   rclone delete onedrive:ALCOP-Backups-PRD --min-age 30d

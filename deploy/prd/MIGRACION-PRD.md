# ALCOP PRD — estado, operación y recuperación

> Actualizado 15-12-2026. PRD **en marcha** en el VPS del cliente (Namecheap, `server1.alcop.cl`, 153.79.251.113,
> 4 vCPU / 6 GB RAM / 118 GB) con Coolify 4.x. QA (203.161.62.165, `docker-compose.qa.yml`) queda solo como respaldo.

## 1. Qué corre y dónde vive su configuración

Patrón VIAIN: **recursos separados en Coolify** (no un Compose único). Proyecto `ALCOP`, ambiente `production`, todos en
la red `coolify`: la API llega a la BD y a Redis por el hostname interno (= UUID del recurso).

| Recurso Coolify | Tipo | Imagen / origen | Puerto | Dominio | UUID |
|---|---|---|---|---|---|
| `alcop_postgres` | Database → PostgreSQL | `postgres:18-alpine` | 5432 interno · **5434 público** | — | `wyplgkqrkwtemjwbcd78cwba` |
| `alcop_redis` | Database → Redis | `redis:8` | 6379 interno | — | `asfvuii7zhcfxkc8iu1veeds` |
| `alcop-api` | Application → Dockerfile | repo `cdvviainf/ALCOP` `main`, base dir `/alcop-api` | 3001 | `https://api.alcop.cl` | `usykqvai8cgglyzfh77vducx` |
| `alcop-web` | Application → Dockerfile | mismo repo, base dir `/alcop-web` | 3000 | `https://app.alcop.cl` | `drziztqiuvuusbfzdl2catry` |

**Dónde está cada cosa:**

| Qué | Dónde | Cómo se cambia |
|---|---|---|
| Env vars, dominios, puertos, watch paths, límites | UI de Coolify (persistido en `coolify-db`) | UI → Redeploy. Nombres de variables: `.env.prd.example` |
| Cómo se construye cada imagen | `alcop-api/Dockerfile`, `alcop-web/Dockerfile` (repo) | push a `main` |
| Compose generado por Coolify | VPS `/data/coolify/applications/<uuid>/` y `/data/coolify/databases/<uuid>/` | **No editar a mano** — Coolify lo reescribe en cada deploy |
| Datos | volúmenes `postgres-data-wyplgkqrkwtemjwbcd78cwba`, `redis-data-asfvuii7zhcfxkc8iu1veeds` | — |
| Backups | VPS `/root/backups/alcop/` (§4) | — |

`docker-compose.qa.yml` es solo QA; `docker-compose.yml` es solo desarrollo local. **Ninguno se usa en PRD.**

## 2. Deploy

- **Deploy MANUAL**: en Coolify, `alcop-api` y `alcop-web` tienen *Auto Deploy* **desactivado** (verificado 16-12-2026 en
  la BD de Coolify: ningún deploy vino por webhook). Un push a `main` **no** despliega: hay que presionar **Deploy** en
  cada recurso. Si se activa Auto Deploy, los watch paths (`alcop-api/**`, `alcop-web/**`) evitan rebuilds cruzados.
- Al arrancar, la API corre `prisma migrate deploy` (aplica migraciones pendientes) y omite el seed
  (`SEED_ON_START=false`). Logs esperados: `All migrations have been successfully applied` + `Seed omitido`.
- Cambiar `NEXT_PUBLIC_*` exige **rebuild** del web (se embeben en el bundle) y nuevo build EAS de la app.
- Verificación post-deploy: `API=https://api.alcop.cl WEB=https://app.alcop.cl bash deploy/prd/04-smoke-test.sh`.
- Antes de un cambio de esquema delicado: dump manual (§4).

## 3. Datos

- Todo vive en Postgres (fotos y PDF en `bytea`); no hay volúmenes de archivos. Redis es cola/caché, no se respalda.
- 27-11-2026: restore de los datos de QA. **15-12-2026: arranque "desde 0"** con `05-reset-transaccional.sql`
  (se borró lo transaccional del desarrollo; quedan los maestros y los 136 registros importados de MS Forms).
  Backups previos al reset: `alcop_wyplgkqrkwtemjwbcd78cwba_20261215-212317.dump` (VPS y Mac de Christian).
- Seed: nunca reactivar el seed completo en PRD (pisa catálogos y recrea obras demo). Datos nuevos → script puntual
  idempotente que solo cree lo faltante.

## 4. Backups

- **Diario 03:30 (America/Santiago)** por cron de root: `/root/alcop-backup-cron.sh` (versionado en
  `deploy/prd/alcop-backup-cron.sh`) → `02-backup-db.sh` → `/root/backups/alcop/alcop_<uuid>_<fecha>.dump` + `.sha256`.
  Retención 14 días. Log: `/root/backups/alcop/cron.log`. Revisar: `tail /root/backups/alcop/cron.log`.
- Dump manual: `ssh root@153.79.251.113 'bash /root/02-backup-db.sh wyplgkqrkwtemjwbcd78cwba'`.
- Verificar que un dump sirve: `docker exec -i wyplgkqrkwtemjwbcd78cwba pg_restore --list < <archivo>.dump | head`.
- **Pendiente — copia fuera del VPS (stand by 15-12-2026):** OneDrive con la cuenta de servicio `analitica@alcop.cl`
  vía `rclone` (ya instalado en el VPS). Bloqueado: el tenant M365 de ALCOP exige **consentimiento de administrador**
  para la app rclone. Al destrabarse: `rclone config` en un Mac (remote `onedrive`) → copiar `rclone.conf` al VPS →
  activar las líneas TODO de `alcop-backup-cron.sh` (carpeta `ALCOP-Backups-PRD`, retención 30 días) → probar restore.
- Coolify Scheduled Backups **no** está activo (se usa el cron). No mezclar ambos.

## 5. Recuperación si se pierde el VPS

Lo que **sí** está fuera del VPS: el código (GitHub), este runbook, `.env.prd.example` (nombres, sin valores), la app
(EAS). Lo que **no** (hasta activar §4 offsite): los backups y los secretos de Coolify. Pasos:

1. VPS nuevo (≥ 2 vCPU / 4 GB / 40 GB) → `scp deploy/prd/01-bootstrap-vps.sh root@<IP>:/root/ && ssh root@<IP> 'bash /root/01-bootstrap-vps.sh'`
   → crear admin de Coolify en `http://<IP>:8000`.
2. Coolify: Sources → GitHub App con acceso a `cdvviainf/ALCOP`; New Project `ALCOP` → env `production`.
3. Recrear los 4 recursos de §1 con la misma configuración (imágenes, base dirs, puertos, dominios, watch paths).
   Los UUID serán nuevos: actualizar `DATABASE_URL`/`REDIS_URL` con las "URL (internal)" de los recursos nuevos, el
   nombre del contenedor en `alcop-backup-cron.sh` y la tabla de §1.
4. Env vars de `alcop-api` y `alcop-web` según `.env.prd.example`. `BETTER_AUTH_SECRET`: si se perdió, generar uno
   nuevo (solo invalida sesiones; las contraseñas no dependen de él). `SEED_ON_START=false`.
5. Restaurar datos (API detenida, db arriba):
   `scp <backup>.dump deploy/prd/03-restore-db.sh root@<IP>:/root/ && ssh -t root@<IP> 'bash /root/03-restore-db.sh <UUID-DB> /root/<backup>.dump'`.
6. DNS A de `app.alcop.cl` y `api.alcop.cl` → IP nueva (Let's Encrypt emite solo). Deploy API → Deploy web → smoke test (§2).
7. Reinstalar el cron de backups (§4).
8. App móvil: no requiere rebuild si los dominios se mantienen.

## 6. Seguridad y pendientes de infraestructura

- [ ] **Postgres público en 5434** (toggle "Make it publicly available" del recurso). Decidir: apagarlo (acceso por
  túnel SSH: `docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' wyplgkqrkwtemjwbcd78cwba`
  → `ssh -N -L 5434:<IP-contenedor>:5432 root@153.79.251.113`) o mantenerlo con un usuario **solo lectura** para BI.
- [ ] **Panel Coolify en `http://153.79.251.113:8000`** sin dominio ni TLS → DNS `coolify.alcop.cl`, Instance domain
  en Settings, luego `ufw delete allow 8000/tcp`.
- [ ] Healthchecks de `alcop-api` (`/health`, 3001) y `alcop-web` (`/login`, 3000) **desactivados** en Coolify → activarlos.
- [ ] Sin límite de memoria en `alcop-api` → ~1.5 GB (Chromium del PDF).
- [ ] Backup offsite (§4).

## 7. App móvil
- [x] `alcop-mobile/eas.json`: perfiles `preview` (APK interno, `cl.alcop.terreno`) y `production` (AAB) apuntan a
  `https://api.alcop.cl/api`; el APK de QA es el perfil `qa` (`cl.alcop.terreno.qa`). Keystore Android en EAS.
- [ ] Push Android: Firebase con `cl.alcop.terreno` → `GOOGLE_SERVICES_JSON` en EAS + clave FCM V1 (`eas credentials`).
- [ ] `eas build --profile production` cuando esté la cuenta de Google Play de ALCOP. iOS espera Apple Developer.

## 8. Scripts (`deploy/prd/`)

| Script | Uso |
|---|---|
| `01-bootstrap-vps.sh` | Preparar un VPS nuevo (Docker, Coolify, ufw) |
| `02-backup-db.sh <contenedor>` | Dump custom + sha256 en `/root/backups/alcop` |
| `03-restore-db.sh <UUID-DB> <dump>` | Restaurar un dump (con la API detenida) |
| `04-smoke-test.sh` | Health, login, CORS y vencimiento TLS |
| `05-reset-transaccional.sql` | Reset "desde 0" (ya aplicado 15-12-2026; `-v modo=prueba` hace ROLLBACK) |
| `alcop-backup-cron.sh` | Backup diario (cron del VPS) |

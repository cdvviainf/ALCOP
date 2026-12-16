# Plan de Recuperación ante Desastres (DRP) — Sistema de Inspección en Terreno ALCOP

| | |
|---|---|
| **Cliente** | ALCOP Constructora SPA |
| **Operador** | VIAIN Asesorías Informáticas |
| **Sistema** | Web `https://app.alcop.cl` · API `https://api.alcop.cl` · App móvil "ALCOP Terreno" |
| **Versión** | 0.1 — borrador para aprobación (15-12-2026) |
| **Estado** | Objetivos RPO/RTO **propuestos**, pendientes de aprobación de ALCOP |
| **Documento técnico asociado** | `deploy/prd/MIGRACION-PRD.md` (runbook de operación y recuperación) |

---

## 1. Propósito y alcance

Definir cómo se protege y cómo se recupera el servicio productivo ante incidentes que afecten su disponibilidad o
la integridad de sus datos: qué se respalda, cuánto dato se puede perder, en cuánto tiempo se restablece el
servicio, quién decide y qué pasos se siguen.

**Incluye:** servidor productivo, base de datos (registros, visitas, hallazgos, fotos y PDF — todo vive en la base),
plataforma de despliegue (Coolify), código fuente, dominios y la app móvil.
**No incluye:** los dispositivos de los usuarios ni las cuentas Microsoft 365 / Google / Apple de ALCOP.

## 2. Arquitectura protegida

| Componente | Dónde vive | Criticidad |
|---|---|---|
| Base de datos PostgreSQL (`alcop_prd`) | VPS PRD 153.79.251.113 (Namecheap) | **Crítica** — único lugar con los datos del negocio |
| API y Web | VPS PRD, contenedores Docker gestionados por Coolify | Alta — se reconstruyen desde el código |
| Redis (colas y caché) | VPS PRD | Baja — no guarda datos de negocio |
| Configuración y secretos | Panel de Coolify en el VPS PRD | Alta — necesarios para reconstruir |
| Código fuente | GitHub `cdvviainf/ALCOP` + copias locales en VIAIN | Alta |
| DNS `alcop.cl` | Proveedor de dominio de ALCOP | Alta |
| App móvil (builds, keystore Android) | Expo EAS | Media |

## 3. Objetivos de recuperación (propuestos)

| Objetivo | Valor propuesto | Base actual |
|---|---|---|
| **RPO** — máxima pérdida de datos aceptable | **24 horas** | Respaldo completo diario 03:30 |
| **RTO** — tiempo máximo para restablecer el servicio | **4 horas hábiles** (pérdida total del servidor) · **1 hora** (error de despliegue o de datos) | Procedimientos del §6 |
| Retención de respaldos | 14 días en servidor · 30 días fuera del servidor | Offsite pendiente (§5) |

Si ALCOP requiere un RPO menor (p. ej. 1 hora o minutos), se puede implementar respaldo continuo de PostgreSQL
(archivado de WAL). Tiene costo de implementación y almacenamiento adicional y se cotiza por separado.

## 4. Roles y contactos

| Rol | Responsable | Función |
|---|---|---|
| Responsable técnico | VIAIN — Christian Droguett (cdv@viain.cl) | Declara el incidente, ejecuta la recuperación, informa |
| Contraparte ALCOP | _(por definir)_ | Recibe avisos, autoriza restauraciones con pérdida de datos, comunica a usuarios |
| Administrador Microsoft 365 ALCOP | _(por definir)_ | Cuenta de respaldo `analitica@alcop.cl` |
| Administrador DNS `alcop.cl` | _(por definir)_ | Cambios de registros DNS ante cambio de servidor |

**Accesos que deben estar disponibles en un incidente:** proveedor del VPS (Namecheap), Coolify, GitHub, DNS,
Expo/EAS, gestor de contraseñas de VIAIN (§5).

## 5. Medidas de protección

| # | Medida | Estado |
|---|---|---|
| P1 | Respaldo diario completo de la base (pg_dump + checksum), 03:30, retención 14 días en el servidor | ✅ Activo desde 15-12-2026 |
| P2 | **Copia de los respaldos fuera del servidor** (OneDrive `analitica@alcop.cl`, carpeta `ALCOP-Backups-PRD`, 30 días) | ⏳ Bloqueado: requiere consentimiento de administrador M365 de ALCOP |
| P3 | Snapshot del VPS en el proveedor (si Namecheap lo ofrece), semanal | ⏳ Por evaluar |
| P4 | Secretos de Coolify, claves de base de datos, llaves SSH y keystore Android en gestor de contraseñas de VIAIN | ⏳ Pendiente |
| P5 | Monitoreo externo de `/health` y `/login` con alerta por correo, más alerta si falla el respaldo diario | ⏳ Pendiente |
| P6 | Reducción de superficie: base de datos no pública (o usuario solo lectura), panel Coolify con dominio y TLS, cierre del puerto 8000 | ⏳ Pendiente |
| P7 | Healthchecks y límite de memoria de los contenedores en Coolify | ⏳ Pendiente |
| P8 | Código versionado en GitHub con copias locales; despliegue reproducible desde `main` | ✅ Activo |
| P9 | Runbook de reconstrucción documentado (`MIGRACION-PRD.md §5`) | ✅ Activo |

> **Riesgo vigente:** mientras P2 no esté activo, los respaldos viven en el mismo servidor que la base. Una pérdida
> total del VPS implicaría perder también los respaldos. Es la prioridad número uno de este plan.

## 6. Escenarios y procedimientos de recuperación

### E1 — Despliegue defectuoso (la app falla tras una actualización)
- **Detección:** monitoreo / reporte de usuarios / smoke test post-deploy.
- **Acción:** revertir el commit en `main` (`git revert`) y publicar, o redeploy del commit anterior desde Coolify.
  Si el despliegue incluyó una migración de base de datos, evaluar antes con el responsable técnico (ver E2).
- **RTO esperado:** < 1 hora. **Pérdida de datos:** ninguna.

### E2 — Pérdida o corrupción de datos (borrado accidental, error de proceso, migración fallida)
- **Acción:** detener la escritura si el daño sigue ocurriendo; identificar el alcance.
  - Daño acotado (algunos registros): restaurar el respaldo del día anterior en una base temporal y recuperar solo
    las filas afectadas.
  - Daño general: restauración completa del último respaldo válido (`03-restore-db.sh`) con la API detenida.
    **Requiere autorización de la contraparte ALCOP** porque se pierde lo ingresado desde el respaldo.
- **RTO esperado:** 1 hora. **Pérdida de datos:** hasta 24 h en restauración completa; ninguna en recuperación parcial.

### E3 — Pérdida total del servidor (falla del proveedor, disco, compromiso grave)
- **Acción:** procedimiento `MIGRACION-PRD.md §5`: VPS nuevo → Coolify → recrear los 4 recursos → variables de
  entorno desde el gestor de contraseñas → restaurar el último respaldo offsite → apuntar DNS → smoke test.
- **RTO esperado:** 4 horas hábiles (más la propagación DNS). **Pérdida de datos:** hasta 24 h, **solo si P2 está activo**.

### E4 — Falla de la plataforma Coolify (panel o proxy caídos, contenedores sanos o no)
- **Acción:** reiniciar servicios de Coolify en el VPS; si no se recupera, reinstalar Coolify y recrear recursos
  apuntando a los volúmenes existentes, o aplicar E3 sobre el mismo servidor.
- **RTO esperado:** 1–4 horas. **Pérdida de datos:** ninguna si el volumen de la base está intacto.

### E5 — Credenciales comprometidas
- **Acción:** rotar la clave de la base, `BETTER_AUTH_SECRET` (cierra todas las sesiones), llaves SSH y tokens
  (GitHub, EAS, OneDrive); revisar accesos y registros; forzar cambio de contraseña de usuarios si corresponde.
- **RTO esperado:** 2 horas. Comunicar a ALCOP.

### E6 — Pérdida del dominio o DNS
- **Acción:** el administrador DNS de ALCOP restaura los registros A de `app.alcop.cl` y `api.alcop.cl`.
  La app móvil depende de `api.alcop.cl`: un cambio de dominio exige nuevo build y publicación de la app.

### E7 — Pérdida de cuentas de terceros (GitHub, Expo/EAS)
- **Acción:** GitHub → restaurar desde las copias locales a un repositorio nuevo y reconectar Coolify.
  EAS → el keystore Android es necesario para publicar actualizaciones de la app en Google Play: debe existir
  respaldo en el gestor de contraseñas (P4).

## 7. Activación y comunicación

1. Quien detecta el problema avisa al responsable técnico de VIAIN.
2. El responsable técnico evalúa y **declara el incidente** cuando el servicio no está disponible o hay riesgo de
   pérdida de datos, y clasifica el escenario (E1–E7).
3. Aviso a la contraparte ALCOP dentro de la primera hora: qué pasó, impacto, tiempo estimado.
4. Restauraciones con pérdida de datos (E2 completa, E3) requieren OK de la contraparte ALCOP.
5. Al cierre: smoke test, verificación con un usuario clave y aviso de servicio restablecido.
6. Informe post-incidente dentro de 5 días hábiles: causa, línea de tiempo, datos afectados, acciones preventivas.

## 8. Pruebas y mantenimiento del plan

| Actividad | Frecuencia | Responsable |
|---|---|---|
| Revisar el log de respaldos (`cron.log`) y la copia offsite | Semanal | VIAIN |
| **Simulacro de restauración** de un respaldo real en el servidor de QA, midiendo el tiempo | Trimestral | VIAIN |
| Simulacro de reconstrucción completa (E3) | Anual | VIAIN |
| Revisión y actualización de este documento | Semestral o ante cambios de infraestructura | VIAIN + ALCOP |

El resultado de cada simulacro (fecha, respaldo usado, tiempo real, problemas) se registra en el §10.

## 9. Plan de implementación de pendientes

| Prioridad | Acción | Depende de |
|---|---|---|
| 1 | P2 — respaldo offsite en OneDrive | Consentimiento del administrador M365 de ALCOP |
| 2 | P4 — secretos y keystore en gestor de contraseñas | VIAIN |
| 3 | P5 — monitoreo externo y alerta de respaldo | VIAIN |
| 4 | P6/P7 — cerrar base pública y puerto 8000, healthchecks, límites | VIAIN (+ DNS `coolify.alcop.cl` de ALCOP) |
| 5 | Primer simulacro de restauración | P2 |
| 6 | P3 — snapshots del proveedor | Evaluar oferta y costo en Namecheap |
| 7 | Completar contactos del §4 y aprobar RPO/RTO del §3 | ALCOP |

## 10. Registro de pruebas e incidentes

| Fecha | Tipo | Detalle | Resultado |
|---|---|---|---|
| 15-12-2026 | Verificación de respaldo | Dump diario generado y validado con `pg_restore --list` (52 tablas con datos) | OK |

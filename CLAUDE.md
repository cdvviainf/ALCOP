# CLAUDE.md — Sistema de Inspección en Terreno (ALCOP)

> Documento vivo. Actualizar con cada decisión técnica relevante.
> Última actualización: 04-10-2026 · Versión 0.1 (post luz verde, Etapa 1 + Etapa 2 · scaffold montado)

---

## 0. Fuente autoritativa

> El **alcance funcional** (módulos, roles, Carta Gantt, condiciones comerciales) vive en `alcop-esquema.html` — la propuesta comercial que ALCOP aceptó (ambas etapas, 145 UF con descuento por aceptación conjunta). Este `CLAUDE.md` mantiene el **contrato técnico**: stack, estructura, convenciones, entorno, Docker y reglas para Claude Code.
>
> **Metodología spec-first (igual que en FAS):** antes de implementar cada módulo se escribe su spec en `Docs/<modulo>.md` con todas las reglas de negocio, modelo de datos y casos borde resueltos vía preguntas y respuestas con Christian. Hasta que un spec esté cerrado, cualquier detalle no definido en `alcop-esquema.html` se pregunta — nunca se inventa.
>
> **ACTUALIZACIÓN (07-10-2026) — modelo de accesos GRANULAR (v2):** se revirtió la decisión "nivel por Área". Ahora el Perfil define **un nivel por Función** (SIN_ACCESO/LECTURA/TOTAL) dentro de cada Área (encendible con un toggle Sí/No), más la función transversal **Obras**; y el `Usuario` tiene un flag **`esAdmin`** que da acceso TOTAL a todo (bypassa el perfil). Modelo: `Funcion` + `PerfilPermiso` + toggles de área (ver `Docs/usuarios-perfiles.md` v2). Autorización backend por `requirePermiso(funcion, nivel)` / `requireAdmin` (esAdmin); sidebar y gating desde el mapa de permisos de `GET /api/usuarios/me`. Esto supersede todas las menciones de "nivel por Área" de abajo.

> **Specs cerrados (04-10-2026):** `usuarios-perfiles.md` (ver actualización granular de arriba) y `formularios-dinamicos.md` (motor de formularios 100% dinámico: Formulario → Pregunta con `tipoRespuesta` [Checkbox/Selección múltiple/Número/Texto/Texto largo], obligatoria/opcional, foto opcional por pregunta, permisos por usuario vía `FormularioPermiso`). Ambos superseden cualquier mención anterior de "ItemMenu" para ALCOP — ese patrón de FAS no aplica aquí, es más simple.
>
> **Convenciones canónicas (iguales a FAS/IFK):**
> - **IDs:** `id Int @id @default(autoincrement())` en todas las tablas.
> - **Autorización:** por **perfil + función + nivel** (`SIN_ACCESO`/`LECTURA`/`TOTAL`) + flag `esAdmin`, no por rol fijo (modelo granular v2) — ver sección 08 de `alcop-esquema.html` y el spec `Docs/usuarios-perfiles.md`.
> - **Prefijo de API:** `/api/<módulo>` (sin versión). Ej.: `/api/nucleo`, `/api/prevencion`, `/api/tecnica`.
> - **Frontend:** route group `(app)` bajo `src/app/` (ej. `src/app/(app)/prevencion`).
> - **Naming de dominio:** español (`codigo`, `descripcion`, `creadoEn`, `creadoPor`, `eliminadoEn`...).

---

## Decisiones Canónicas

### Decisión canónica — Base del frontend (alcop-web)

Stack real del scaffold (04-10-2026): **Next.js 16 App Router (Turbopack), React 19, Tailwind v4, shadcn/ui sobre Base UI**. Se montó con `create-next-app@latest` + `shadcn@latest` directamente — **no** se forkeó el template next-shadcn-dashboard-starter (Kiranism) de FAS; de ahí solo se toman ideas de layout, no el código. El downgrade a Next 15 / Radix se descartó a conciencia (ver §3 y §11).

Reglas de adaptación (obligatorias):
1. AUTH: Better Auth contra alcop-api (hoy el login es placeholder; `lib/auth-client.ts` es stub hasta cablear el backend).
2. DATA FETCHING: TanStack Query + ky contra alcop-api (ver `lib/api.ts`). No introducir otra capa de fetching.
3. NAVEGACIÓN: sidebar construido desde el **mapa de permisos por función del Perfil** (`esAdmin` + `permisos` vía `GET /api/usuarios/me`), respetando LECTURA / TOTAL por función y los toggles de área. `esAdmin` ve todo. No hay endpoint `/menu`: la visibilidad se arma en el cliente desde `/me` (ver §11 y `Docs/usuarios-perfiles.md` v2).
4. Mantener el proyecto limpio: sin módulos de demo (kanban, e-commerce, etc.).

Convenciones conservadas: tablas server-side (search/filter/paginación) con TanStack, formularios React Hook Form + Zod, theming por CSS variables (remarcar a identidad ALCOP).

### Decisión canónica — Análisis IA

- Adaptador genérico de IA (mismo patrón que el adaptador DTE de FAS): `src/shared/ai/analisis-ia.adapter.ts` con adaptadores por HTTP para Gemini, OpenAI, Anthropic y Mock.
- **(16-12-2026, supersede `AI_PROVIDER`)** El proveedor ya **no** se elige por variable de entorno: hay un **maestro de Proveedores de IA** (`ProveedorIA`, API key cifrada AES-256-GCM con `IA_SECRET_KEY`) y una **asignación por uso** (`AsignacionUsoIA`, hoy `ASISTENTE_VISITAS`) que el admin cambia desde la web (Configuración › Proveedores de IA). Los módulos consumidores piden `iaService.adaptadorParaUso(uso)`. Spec: `Docs/ia-proveedores.md`.
- El flujo es igual en Prevención y Técnica: fotos → adaptador IA → informe en el formato fijo (Obra, Inspector, Fecha y hora, Ubicación, Imágenes, Observaciones) → editable por el usuario antes de guardar como reporte definitivo.
- En desarrollo, crear una configuración `MOCK` (respuestas simuladas, sin costo) y asignarla al uso.

### Decisión canónica — Etapa 2 (App móvil) ACTIVA (12-11-2026)

- Christian levantó el stand by el 12-11-2026 (OK del cliente a la Etapa 1; quedan pendientes ajustes de Dashboard y PDF en la web).
- Spec: `Docs/app-movil.md` (v0.1). Stack: **Expo (React Native) + TypeScript + expo-router**, Better Auth con `@better-auth/expo`, TanStack Query + ky v1, `expo-notifications` (Expo Push). Builds y publicación con **EAS**.
- Repo/carpeta: `alcop-mobile/`. La app es otro cliente de `alcop-api` (mismos permisos y alcance por obra); la configuración sigue solo en la web.

---

## 1. Contexto del proyecto

**Cliente:** ALCOP Constructora SPA — constructora chilena con obras en paralelo (prevención de riesgos + control de calidad técnico).

**Objetivo:** Reemplazar la inspección en papel por un sistema web (luego app móvil nativa) con dos frentes — Web Prevención y Web Técnica — sobre un núcleo de datos compartido por obra, incluyendo análisis de fotos con IA y generación de reportes editables.

**Operado por:** VIAIN Asesorías Informáticas. ALCOP no tiene equipo TI interno.

**Estado comercial:** Propuesta aceptada completa — Etapa 1 (Web) + Etapa 2 (App móvil), 145 UF totales (96 + 63 − 14 UF de descuento por aceptación conjunta), pago 30/70 por etapa. Ver sección 11 de `alcop-esquema.html`.

---

## 2. Repositorios

| Repo | Descripción | Path local |
|------|-------------|------------|
| `alcop-api` | Backend — API REST | `/Users/christiandroguett/sites/ALCOP/alcop-api` |
| `alcop-web` | Frontend — Next.js (Etapa 1) | `/Users/christiandroguett/sites/ALCOP/alcop-web` |
| `alcop-mobile` | App nativa Android/iOS (Etapa 2 — a definir fecha de inicio) | `/Users/christiandroguett/sites/ALCOP/alcop-mobile` |

Los repos son independientes. La comunicación es exclusivamente vía API REST (JSON).

---

## 3. Stack tecnológico

Mismo stack que FAS (consistencia de portafolio VIAIN) — se reutilizan Docker Compose, Makefile y setup-check.sh con el mismo patrón.

### alcop-api (Backend)
| Capa | Tecnología | Versión |
|------|-----------|---------|
| Runtime | Node.js | 22 LTS |
| Lenguaje | TypeScript | 5.x |
| Framework | Fastify | 5.x |
| Validación | Zod | 3.x |
| ORM | Prisma | 5.x |
| Base de datos | PostgreSQL | 17 |
| Caché / Colas | Redis + BullMQ | latest |
| Auth | Better Auth | latest |
| Email | Resend (o Nodemailer/SMTP propio de ALCOP) | latest |
| PDF | Playwright (Chromium headless) | latest |
| Excel | ExcelJS | latest |
| IA (Análisis IA) | Adaptador genérico → Gemini API | latest |
| Tests | Vitest | latest |

### alcop-web (Frontend)
| Capa | Tecnología | Versión |
|------|-----------|---------|
| Framework | Next.js | 16 (App Router, Turbopack) |
| Lenguaje | TypeScript | 5.x |
| UI base | React | 19 |
| Estilos | Tailwind CSS | v4 |
| Componentes | shadcn/ui (estilo base-nova, sobre **Base UI** `@base-ui/react`) | latest |
| Estado servidor | TanStack Query | v5 |
| Formularios | React Hook Form + Zod | latest |
| HTTP client | ky | **v1.x** (fijado — ky v2 cambia la API de hooks) |

> **Nota (04-10-2026):** el scaffold real quedó en **Next.js 16** y shadcn sobre **Base UI** (no Radix), no en Next 15 — ver la decisión canónica de abajo. `create-next-app@latest` ya entrega Next 16 y el shadcn CLI por defecto usa el estilo `base-nova` (Base UI). Se adoptó el stack nuevo en vez de forzar el downgrade; diverge del template Kiranism/FAS (Radix/Next 15) a conciencia.

### Infraestructura
- **Contenedores:** Docker + Docker Compose (ver `docker-compose.yml` — puertos distintos a FAS para correr ambos stacks en paralelo en la misma máquina: Postgres 5434, Redis 6380, pgAdmin 5051, Redis Commander 8082, API 3011, Web 3010)
- **CI/CD:** GitHub Actions (a configurar)
- **Despliegue:** a definir — ver sección 11 de `alcop-esquema.html` para el detalle de costos de hosting/VPS no incluidos en la propuesta ($150.000–$450.000 CLP/año) y de API de IA ($60.000–$400.000 CLP/año)

---

## 4. Estructura de directorios

### alcop-api
```
alcop-api/
├── src/
│   ├── config/           # Variables de entorno, configuración global
│   ├── lib/              # Instancias compartidas (prisma, redis, resend, etc.)
│   ├── plugins/          # Plugins Fastify (auth, cors, swagger, error-handler)
│   ├── modules/
│   │   ├── auth/
│   │   ├── usuarios/
│   │   ├── nucleo/              # Panel de obras y resumen + Formularios dinámicos
│   │   │   ├── obras/
│   │   │   └── formularios/     # Motor de checklists con creación por sección
│   │   ├── prevencion/
│   │   │   ├── hallazgos/
│   │   │   ├── visitas/
│   │   │   └── analisis-ia/
│   │   ├── tecnica/
│   │   │   ├── visitas/         # Incluye hitos: nidos, puntales
│   │   │   └── analisis-ia/
│   │   ├── reportes/            # PDFs: formularios, visitas, hallazgos, informes IA
│   │   └── alertas/              # Notificación automática por obra (Administrador, Jefe de Terreno, Prevencionista)
│   ├── shared/           # DTOs, tipos, utilidades compartidas (incl. ai/analisis-ia.adapter.ts)
│   └── server.ts         # Entry point
├── prisma/
│   ├── schema.prisma
│   └── migrations/
├── tests/
├── docker/
├── .env.example
├── package.json
└── tsconfig.json
```

### Estructura de cada módulo
```
modulo/
├── modulo.routes.ts      # Definición de rutas Fastify
├── modulo.controller.ts  # Handlers de rutas (thin — solo orquesta)
├── modulo.service.ts     # Lógica de negocio
├── modulo.repository.ts  # Queries Prisma (acceso a datos)
├── modulo.schema.ts      # Schemas Zod (validación request/response)
└── modulo.types.ts       # Tipos TypeScript del módulo
```

### alcop-web
```
alcop-web/
├── src/
│   app/
│   ├── (auth)/
│   ├── (app)/
│   │   ├── layout.tsx
│   │   ├── page.tsx              # Panel de obras y resumen (visibilidad por perfil)
│   │   ├── prevencion/
│   │   │   ├── hallazgos/
│   │   │   ├── visitas/
│   │   │   └── analisis-ia/
│   │   └── tecnica/
│   │       ├── visitas/
│   │       └── analisis-ia/
│   ├── api/
│   └── layout.tsx
│   components/
│   ├── ui/
│   ├── shared/
│   └── modules/
│   lib/
│   ├── api.ts
│   ├── auth.ts
│   └── utils.ts
│   hooks/
│   types/
├── public/
├── .env.local.example
├── package.json
└── tsconfig.json
```

---

## 5. Base de datos — Modelo de datos

### Convenciones
- **IDs:** `id Int @id @default(autoincrement())` en todas las tablas.
- **Auditoría (naming español):** `creadoEn`/`creadoPor`, `actualizadoEn`/`actualizadoPor`, `eliminadoEn`/`eliminadoPor` (soft delete).
- **Autorización:** perfil + función + nivel, o `esAdmin` (acceso total). No roles fijos (modelo granular v2 — ver usuarios-perfiles.md).

### Schema Prisma — mapa de modelos (a especificar en `Docs/`)

| Spec (`Docs/`) | Estado | Modelos principales |
|---|---|---|
| `00-entorno-general.md` | Borrador inicial | Convenciones transversales, visibilidad por perfil |
| `00-mantenedores-requeridos.md` | **Cerrado** | Listado consolidado de catálogos (Area, CategoriaFormulario, NivelRiesgo, EtapaNido, RolObra, etc.) |
| `usuarios-perfiles.md` | **Cerrado (v2 granular)** | Area, Usuario (esAdmin), Perfil + Funcion + PerfilPermiso, UsuarioObra |
| `formularios-dinamicos.md` | **Cerrado** (+ anexo §11 "Unidad (Lote)", 26-11-2026; §15 versiones y bloqueo por registros, 03-12-2026) | CategoriaFormulario, Formulario (+version, familiaId, vigente), Pregunta, RespuestaFormulario, RespuestaPregunta, FormularioPermiso |
| `nucleo-compartido.md` | **Cerrado (v0.1)** + anexo Dashboard (11-11-2026) | Obra, UsuarioObra, ObraTitular; Dashboard (`GET /api/nucleo/dashboard`) |
| `lotes-procedimientos.md` | **Cerrado (v0.1, 12-10-2026)** | TipoLote, Procedimiento (PDF), TipoLoteProcedimiento, ProcedimientoFormulario, ObraLote; cadena Obra→Lotes→Procedimientos→Formularios + derivación de formularios aplicables |
| `prevencion.md` | **v0.3 (09-12-2026)** — Ola 1 (clasificación Categoría › Subcategoría) + Ola 2 (Visitas de Prevención) cerradas; §11 solución obligatoria de hallazgos (visita `NO_CONFORME` → `FINALIZADA`); AnalisisIA pendiente | SubcategoriaFormulario, VisitaPrevencion, HallazgoPrevencion, SolucionHallazgoPrevencion(+Foto/+FotoData); (pend.) AnalisisIA |
| `programacion-prevencion.md` | **v0.2 (09-11-2026)** — calendario por obra para Prevención **y Técnica** (ventana inicio/término por formulario técnico); cumplimiento/alertas diferidos | ProgramacionPrevencion (+`area`), FormularioProgramado (+`fechaInicio/fechaTermino`); funciones `PREV_PROGRAMACION`, `TEC_PROGRAMACION` |
| `registros-prevencion.md` | **v0.1 (27-10-2026)** — Ola 1 (llenado de formularios agendados + fotos en BD + cierre con fecha de revisión) implementada; concreta el motor de respuestas (FD-001) | RespuestaFormulario (estado/fechaRevision/link), RespuestaPregunta (+@@unique), RespuestaPreguntaFoto(+Data); función `PREV_REGISTROS` |
| `registros-tecnica.md` | **v0.1 (02-11-2026)** — aplicación directa de formularios técnicos (obra + formulario, sin calendario) | RespuestaFormulario directa (`formularioProgramadoId` null); función `TEC_REGISTROS` |
| `tecnica.md` | Pendiente de spec | VisitaTecnica, HitoEtapa (nidos/puntales), AnalisisIA |
| `reportes.md` | Pendiente de spec | Reporte (PDF generado), vínculo a Formulario/Visita/Hallazgo/AnalisisIA |
| `alertas.md` | Pendiente de spec | Notificación por obra (Administrador, Jefe de Terreno, Prevencionista) |
| `app-movil.md` | **v0.1 (12-11-2026)** — Etapa 2 activa; pantallas de terreno (27-11) y push (29-11) implementadas | DispositivoPush (push, cola BullMQ `push` + recordatorio diario); pantallas de terreno sobre la API existente |
| `app-movil-offline.md` | **v0.2 (03-12-2026)** — modo sin conexión aprobado (cambio de alcance; cobro por definir); Ola 1 API implementada | Local: SQLite (trabajo abierto + cola + fotos). API: `clienteId` idempotente, `capturadoEn`, parche de respuestas, `GET /api/movil/paquete` |
| `ia-proveedores.md` | **v0.1 borrador (16-12-2026)** — maestro de configuraciones de IA (varios proveedores) + proveedor activo por uso; implementado | ProveedorIA, AsignacionUsoIA; enums TipoProveedorIA, UsoIA |
| `objetados-y-lotes.md` | **v0.1 (03-12-2026)** — registro técnico Objetado (cerrado con No cumple), corrección a Cumple con traza; Dashboard con objetados, gráfico mensual solo de registros y detalle por lote | CorreccionRespuesta, CorreccionFoto(+Data); `GET /dashboard/registros-mensuales`, `GET /dashboard/obras/:id/lotes` |

> Cada spec sigue el formato canónico de 10 secciones usado en FAS: Propósito, Actores, Glosario, Modelo de Datos, Flujos, Reglas, Validaciones, Estados, Integraciones, Pendientes.

---

## 6. API REST — Convenciones

- **Prefijo:** `/api/<módulo>` (sin versión). Ej.: `/api/nucleo`, `/api/prevencion`, `/api/tecnica`, `/api/reportes`.
- **Auth:** sesión Better Auth; autorización por perfil + función + nivel (o `esAdmin`).
- **Paginación:** `?page=1&limit=20` → `{ data, meta: { total, page, limit, totalPages } }`.
- **Errores:** `{ error: { code, message, details? } }`.
- **Fechas:** ISO 8601.

---

## 7. Reglas de negocio críticas (de alcop-esquema.html — se refinan al especificar cada módulo)

### Prevención
- **Con solución obligatoria (09-12-2026, supersede "sin ciclo de corrección")**: todo hallazgo de una visita de prevención debe quedar *Solucionado* (observación obligatoria + foto opcional); la visita queda `NO_CONFORME` hasta solucionarlos todos y recién entonces pasa a `FINALIZADA` (ver `Docs/prevencion.md §11`).
- Cada obra tiene Administrador, Jefe de Terreno y Prevencionista asignados; los tres se notifican automáticamente por correo en cada revisión de su obra.

### Técnica
- Con ciclo de corrección: un hallazgo/hito queda activo en "Por resolver" hasta que una nueva inspección lo cierre.
- Hitos de nidos (6 etapas: descubierto → picado → buzón → llenado → descimbre → perfilado) y de retiro de puntales (fecha hormigonado + criterio del calculista = fecha retiro) viven dentro del registro de visitas técnicas — no son módulos aparte.

### Análisis IA (ambos frentes)
- Entrada: fotos de una inspección/visita. Salida: informe editable en formato fijo (Obra, Inspector, Fecha y hora automatizada, Ubicación, Imágenes, Observaciones).
- El usuario siempre revisa y edita antes de guardar como reporte definitivo — la IA nunca escribe un reporte final sin pasar por el usuario.

### Núcleo compartido
- Panel de obras y resumen con visibilidad por perfil: usuario con ambos permisos ve todo; usuario de un área ve solo su parte.
- Motor de formularios dinámicos (checklists con creación de ítems por sección) es compartido por ambos frentes.

---

## 8. Variables de entorno

### alcop-api (.env)
```env
# App
NODE_ENV=development
PORT=3001
API_BASE_URL=http://localhost:3011

# Database
DATABASE_URL=postgresql://alcop_user:alcop_pass@localhost:5434/alcop_db

# Redis
REDIS_URL=redis://:alcop_redis_pass@localhost:6380

# Auth (Better Auth)
BETTER_AUTH_SECRET=change_me_in_production
BETTER_AUTH_URL=http://localhost:3011

# Email
RESEND_API_KEY=re_xxxx
EMAIL_FROM=noreply@alcop.cl

# Análisis IA
# Clave de cifrado de las API keys de IA guardadas en BD (32 bytes base64: openssl rand -base64 32).
# El proveedor se elige desde la web (Docs/ia-proveedores.md).
IA_SECRET_KEY=

# CORS
CORS_ORIGIN=http://localhost:3010

# Motor de Documentos (PDF) — Playwright.
PLAYWRIGHT_EXECUTABLE_PATH=/usr/bin/chromium-browser

# Límites de subida (MB): el multipart usa el mayor como tope; cada recurso valida el suyo.
PROCEDIMIENTO_PDF_MAX_MB=20
IMAGEN_MAX_MB=25
```

### alcop-web (.env.local)
```env
NEXT_PUBLIC_API_URL=http://localhost:3011/api
```

---

## 9. Docker Compose

Ver `docker-compose.yml` en la raíz del proyecto (PostgreSQL 17, Redis 7, pgAdmin, Redis Commander, alcop-api, alcop-web). Puertos de host elegidos para no chocar con el stack de FAS si ambos corren a la vez en la misma máquina — ver tabla de la sección 3.

---

## 10. Fases de implementación (de la Carta Gantt — sección 09 de alcop-esquema.html)

**Etapa 1 — Web (24 días hábiles, ~5 semanas):**
1. Núcleo compartido: arquitectura y modelo de datos, autenticación y permisos, UI base, Panel de obras y resumen, Formularios dinámicos, Biblioteca y PDF, Notificaciones por obra, Analítica y semáforo.
2. Web Prevención: Registro de hallazgos, Visitas de prevención, Análisis IA — Prevención.
3. Web Técnica: Formularios LCH-AT, Registro de visitas técnicas (hitos nidos/puntales), Análisis IA — Técnica.
4. Cierre: QA integral y corrección, Capacitación a usuarios clave, Entrega Fase 1.

**Etapa 2 — App móvil nativa (15 días hábiles adicionales, ~3 semanas):** no corre en paralelo a la Etapa 1; parte cuando ALCOP decida iniciarla. Arquitectura app nativa → Autenticación con backend → Pantallas de Prevención → Pantallas de Técnica → Notificaciones push nativas → QA en dispositivos reales → Entrega Fase 2.

---

## 11. Decisiones técnicas tomadas

- Ambas etapas (Web + App móvil) aprobadas por ALCOP en conjunto — 145 UF totales, pago 30/70 por etapa.
- Proyecto puede iniciar en octubre 2026 (fecha de inicio real de Fase 2 aún a definir con ALCOP).
- Stack técnico alineado al de FAS (Node/Fastify/Prisma/PostgreSQL + Next.js/shadcn) para reutilizar convenciones, tooling y agentes de desarrollo ya rodados en VIAIN.
- Costos de hosting/VPS y de API de IA corren por cuenta de ALCOP, fuera de la propuesta (sección 11 de alcop-esquema.html) — igual que las suscripciones Google Play / Apple Developer para la Etapa 2.
- Proveedor de IA: se administra desde la web (maestro de Proveedores de IA, 16-12-2026); se pueden tener varios (Gemini/OpenAI/Anthropic/Mock) y activar uno por uso. Ver `Docs/ia-proveedores.md`.
- **Modelo de accesos GRANULAR (07-10-2026, v2):** `Perfil` tiene un nivel (SIN_ACCESO/LECTURA/TOTAL) por **Función** dentro de cada Área (toggle Sí/No por área) + la función transversal **Obras**; `Usuario.esAdmin` = acceso total (bypassa el perfil). Reemplaza el modelo previo de "un nivel por Área" (`nivelPrevencion`/`nivelTecnica`), que queda obsoleto. Tablas: `Funcion`, `PerfilPermiso`. Guards: `requirePermiso(funcion, nivel)` y `requireAdmin` (esAdmin).
- Formularios 100% dinámicos desde la Etapa 1 (no hay formularios hardcodeados en código): tipos de respuesta Checkbox, Selección múltiple, Número, Texto, Texto largo; foto por pregunta (habilitable y, si se habilita, marcable como obligatoria — `permiteFoto`/`fotoObligatoria`, 13-10-2026); permisos de ver/editar por usuario además del nivel de área.
- Definición técnica de la Etapa 2 (App móvil) puesta en stand by el 04-10-2026; **reactivada el 12-11-2026** (ver decisión canónica y `Docs/app-movil.md`).
- Reglas de acceso y permisos cerradas el 04-10-2026: "Jefe Prevencionista" queda `SIN_ACCESO` en Técnica (difiere de la redacción "ambas" de alcop-esquema.html §08); `FormularioPermiso` solo amplía acceso, nunca lo niega; `CategoriaFormulario` es 100% dinámico, sin lista cerrada previa.
- **Scaffold montado el 04-10-2026** (`alcop-api` + `alcop-web`). Decisión de stack frontend: se adopta **Next.js 16 + shadcn sobre Base UI** (lo que entrega `create-next-app@latest`/`shadcn@latest` hoy) en vez de forzar el downgrade a Next 15 / Radix del contrato original — diverge del template Kiranism/FAS a conciencia. `ky` fijado a v1.x. Backend fijado al contrato: **Prisma 5.x, Zod 3.x, TypeScript 5.x** (se bajaron desde las latest 7/4/7 que traía `npm install`). `dotenv` agregado al backend solo para cargar `.env` en desarrollo local (en Docker/prod la env la inyecta el entorno).
- **Visibilidad por obra (11-11-2026, decisión de Christian):** un usuario no admin solo ve las obras con acceso vivo (`UsuarioObra`); `esAdmin` ve todas. Aplicado al listado/detalle de obras y al Dashboard vía `shared/obra-alcance.ts`. Supersede el "UsuarioObra no restringe" de `nucleo-compartido.md §6`. Pendiente: validar acceso por `obraId` en escrituras de visitas/registros/programación.
- **Diferimiento de "responsable" en Hallazgo de Prevención (22-10-2026, decisión de Christian/VIAIN):** `alcop-esquema.html §06` compromete los hallazgos de prevención "con foto y **responsable**". Christian decidió **sacar el `responsable`** de la Etapa 1 (ni front ni API) y **reprogramarlo a una ola posterior**. **El compromiso comercial sigue vigente** — no desaparece; solo cambia de etapa por decisión explícita del dueño del alcance (VIAIN). Queda trazado en `Docs/prevencion.md §10`. En QA del ciclo `oka` corresponde al hallazgo **QA-OKA-013**, **no bloqueante por ser requisito diferido** (arbitraje ronda 15); al retomarlo se define obligatoriedad y semántica (texto libre vs. relación a usuario). *(Nota: el diferimiento se sostiene en esta decisión de negocio explícita, no en la autoridad de §11, que cubre modelos/rutas/permisos, no la reducción del alcance comercial.)*

---

## 12. Reglas para Claude Code

1. **Nunca omitir validación Zod** en ningún endpoint — validar request body, params y query params siempre.
2. **Repository pattern obligatorio** — las queries Prisma van en `.repository.ts`, nunca en el service ni en el controller.
3. **Transacciones Prisma** para cualquier operación que modifique más de una tabla.
4. **Nunca exponer campos sensibles** en respuestas API (passwords, tokens internos, API keys de IA).
5. **Controladores thin** — solo reciben el request, llaman al service y devuelven la respuesta. Cero lógica de negocio.
6. **Errores de negocio como excepciones tipadas** — clases `BusinessError` con código y mensaje, capturadas en el error handler global de Fastify.
7. **Soft delete en entidades principales** — nunca `DELETE` físico en tablas de negocio.
8. **Logs estructurados** con Pino — nunca `console.log` en producción.
9. **Variables de entorno validadas al arrancar** con Zod — si falta una variable crítica, el proceso no inicia.
10. **El adaptador de IA es intercambiable** — ninguna lógica de módulo depende directamente de Gemini; todo pasa por `analisis-ia.adapter.ts`.
11. **Los specs de `Docs/` son autoritativos** sobre modelos, rutas y permisos una vez escritos; hasta entonces, `alcop-esquema.html` es la referencia de alcance. Ante cualquier ambigüedad no cubierta por ninguno de los dos, preguntar a Christian antes de inventar.

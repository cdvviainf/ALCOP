# App móvil — Modo sin conexión (offline) — Spec

> Estado: **v0.2 (03-12-2026)** — diseño aprobado por Christian (03-12-2026: ventana −7/+14, sesión 30 días, sin descarga de fotos del servidor, respuestas combinadas por pregunta). **Ola 1 (API) implementada** el 03-12-2026; sigue la app (olas 2–4).
> Relación con el alcance: `app-movil.md §1/§6` y la propuesta (`alcop-esquema.html §03/§04`) dicen **"no incluye modo sin conexión"**. Este spec es un **cambio de alcance** de la Etapa 2; la decisión comercial (cobro o no) es de VIAIN y queda en §10.

## 1. Propósito

Que el personal de terreno pueda **trabajar completo sin señal** (sótanos, losas, obras rurales) en sus flujos de terreno: crear y llenar visitas (Técnica y Prevención) con sus registros y fotos, y llenar y cerrar registros de formularios. Todo lo que hagan sin red **queda guardado en el teléfono** y se **sincroniza solo** cuando vuelve la conexión, sin perder datos y sin duplicar.

No se busca una réplica completa de la base de datos: la API sigue siendo la **fuente de verdad** y la que valida y autoriza. El teléfono guarda (a) un **paquete de consulta** con lo necesario para operar y (b) una **cola de cambios** pendientes de enviar.

## 2. Actores

- **Usuario de terreno**: el mismo de `app-movil.md §2`. Opera igual con o sin red; ve qué está pendiente de enviar.
- **Motor de sincronización** (app): envía la cola en orden cuando hay red y refresca el paquete de consulta.
- **API**: recibe las operaciones; las de creación son **idempotentes** por `clienteId`.

## 3. Glosario

- **Paquete offline**: datos de consulta descargados al teléfono (permisos, obras, catálogos, formularios con sus preguntas, agenda y trabajo abierto del usuario).
- **Trabajo abierto**: visitas `EN_CURSO` y registros `BORRADOR` del usuario. Es lo único que se edita sin red.
- **Cola (outbox)**: lista ordenada de operaciones pendientes de enviar a la API, guardada en SQLite.
- **`clienteId`**: UUID v4 que el teléfono genera al crear algo. Permite crear sin red y que un reintento no duplique.
- **Clave local**: cómo la app identifica una entidad que todavía no tiene `id` de servidor (`l_<clienteId>`).
- **Requiere atención**: operación que la API rechazó por una regla de negocio (400/403/404/409/422). No se reintenta sola y se le muestra al usuario.

## 4. Decisiones técnicas y modelo de datos

### 4.1 Arquitectura elegida

| Tema | Decisión | Motivo |
|---|---|---|
| Enfoque | **Cola de operaciones + paquete de consulta**, no un motor de réplica (WatermelonDB, PowerSync, etc.) | Lo que se crea en terreno es casi todo **append-only y de un solo autor** (visitas, registros, fotos). No justifica un motor de sync con su propio backend, y así la API y sus reglas no cambian. |
| Almacenamiento local | **`expo-sqlite`**: tablas propias para el trabajo abierto y la cola, más `expo-sqlite/kv-store` como storage del persister de TanStack Query | Una sola dependencia nativa del SDK de Expo; aguanta volumen y es transaccional. |
| Caché de lecturas | `@tanstack/react-query-persist-client` + `query-async-storage-persister` sobre el kv-store | Las listas e historiales (finalizadas, cerradas, dashboard) se ven sin red con los últimos datos. Se mantiene TanStack Query (CLAUDE.md §3). |
| Fotos | Se copian a `FileSystem.documentDirectory/pendientes/` (`expo-file-system`) apenas se toman; se suben **una por request** y se borran del teléfono al confirmarse | Una foto que falla no arrastra al resto; aguantan si la app se cierra. Hoy quedan en caché temporal, que el sistema puede borrar. |
| Estado de red | `expo-network` (ya instalado) + reintento al volver al primer plano | Sin dependencia nueva. |
| Fuente de las pantallas de trabajo | Las pantallas de **visita** y **registro abiertos** leen del **repositorio local** (SQLite), que mezcla lo del servidor con lo pendiente | Una entidad creada sin red no tiene `id` de servidor; con el repositorio local no hacen falta ids temporales en la caché de TanStack. |
| Fuente de las listas e historial | Caché persistida de TanStack Query (solo lectura) | Sin cambios de patrón. |

### 4.2 Tablas locales (SQLite en el teléfono)

```
trabajo_visita      (clave PK, area, clienteId, serverId?, obraId, fecha, horaInicio, horaTermino,
                     estado, resumenFinal, usuarioId, sincronizado bool, actualizadoLocal)
trabajo_hallazgo    (clave PK, visitaClave FK, area, clienteId, serverId?, datos JSON, eliminado bool, ...)
trabajo_registro    (clave PK, area, clienteId?, serverId?, formularioProgramadoId?, obraId, formularioId,
                     estado, fechaRevision?, fechaHora, usuarioId, ...)
trabajo_respuesta   (registroClave, preguntaId, valor JSON, sucia bool)   PK(registroClave, preguntaId)
foto_local          (clave PK, clienteId, entidad 'hallazgo'|'pregunta', entidadClave, preguntaId?,
                     archivo, serverId?, estado 'pendiente'|'subida'|'error')
cola                (id PK autoinc, usuarioId, tipo, entidadClave, payload JSON, dependeDe?,
                     intentos, estado 'pendiente'|'enviando'|'error_red'|'requiere_atencion', error?, creadaEn)
id_map              (clave PK, serverId)
```

Todas las filas llevan `usuarioId`: la cola de un usuario **nunca** se envía con la sesión de otro (ver R-7).

### 4.3 Cambios en la API (`alcop-api`)

1. **`clienteId String? @unique` (UUID)** en `VisitaTecnica`, `VisitaPrevencion`, `HallazgoTecnico`, `HallazgoPrevencion`, `RespuestaFormulario` y las tablas de fotos (hallazgo y pregunta). Migración aditiva, nullable: la web no cambia.
2. **Creaciones idempotentes**: si llega un `POST` con un `clienteId` que ya existe (y es del mismo usuario), se responde **200 con la entidad existente** en vez de crear otra. Aplica a crear visita, crear hallazgo, aplicar formulario técnico y subir foto.
3. **Acciones finales idempotentes**: `finalizar` una visita ya finalizada y `cerrar` un registro ya cerrado **por el mismo request repetido** responden 200 con el estado actual (hoy probablemente fallan con error de estado).
4. **Borrados idempotentes**: borrar un hallazgo o foto que ya no existe → la app lo trata como éxito (404 = hecho). No requiere cambio en la API.
5. **Doble marca de tiempo (captura y sincronización)**: se agregan `capturadoEn DateTime?` y `origen` (`WEB` | `APP` | `APP_OFFLINE`) a `VisitaTecnica`, `VisitaPrevencion`, `HallazgoTecnico`, `HallazgoPrevencion`, `RespuestaFormulario` y las tres tablas de fotos. Las fotos y `HallazgoTecnico` además guardan `creadoPor`, para que un reintento solo reutilice lo del mismo autor. Los `POST` de creación aceptan `capturadoEn` (ISO) opcional.
   - **`capturadoEn`**: cuándo se hizo en el teléfono. Para respuestas y cierres hechos sin red, cada operación lleva su propio `capturadoEn`: el `PUT` de respuestas lo guarda como `respondidoEn` por pregunta (`RespuestaPregunta.respondidoEn`) y `cerrar` como `cerradoCapturadoEn`.
   - **`creadoEn`** (ya existe): cuándo llegó al servidor, es decir, la hora de **sincronización**.
   - En `RespuestaFormulario`, `fechaHora` toma `capturadoEn` cuando viene. Así un registro hecho sin red a las 10:00 y enviado a las 18:00 queda con las 10:00.
   - La web y el PDF muestran "Realizado el 10:00 · sincronizado el 18:00" solo cuando las dos horas difieren en más de 5 minutos. Si no, se muestra una sola.
6. **Guardar respuestas parciales**: `PUT /registros/:id/respuestas` ya era parcial (solo escribe las preguntas enviadas, no borra las demás); se agregó `respondidoEn` por respuesta y `capturadoEn`/`origen` del registro. **La app debe enviar solo las preguntas cambiadas**: mandar todo pisaría respuestas ajenas en un registro compartido.
7. **Hallazgo con sus fotos en un solo envío**: un HALLAZGO exige ≥1 foto desde el alta (regla de `tecnica.md`/`prevencion.md`), así que el alta sigue siendo un multipart con fotos, ahora idempotente por `clienteId` (campos `clienteId`, `capturadoEn`, `origen` en el multipart). Las fotos **agregadas después** van una por una a `POST /hallazgos/:hallazgoId/fotos` con su propio `clienteId`.
8. **Paquete offline**: `GET /api/movil/paquete` devuelve en una sola respuesta lo de §5.1, ya filtrado por los permisos y las obras con acceso del usuario. Lleva `generadoEn` y `version` para ver si está desactualizado.
9. **Cierra el pendiente de `app-movil.md §7`**: validar el acceso a la obra (`UsuarioObra`) en las escrituras con `obraId`. Con sync diferido, un acceso revocado mientras el usuario estaba sin red tiene que rechazarse en el servidor.

## 5. Flujos

### 5.1 Descargar el paquete offline

Se descarga **automáticamente** al iniciar sesión, al volver la app al primer plano con red (si tiene más de 15 min) y con "deslizar para actualizar" en Inicio. Contenido:

- `me`: permisos, `esAdmin` y datos del usuario.
- Obras con acceso, cada una con sus **unidades (lotes)**.
- Catálogos: áreas, categorías › subcategorías, niveles de riesgo, tipos de hallazgo. (Las etapas constructivas y de nido no se usan hoy en visitas ni en la app; entran al paquete cuando existan los hitos de nidos/puntales — QA-OFF-API-004.)
- **Formularios con sus preguntas completas**: los técnicos aplicables (todos los del área Técnica activos y con preguntas, **sin filtro por lotes ni procedimientos**, igual que en línea — `registros-tecnica.md` §37) y los de los registros de Prevención agendados.
- **Agenda**: registros agendados de Prevención de **hoy −7 a hoy +14 días** (abiertos y cerrados, con sus respuestas). "Mi agenda" del Inicio (que incluye las ventanas técnicas) se ve sin red desde la caché persistida del dashboard.
- **Trabajo abierto**: visitas `EN_CURSO` **del usuario** con sus hallazgos (sin el binario de las fotos) y los registros técnicos `BORRADOR` **de sus obras**. Un borrador técnico es compartido por diseño (uno solo por obra + formulario, cualquiera con `TEC_REGISTROS` lo retoma — `registros-tecnica.md` §38), así que viaja aunque lo haya abierto otra persona; las respuestas se combinan por pregunta (R-4).

El paquete no trae fotos de servidor. Sin red, una foto ya subida se ve como un recuadro "Foto disponible con conexión"; las fotos tomadas en el teléfono se ven siempre.

### 5.2 Crear una visita sin red

1. El usuario completa obra, fecha y hora (sugeridas con la actual).
2. La app genera `clienteId`, guarda `trabajo_visita` con clave `l_<clienteId>` y encola `CREAR_VISITA`.
3. Navega a la visita al tiro, que se ve con la marca **"Pendiente de enviar"**.
4. Agregar un hallazgo: se guarda en `trabajo_hallazgo`, las fotos se copian a `pendientes/` y se encolan `CREAR_HALLAZGO` (depende de `CREAR_VISITA`) y un `SUBIR_FOTO_HALLAZGO` por foto (depende del hallazgo).
5. Finalizar: se encola `FINALIZAR_VISITA` (depende de todo lo anterior de esa visita). La visita queda **finalizada en el teléfono**. En el servidor se finaliza, y se avisa a los titulares por push, recién cuando se sincroniza.

### 5.3 Llenar un registro sin red

- **Prevención (agendado)**: el registro ya existe en el servidor (sale del `FormularioProgramado`), así que se edita con su `id`. Cada cambio marca la respuesta como `sucia`. La cola tiene **una sola** operación `GUARDAR_RESPUESTAS` por registro, que se va actualizando (coalescencia) y al enviarse manda solo las preguntas sucias.
- **Técnica (aplicar formulario)**: se crea local con `clienteId` + `capturadoEn` y se encola `APLICAR_FORMULARIO`. Si en el servidor ya existe un borrador abierto de esa obra y formulario, la API lo **reanuda** (comportamiento actual). La app adopta ese `id` y luego envía las respuestas como parche.
- **Fotos por pregunta**: `SUBIR_FOTO_PREGUNTA`, una por foto, que depende del registro.
- **Cerrar**: se valida en el cliente con las mismas reglas (obligatorias y fotos obligatorias, con las preguntas del paquete) y se encola `CERRAR_REGISTRO`, que depende de todo lo anterior del registro.

### 5.4 Sincronizar

Se dispara al volver la red, al volver la app al primer plano y después de cada operación nueva si hay red. **Manualmente** se fuerza con el botón "Sincronizar ahora" (pantalla de §5.6) o deslizando hacia abajo en Inicio. Ambos ignoran el backoff y reintentan de inmediato también lo que está en `error_red`; lo que está en `requiere_atencion` se reintenta solo con su propio botón.

1. Se toma la cola en orden de creación. Una operación solo sale si su `dependeDe` ya está confirmado.
2. Antes de enviar, se reemplazan las claves locales por las de servidor usando `id_map`.
3. Según la respuesta:
   - **2xx**: se marca como hecha, se guarda `id_map` si fue una creación, la foto se borra de `pendientes/` y la entidad pasa a `sincronizado`.
   - **Sin red, timeout o 5xx**: `error_red`, se reintenta con backoff (5 s, 30 s, 2 min, 10 min, máximo 10 min). Las operaciones que no dependen de ella siguen.
   - **401**: se pausa **toda** la cola y se pide volver a ingresar (§5.5). La cola no se toca.
   - **400/403/404/409/422**: `requiere_atencion`, con el mensaje de la API. Las operaciones que dependen de ella quedan bloqueadas; las de otras visitas o registros siguen.
4. Al vaciarse la cola se invalida la caché (`visitas`, `registros`, `dashboard`) y se vuelve a pedir el paquete.

Solo puede correr **una sincronización a la vez** (lock en memoria). Una operación que queda en `enviando` cuando se cierra la app se reintenta al abrirla, y eso es seguro por la idempotencia de §4.3.

### 5.5 Sesión vencida o cambio de usuario

- Sin red **no se cierra la sesión** por errores de red: solo un 401 real la invalida.
- Con 401 y cola pendiente: aparece el aviso "Ingresa de nuevo para enviar N cambios". Si ingresa el **mismo usuario**, la cola sigue.
- **Cerrar sesión con cambios pendientes**: se bloquea con el aviso "Tienes N cambios sin enviar". Se puede forzar con una segunda confirmación ("Se perderán"), que borra la cola y las fotos de ese usuario.
- Si ingresa **otro usuario** en el mismo teléfono, la cola del anterior no se envía ni se muestra (R-7).

### 5.6 Pantalla "Sincronización"

Se entra desde un indicador en el encabezado (nube con contador):

- Estado: "Conectado · todo enviado", "Sin conexión · 12 cambios pendientes" o "3 requieren atención".
- Lista agrupada por visita o registro: qué está pendiente, qué falló y por qué.
- En las que requieren atención: **Reintentar** (por si el problema se corrigió en la web, como un permiso o un acceso a obra) o **Descartar** (con confirmación; borra los cambios locales de esa entidad).
- Fecha del último paquete descargado ("Datos actualizados hace 2 h").

## 6. Reglas

- **R-1** La API sigue siendo la autoridad. El teléfono valida para la UX con los mismos criterios, pero lo que la API rechaza se muestra; nunca se descarta en silencio.
- **R-2** Ningún dato hecho sin red se pierde sin una acción explícita del usuario (descartar, o cerrar sesión con doble confirmación).
- **R-3** Sin red se puede **crear y editar solo trabajo abierto**: las visitas `EN_CURSO` propias, los registros agendados de Prevención y los borradores técnicos de las obras del usuario (compartidos por diseño, ver §5.1), del paquete o creados en el teléfono. No se editan visitas finalizadas ni registros cerrados (igual que hoy), tampoco cuando se finalizaron o cerraron en el teléfono y el cierre está pendiente de enviar.
- **R-3b** Editar algo guardado sin red y **aún no enviado** modifica la operación pendiente en vez de agregar otra (coalescencia):
  - editar un hallazgo pendiente cambia el payload de su `CREAR_HALLAZGO`;
  - borrar un hallazgo o una foto pendiente quita sus operaciones de la cola (nunca llegan al servidor);
  - las respuestas se acumulan en el único `GUARDAR_RESPUESTAS` del registro.
  Si lo editado **ya se envió**, se encola la edición normal (`EDITAR_HALLAZGO` → `PATCH`, `BORRAR_FOTO` → `DELETE`). Mientras una operación está `enviando`, la edición espera a que termine.
- **R-4** Conflictos: **gana el último en sincronizar, por pregunta** (parche por pregunta, §4.3-6). Si el registro ya fue **cerrado** en el servidor, el parche se rechaza (409 → requiere atención) y lo local queda visible para revisarlo.
- **R-5** Si dos personas llenan el **mismo registro agendado de Prevención** sin red, se juntan las respuestas por pregunta (R-4); el primero que envíe `cerrar` lo cierra y el `cerrar` del otro llega como "ya cerrado" → requiere atención.
- **R-6** Los permisos del paquete se usan solo para mostrar u ocultar en la UI sin red. Si un permiso o el acceso a una obra se revocó mientras tanto, la API rechaza (403) → requiere atención.
- **R-7** La cola y las fotos pendientes pertenecen a un `usuarioId` y solo se envían con la sesión de ese usuario.
- **R-8** Las fechas y horas de lo hecho sin red son las **del momento de captura en el teléfono** (`capturadoEn`, en America/Santiago), no las del envío.
- **R-9** El PDF, el Análisis IA (cuando exista) y el dashboard con datos frescos **requieren conexión**. Sin red se ve el último dashboard guardado, con la hora en que se guardó.

## 7. Validaciones

- Al cerrar un registro sin red: obligatorias respondidas y fotos obligatorias presentes, con las preguntas del paquete.
- Al finalizar una visita sin red: las mismas validaciones que hoy hace la app.
- Paquete con más de **7 días** sin actualizar: aviso "Datos desactualizados; conéctate para actualizar". Se puede seguir trabajando.
- Espacio: si las fotos pendientes pasan de **500 MB**, aviso para sincronizar antes de seguir tomando fotos.
- La API valida todo igual que hoy (Zod, permisos, alcance por obra), más `clienteId` (UUID) y `capturadoEn` (ISO, no futuro más allá de 5 min de tolerancia).

## 8. Estados

Estados **locales** de sincronización, que no se agregan a la API:

| Entidad local | Estados |
|---|---|
| Operación de cola | `pendiente` → `enviando` → (hecha, se borra) · `error_red` (reintenta) · `requiere_atencion` (manual) |
| Visita / hallazgo / registro / foto | `sincronizado` · `pendiente` · `requiere_atencion` (lo calcula la cola) |

Los estados de negocio (`EN_CURSO`/`FINALIZADA`, `BORRADOR`/`CERRADO`) no cambian.

## 9. Integraciones

- `alcop-api`: los endpoints actuales con los cambios de §4.3 y el nuevo `GET /api/movil/paquete`.
- Push (`app-movil.md §7`): sin cambios. Los avisos a titulares salen cuando la operación llega al servidor, no cuando se hizo sin red.
- Dependencias nuevas en la app: `expo-sqlite`, `expo-file-system`, `@tanstack/react-query-persist-client`, `@tanstack/query-async-storage-persister`, más un generador de UUID (`expo-crypto` → `randomUUID`).

## 10. Pendientes / decisiones abiertas

- [ ] **Alcance comercial**: la propuesta excluye el modo sin conexión. ¿Se cobra como adicional o se absorbe? Estimación técnica: **~9–11 días hábiles** (API 2–3; motor local + cola + fotos 4–5; pantallas y estados 2; QA en dispositivos reales con modo avión 1). Lo decide Christian (VIAIN).
- [x] **Ventana de la agenda** en el paquete: −7/+14 días (aprobado 03-12-2026).
- [x] **Duración de la sesión**: 30 días, renovable cada 24 h (aprobado 03-12-2026). Better Auth no permite una duración distinta por cliente, así que **aplica también a la web**.
- [x] **Fotos de servidor sin red**: no se descargan (aprobado 03-12-2026).
- [x] R-5 confirmado: respuestas combinadas por pregunta; el segundo `cerrar` de otra persona da 409 (aprobado 03-12-2026).
- [ ] **Web**: mostrar "Realizado … · sincronizado …" en el detalle de visitas y registros (la API ya lo entrega en `capturadoEn`/`creadoEn` y `sincronizacion`; los PDF ya lo muestran).

## 11. Plan de implementación (olas)

1. **API**: `clienteId` e idempotencia, `capturadoEn`, parche de respuestas, acciones finales idempotentes, `GET /api/movil/paquete` y validación de acceso por obra en las escrituras. Con tests Vitest de idempotencia.
2. **App — base**: SQLite, repositorio local, cola y motor de sync, persister de TanStack Query y fotos en `documentDirectory`.
3. **App — flujos**: visitas (crear, hallazgos, fotos, finalizar) y registros (aplicar, llenar, fotos, cerrar) sobre el repositorio local.
4. **App — UX**: indicador de red y pendientes, pantalla "Sincronización", avisos de sesión y de logout.
5. **QA** en Android e iOS reales: modo avión a mitad de la subida, app cerrada a la fuerza durante el sync, dos usuarios en el mismo registro agendado, permiso revocado mientras se estaba sin red, y 50+ fotos pendientes.

## 12. Implementación — Ola 1, API (03-12-2026)

- Migración `20261203000000_modo_offline`: enum `OrigenRegistro` (WEB/APP/APP_OFFLINE); `clienteId` (UUID único), `capturadoEn` y `origen` en `VisitaTecnica`, `VisitaPrevencion`, `HallazgoTecnico`, `HallazgoPrevencion` y `RespuestaFormulario` (+ `cerradoCapturadoEn`); `clienteId` + `capturadoEn` + `origen` + `creadoPor` en las tres tablas de fotos y `creadoPor` en `HallazgoTecnico` (QA-OFF-API-003/005); `respondidoEn` en `RespuestaPregunta`.
- `src/shared/offline.ts`: schemas (`clienteId` UUID, `capturadoEn` no futura con 5 min de tolerancia, `origen`), lectura desde multipart, detección del choque de único y textos de sincronización para reportes.
- Creaciones idempotentes (crear visita, alta de hallazgo, foto de hallazgo, aplicar formulario técnico, foto de pregunta): 201 la primera vez, **200 con lo ya creado** en un reintento; 409 si el `clienteId` es de otro usuario o de otra entidad padre; 404 si lo ya creado fue eliminado; **403 si se revocó el acceso a la obra** (la reutilización también pasa por `asegurarAcceso` — QA-OFF-API-003). Carreras resueltas con el índice único.
- Tabla `OperacionCliente` (clienteId → entidad): "aplicar formulario técnico" que **retoma** un borrador compartido recuerda su `clienteId`, así un reintento devuelve el mismo registro aunque otra persona lo haya cerrado entre medio (QA-OFF-API-006).
- Registro agendado de Prevención iniciado sin conexión: su `fechaHora` toma `capturadoEn` (QA-OFF-API-007).
- Catálogos del paquete según permiso: categorías y niveles de riesgo solo con `PREV_INSPECCION`; tipos de hallazgo solo con `TEC_INSPECCION` (QA-OFF-API-008).
- `finalizar` visita y `cerrar` registro: idempotentes para quien lo hizo (200 sin nuevo push); 409 si fue otra persona.
- Acceso por obra (`obrasService.asegurarAcceso`) en **todas** las escrituras de visitas y registros de ambas áreas (`esAdmin` pasa siempre). Cierra el pendiente de `app-movil.md §7`. Programación sigue pendiente.
- `GET /api/movil/paquete` (módulo `movil`): `me`, obras con unidades, catálogos, formularios técnicos con preguntas, registros agendados de Prevención de la ventana, borradores técnicos y visitas en curso del usuario, con los mismos DTO de los detalles. Tope de 300 registros por lista (`recortado: true`).
- DTO: visitas y hallazgos exponen `origen`/`capturadoEn`/`creadoEn`; registros, `sincronizacion` y `respondidoEn` por respuesta. Los PDF agregan la fila "Sin conexión" cuando captura y llegada difieren más de 5 min.
- Sesión Better Auth: 30 días, renovable cada 24 h.
- Tests: `tests/offline.test.ts` y `tests/visitas-offline.test.ts` (38 tests en verde en total, incluido `tests/registros-tecnica-offline.test.ts`). Prueba manual contra la base local: reintentos 201→200 sin duplicar, finalizar/cerrar dos veces → 200, guardado parcial no borra respuestas, `clienteId` inválido → 422.

## 13. Implementación — Olas 2 a 4, app (03-12-2026)

- **Base local** (`src/lib/offline/`): `db.ts` (expo-sqlite; tablas `visita`, `hallazgo`, `registro`, `respuesta`, `foto`, `cola`, `paquete`), `repo.ts` (repositorio local), `cola.ts`, `sync.ts` (motor), `paquete.ts`, `acciones.ts` (lo que usan las pantallas), `red.ts` (expo-network → `onlineManager`), `archivos.ts` (fotos en `documentDirectory/pendientes/`), `sesion.ts`, `motor.ts`.
- Diferencias con §4.2: no hay tabla `id_map`; cada fila guarda su `serverId`. Visitas y registros guardan la **copia del servidor** (`servidor`, mismo DTO del detalle) y aparte lo hecho en el teléfono (`local`: cierre, finalizar, hallazgos/fotos quitados). Así un paquete o un refresco nunca pisa lo pendiente. Claves: `AREA-id:usuario` (del servidor) y `l_<clienteId>` (creado en el teléfono); la URL acepta el id de servidor o la clave local.
- **Cola**: FIFO por grupo (visita o registro): una operación espera a las anteriores de su grupo, que reemplaza el `dependeDe` de §4.2. Coalescencia: un solo `GUARDAR_RESPUESTAS` por registro (manda solo las preguntas editadas, con `respondidoEn`); borrar algo aún no enviado lo quita de la cola. Errores según §5.4 (red → reintento 5 s/30 s/2 min/10 min; 401 → pausa y aviso; 4xx → requiere atención; 404 en borrados = hecho). Lo que quedó "enviando" al cerrar la app vuelve a pendiente al abrir.
- **Pantallas**: nueva visita, detalle de visita, agregar registro (catálogos y unidades del paquete), aplicar formulario técnico (retoma el abierto del teléfono), llenado de registro (guarda cada respuesta en el teléfono con 0,8 s de espera y al salir; validación de cierre local) y agenda del Inicio, todas sobre el repositorio local. Las listas juntan lo pendiente del teléfono con lo del servidor; sin red muestran lo guardado.
- **UX**: indicador en el encabezado (nube + contador; rojo si algo requiere atención), pantalla **Sincronización** (estado, último paquete, "Sincronizar ahora", "Actualizar datos", pendientes por visita/registro con Reintentar/Descartar, aviso >500 MB de fotos), avisos "Sin conexión", "Datos desactualizados" (>7 días) e "Ingresa de nuevo para enviar N cambios" (401). Cerrar sesión con pendientes pide doble confirmación y borra lo local del usuario. Las fotos del servidor sin red muestran "Foto disponible con conexión".
- **Sesión sin red**: con cookie guardada y un error de red (no 401) se sigue con el último usuario conocido.
- Caché de lecturas persistida (TanStack `PersistQueryClientProvider` sobre `expo-sqlite/kv-store`, 7 días, sin fotos).
- Expo Go: el push se omite (`isRunningInExpoGo`), porque en Android SDK ≥ 53 sus listeners botan la app.
- **Prueba en emulador Android (Expo Go, API local)**, en modo avión: crear visita, nota técnica con foto de cámara, finalizar, aplicar formulario técnico y responder; al volver la red se envió todo solo y la base quedó con `origen = APP_OFFLINE`, `capturadoEn` (teléfono) ≠ `creadoEn` (llegada), foto subida, hora de término y `respondidoEn` por respuesta. Falta la Ola 5 (QA en teléfonos reales).

## 14. Correcciones QA (03-12-2026)

- **QA-OFF-API-009 / 003:** al borrar una foto enviada por la app se guarda su `clienteId` en `OperacionCliente` (`FOTO_ELIMINADA`, con `contexto` = obra y entidad padre: hallazgo, o registro + pregunta). Un reintento de esa subida valida como una foto viva: otro autor u otro padre → 409; sin acceso a la obra → 403; si todo calza → 404 (no se recrea). Si la foto sigue guardada pero su hallazgo, visita, agendamiento u obra se eliminó, el reintento también responde 404.
- **QA-OFF-APP-001:** la app edita hallazgos (datos, no fotos): si no se ha enviado, cambia su alta pendiente; si ya está en el servidor, queda editado en el teléfono y se envía `EDITAR_HALLAZGO` (PATCH), coalescido por hallazgo.
- **QA-OFF-APP-002:** `POST /visitas/:id/finalizar` acepta `horaTermino` (≥ inicio): la app la envía en la misma operación; un rechazo deja la visita en "requiere atención".
- **QA-OFF-APP-003:** cada respuesta local guarda si su **última** edición fue sin señal (`respuesta.sinSenal`). El origen del envío se calcula al enviar: `APP_OFFLINE` si alguna respuesta que viaja se capturó sin señal; si se volvió a editar con señal, cuenta esa última captura.
- **QA-OFF-APP-004:** al tocar Cámara o Galería con más de 500 MB de fotos por enviar, aviso con opción de continuar.

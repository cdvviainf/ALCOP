# ia-proveedores.md — Maestro de Proveedores de IA (ALCOP)

> Estado: **v0.2 borrador (16-12-2026)** — v0.2 agrega **control de presupuesto** (§11).
> Estado anterior: **v0.1 borrador (16-12-2026)** — pedido de Christian: "un maestro de datos de la o las IAs a utilizar, de
> distintos proveedores, pudiendo activar una u otra" para el **Asistente IA de visitas**. Las decisiones marcadas
> **(D-n)** son propuestas de VIAIN, revisables antes de cerrar. El comportamiento del asistente en sí (qué propone,
> en qué pantallas, con qué prompt) es otro spec: `asistente-visitas-ia.md` (pendiente).
>
> Supersede la decisión canónica "adaptador configurado por `AI_PROVIDER`" de `CLAUDE.md`: el proveedor activo pasa
> a elegirse **desde la web**, no por variable de entorno. El adaptador sigue siendo intercambiable (CLAUDE.md §12.10).

## 1. Propósito

Registrar en el sistema una o más **configuraciones de IA** (proveedor + modelo + credencial) y elegir cuál queda
**activa para cada uso** (hoy: el asistente de visitas). Así ALCOP puede cambiar de proveedor o de modelo, o tener
uno de respaldo, sin tocar código ni redesplegar.

## 2. Actores

- **Administrador** (`esAdmin`): único que ve y administra el maestro, prueba la conexión y asigna el proveedor
  activo por uso **(D-1)**. Motivo: maneja credenciales con costo asociado.
- **Usuarios del asistente** (inspectores): no ven el maestro; solo consumen el uso asignado. Pueden consultar si el
  asistente está disponible (`GET /api/nucleo/ia/usos/:uso/disponible`, sin datos del proveedor).

## 3. Glosario

- **Proveedor**: empresa/API (Google Gemini, OpenAI, Anthropic Claude) o `MOCK` (respuestas simuladas, pruebas).
- **Configuración de IA (`ProveedorIA`)**: un registro del maestro = proveedor + modelo + API key + parámetros.
  Puede haber varias del mismo proveedor (p. ej. un modelo rápido y uno de mayor calidad).
- **Uso (`UsoIA`)**: tarea del sistema que usa IA. Inicial: `ASISTENTE_VISITAS`. Se agregan otros a futuro
  (p. ej. análisis de fotos de registros) **(D-2)**.
- **Asignación**: qué configuración está activa para un uso. **Una sola por uso** **(D-3)**.

## 4. Modelo de datos

```prisma
enum TipoProveedorIA {
  MOCK
  GEMINI
  OPENAI
  ANTHROPIC
}

enum UsoIA {
  ASISTENTE_VISITAS
}

model ProveedorIA {
  id             Int             @id @default(autoincrement())
  nombre         String          // visible, ej. "Gemini Flash (principal)"
  proveedor      TipoProveedorIA
  modelo         String          // id del modelo en la API del proveedor, ej. "gemini-2.5-flash"
  apiKeyCifrada  String?         // AES-256-GCM (iv:tag:datos, base64). Null solo en MOCK.
  apiKeyFinal    String?         // últimos 4 caracteres, para mostrar "••••abcd"
  baseUrl        String?         // opcional: endpoint alternativo (proxy / compatible OpenAI)
  temperatura    Decimal?        @db.Decimal(3, 2) // 0–2; null = default del proveedor
  maxTokens      Int?            // tope de salida; null = default del adaptador
  activo         Boolean         @default(true)
  notas          String?
  // Resultado de la última prueba de conexión
  ultimaPruebaEn DateTime?
  ultimaPruebaOk Boolean?
  ultimaPruebaMsg String?
  // Presupuesto (§11): precios USD por 1M tokens y tope mensual USD (null = sin tope)
  precioEntradaUsd    Decimal? @db.Decimal(10, 4)
  precioSalidaUsd     Decimal? @db.Decimal(10, 4)
  presupuestoMensualUsd Decimal? @db.Decimal(10, 2)
  alertaPorcentaje    Int      @default(80)
  asignaciones   AsignacionUsoIA[]
  consumos       ConsumoIA[]
  creadoEn       DateTime        @default(now())
  creadoPor      String?
  actualizadoEn  DateTime?       @updatedAt
  actualizadoPor String?
  eliminadoEn    DateTime?
  eliminadoPor   String?
}

model AsignacionUsoIA {
  uso            UsoIA       @id
  proveedorIAId  Int
  proveedorIA    ProveedorIA @relation(fields: [proveedorIAId], references: [id])
  actualizadoEn  DateTime    @updatedAt
  actualizadoPor String?
}

model ConsumoIA {            // una fila por llamada al proveedor (§11)
  id            Int         @id @default(autoincrement())
  proveedorIAId Int
  uso           UsoIA?      // null = prueba de conexión
  usuarioId     String?
  tokensEntrada Int         @default(0)
  tokensSalida  Int         @default(0)
  costoUsd      Decimal     @db.Decimal(12, 6)
  ok            Boolean
  error         String?
  creadoEn      DateTime    @default(now())
}
```

**Cifrado de la API key (D-4):** AES-256-GCM con la clave de la variable de entorno **`IA_SECRET_KEY`** (32 bytes en
base64; `openssl rand -base64 32`). Es independiente de `BETTER_AUTH_SECRET` para poder rotar uno sin perder el otro.
Si falta, la API arranca igual pero **no permite guardar ni usar** configuraciones con API key (error
`IA_SECRET_NO_CONFIGURADO`). Si se cambia `IA_SECRET_KEY`, las keys guardadas quedan ilegibles y hay que volver a
ingresarlas (la prueba de conexión lo informa).

## 5. Flujos

1. **Alta:** admin crea una configuración (nombre, proveedor, modelo, API key, opcionales). Se guarda cifrada.
2. **Probar conexión:** botón por configuración → `POST /ia/proveedores/:id/probar` hace una llamada mínima al
   proveedor ("responde OK") y guarda fecha, resultado y mensaje. No consume más que unos pocos tokens.
3. **Activar para un uso:** en la sección "Uso activo", el admin elige qué configuración atiende
   `ASISTENTE_VISITAS` → `PUT /ia/usos/:uso { proveedorIAId }`. Cambiar la asignación es inmediato (sin redeploy).
4. **Consumo (asistente):** el módulo que usa IA pide `getProveedorParaUso('ASISTENTE_VISITAS')` →
   el registro de adaptadores entrega el adaptador del proveedor con la key descifrada en memoria.
5. **Editar:** se puede cambiar todo; la API key solo se reemplaza si se envía una nueva (vacío = se conserva).

## 6. Reglas

- **R-1** La API key **nunca** se devuelve por la API ni se registra en logs; solo `tieneApiKey` y `apiKeyFinal`.
- **R-2** `MOCK` no requiere API key; los demás proveedores sí (al crear).
- **R-3** Solo se puede asignar a un uso una configuración **activa y no eliminada**.
- **R-4** No se puede **desactivar ni eliminar** una configuración que esté asignada a un uso: primero se asigna
  otra o se quita la asignación (`DELETE /ia/usos/:uso`).
- **R-5** Sin asignación para un uso, el asistente queda **no disponible** (la UI oculta/deshabilita el botón).
  **Sin respaldo automático** a otro proveedor si el activo falla **(D-5)**: el error se muestra y el admin decide
  cambiar la asignación.
- **R-6** Eliminar = soft delete (CLAUDE.md §12.7).
- **R-7** El nombre es único entre configuraciones no eliminadas.
- **R-8** La variable `AI_PROVIDER` queda obsoleta para elegir proveedor; se elimina del contrato **(D-6)**.

## 7. Validaciones

- `nombre` 1–80; `modelo` 1–120; `baseUrl` URL https válida; `temperatura` 0–2; `maxTokens` 1–32000.
- `apiKey` 8–500 caracteres, sin espacios.
- `proveedor` no se puede cambiar si cambia la naturaleza de la key: al cambiar de proveedor se exige key nueva
  (salvo a/desde `MOCK`).

## 8. API (`/api/nucleo/ia`, todo `requireAdmin` salvo lo indicado)

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/ia/proveedores` | Listado (sin keys) con estado de última prueba y usos asignados |
| GET | `/ia/proveedores/:id` | Detalle |
| POST | `/ia/proveedores` | Crear |
| PATCH | `/ia/proveedores/:id` | Actualizar (key opcional) |
| DELETE | `/ia/proveedores/:id` | Soft delete (R-4) |
| POST | `/ia/proveedores/:id/probar` | Prueba de conexión |
| GET | `/ia/usos` | Usos con su configuración asignada (o null) |
| PUT | `/ia/usos/:uso` | Asignar configuración (R-3) |
| DELETE | `/ia/usos/:uso` | Quitar asignación |
| GET | `/ia/usos/:uso/disponible` | **requireAuth**: `{ disponible: boolean }` para la UI del asistente |

## 9. Integraciones

- Adaptadores por proveedor en `alcop-api/src/shared/ai/` (`gemini`, `openai`, `anthropic`, `mock`) por HTTP
  (`fetch`), sin SDKs nuevos. Contrato común: `generar({ sistema, mensajes, imagenes? }) → { texto, tokensEntrada?,
  tokensSalida? }`. El asistente de visitas arma su prompt sobre este contrato.
- Web: pantalla **Configuración › Proveedores de IA** (solo admin) — lista, formulario, probar conexión y selector
  del uso activo.
- Costos: los cobra cada proveedor a la cuenta de ALCOP (alcop-esquema.html §11).

## 11. Control de presupuesto (v0.2)

**Propósito:** acotar el gasto en IA, que cobra cada proveedor por tokens a la cuenta de ALCOP.

- **P-1 Precios por configuración:** el admin ingresa el precio del modelo en **USD por millón de tokens** de entrada y de
  salida (los publica cada proveedor; cambian en el tiempo, por eso no se fijan en el código). La pantalla enlaza la
  página de precios de cada proveedor.
- **P-2 Costo por llamada:** `costo = tokensEntrada × precioEntrada / 1e6 + tokensSalida × precioSalida / 1e6`, con los
  tokens **reales** que informa el proveedor en cada respuesta (incluyen las imágenes). `MOCK` cuesta 0.
- **P-3 Registro:** toda llamada (uso del asistente y pruebas de conexión) queda en `ConsumoIA`, exitosa o no.
- **P-4 Presupuesto mensual:** opcional por configuración (USD). El mes es **calendario en hora de Chile**. Si se define
  presupuesto, los dos precios son obligatorios (sin precio no se puede calcular el gasto).
- **P-5 Bloqueo:** antes de cada llamada se compara el gasto del mes con el presupuesto; si lo alcanzó o superó, la
  llamada se rechaza con `IA_PRESUPUESTO_AGOTADO` (el asistente informa al usuario). La última llamada puede pasarse
  levemente del tope (el costo exacto se conoce recién con la respuesta). La prueba de conexión no se bloquea.
- **P-6 Alerta:** al superar `alertaPorcentaje` (default 80 %) la pantalla lo muestra en amarillo; al 100 %, en rojo.
  Aviso por correo/push al admin: pendiente (depende de `alertas.md`).
- **P-7 Estimación:** el formulario muestra un costo aproximado **por consulta** con un perfil típico de visita
  (≈ 4.000 tokens de entrada — texto + 3 fotos — y ≈ 800 de salida) y cuántas consultas alcanza el presupuesto.
  Es referencial: el consumo real se mide con P-2.
- **P-8 Visibilidad:** el listado muestra por configuración el gasto del mes, número de llamadas y % del presupuesto.

## 10. Pendientes

- [ ] Spec del **Asistente IA de visitas** (`asistente-visitas-ia.md`): qué genera, en qué pantallas (web/app),
  formato fijo del informe (CLAUDE.md §7), revisión obligatoria del usuario antes de guardar.
- [x] Registro de consumo y presupuesto mensual — v0.2 (§11).
- [ ] Aviso por correo/push al superar el umbral (P-6) e historial de consumo por mes en pantalla.
- [ ] Respaldo automático entre proveedores — diferido (D-5).
- [ ] `IA_SECRET_KEY` en Coolify PRD antes de cargar keys reales.

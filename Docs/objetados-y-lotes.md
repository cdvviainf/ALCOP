# Registros técnicos objetados, corrección y avance por lote — Spec

> **Versión:** v0.1 · **Fecha:** 03-12-2026 · **Estado:** en implementación (pedido de Christian del 03-12-2026)
> Complementa `registros-tecnica.md` (estado del registro y corrección) y el anexo Dashboard de `nucleo-compartido.md` (donas, gráfico mensual y detalle por obra). Donde contradiga a esos documentos, prevalece este.

## 1. Propósito

1. Un registro técnico cerrado con alguna respuesta **No cumple** queda **Objetado**.
2. Una respuesta No cumple de un registro objetado se puede **corregir a Cumple**, dejando registro de quién, cuándo, una observación obligatoria y una foto opcional.
3. El Dashboard muestra los **objetados** (total y por obra), los gráficos mensuales pasan a ser **solo de registros** y cada obra abre un **detalle por lote**.

## 2. Actores

- **Usuario con `TEC_REGISTROS` = TOTAL** (o `esAdmin`) y acceso a la obra: corrige respuestas.
- **Usuario con `TEC_REGISTROS` o `TEC_PROGRAMACION` ≥ LECTURA**: ve objetados en el Dashboard y el detalle por lote (mismo permiso que el estado de registros actual).

## 3. Glosario

- **Objetado**: registro técnico CERRADO con ≥ 1 respuesta de tipo Checkbox en `NO_CUMPLE`. Es un estado **derivado** (no se guarda): deja de serlo cuando ya no quedan No cumple.
- **Corrección**: cambio de una respuesta `NO_CUMPLE` → `CUMPLE` en un registro cerrado, con su traza.
- **Lote** (en el detalle por obra): cada **unidad de lote** de la obra (`LoteUnidad`, p. ej. "Casa 002").

## 4. Modelo de datos

```prisma
model CorreccionRespuesta {            // traza de cada corrección (no se edita ni borra)
  id                  Int
  respuestaPreguntaId Int  → RespuestaPregunta
  valorAnterior       String           // "NO_CUMPLE"
  valorNuevo          String           // "CUMPLE"
  observacion         String           // obligatoria, 1–2000
  usuarioId           String → Usuario // quién
  creadoEn            DateTime         // cuándo
  foto                CorreccionFoto?  // opcional
}
model CorreccionFoto { id, correccionId @unique, mimetype, calidad, tamano, ancho?, alto?, data CorreccionFotoData? }
model CorreccionFotoData { id, fotoId @unique, datos Bytes }   // binario en la BD (mismo patrón que las demás fotos)
```

- `EstadoRegistroTecnico` (API) pasa a `EN_PROGRESO | COMPLETADO | OBJETADO`. `COMPLETADO` = cerrado **sin** No cumple.
- El enum de la BD (`BORRADOR`/`CERRADO`) no cambia.

## 5. Flujos

### 5.1 Corregir a Cumple
1. En el detalle web de un registro técnico **objetado**, cada pregunta respondida "No cumple" muestra **Corregir a Cumple**.
2. Se abre un diálogo: **Observación** (obligatoria) y **Foto** (opcional, una).
3. `POST /api/tecnica/registros/:id/preguntas/:preguntaId/correcciones` (multipart: `observacion`, `imagen` opcional). En una transacción: bloquea el registro, crea la corrección (+ foto) y deja la respuesta en `CUMPLE`.
4. Devuelve el detalle del registro. Si ya no quedan No cumple, pasa a **Completado**.
5. Bajo la pregunta se muestra el historial: "Corregido de No cumple a Cumple el 03-12-2026 15:40 por Nombre — observación" + foto. El PDF también lo muestra.

### 5.2 Dashboard
- **Dona "Registros Técnica"** y cuadro por obra: se agrega **Objetados** (los objetados salen de Completados). Unidad y reglas de vencido/en proceso/no iniciado: las del anexo Dashboard vigente.
- **Gráficos mensuales** (uno por área, filtrables por obra, últimos 12 meses): se quitan las visitas.
  - **Técnica**: Totales, Completados, Objetados y Vencidos.
  - **Prevención**: Totales y Vencidos.
  - Mes de cada registro (misma unidad que la dona): el de su `fechaHora` si tiene registro; si no, el del término de su plazo (Prevención: el día agendado). Así un vencido sin registro cae en el mes en que venció.
  - `GET /api/nucleo/dashboard/visitas-mensuales` se reemplaza por `GET /api/nucleo/dashboard/registros-mensuales?obraId=&meses=12`.
- **Al pinchar una obra** (cuadro por obra) se abre `/dashboard/obras/:id`: tabla por lote.

### 5.3 Detalle por lote (`GET /api/nucleo/dashboard/obras/:obraId/lotes`)
Columnas: **Lote, Completados, Objetados, En proceso, Vencidos, No iniciados**.

- **Unidad de conteo: formulario × lote.** Para cada unidad de lote:
  - **Formularios aplicables**: los técnicos (no eliminados) asociados a su tipo de lote vía procedimientos (`TipoLote → Procedimiento → Formulario`, procedimiento activo), más cualquier otro formulario que tenga un registro de esa unidad.
  - **Registro de la unidad**: registro técnico de la obra cuya respuesta "Unidad (Lote)" es esa unidad. Si hay varios del mismo formulario, cuenta el más reciente.
  - Estado: con registro → Completado / Objetado / En proceso (borrador); un borrador con el plazo vencido cuenta como Vencido. Sin registro → **Vencido** si el formulario estaba agendado en la obra y todas sus ventanas ya terminaron; si no, **No iniciado**.
- Registros técnicos sin unidad (formularios sin pregunta "Unidad (Lote)", respondidos con "Otro" o de unidades eliminadas) van en una fila final **"Sin lote"**; ahí cuenta **cada registro** (sin unidad no se puede saber si dos son la misma aplicación).
- **Orden** (de peor a mejor): más objetados; a igual, más vencidos; a igual, más no iniciados; a igual, por número de lote (orden del tipo de lote y correlativo). "Sin lote" al final.
- Al pinchar un número se despliegan esos formularios. Los que tienen registro (objetados, completados, en proceso, vencidos con borrador) permiten **Ver** (detalle web) y **PDF** (solo cerrados).

## 6. Reglas

- **R-1** Solo se corrige `NO_CUMPLE → CUMPLE`, solo en registros técnicos **cerrados**, solo preguntas Checkbox. Cualquier otro cambio sigue prohibido en un registro cerrado.
- **R-2** La observación es obligatoria; la foto es opcional (≤ `IMAGEN_MAX_MB`, se optimiza con la calidad configurada).
- **R-3** La corrección no se puede deshacer ni borrar (traza de auditoría). Una nueva disconformidad requiere aplicar el formulario de nuevo.
- **R-4** Corregir no cambia `fechaRevision`, `fechaHora` ni el autor del registro.
- **R-5** Objetado aplica solo a registros técnicos. (Las visitas de Prevención tienen su propio ciclo desde el 09-12-2026: hallazgo → solución, visita `NO_CONFORME` → `FINALIZADA` — `prevencion.md §11`.)

## 7. Validaciones

- 404 registro/pregunta inexistente; 403 sin acceso a la obra; 409 si el registro no está cerrado o la respuesta no es `NO_CUMPLE`; 422 observación vacía o > 2000, imagen inválida; 413 imagen grande.

## 8. Estados

Registro técnico: `EN_PROGRESO` (borrador) → `OBJETADO` (cerrado con No cumple) → `COMPLETADO` (al corregir todas) · o directo `EN_PROGRESO` → `COMPLETADO`.

## 9. Integraciones

- Listado de registros técnicos (web y app): filtro y badge **Objetado**.
- PDF del registro técnico: historial de correcciones bajo cada pregunta.
- App móvil: muestra el estado Objetado; la corrección se hace en la web (v0.1).

## 10. Pendientes / decisiones tomadas sin consulta (revisar con Christian)

- [ ] "Lote" = unidad de lote (`LoteUnidad`), no el tipo de lote.
- [ ] Vencido por lote se basa en la ventana del formulario agendado en la **obra** (la programación no es por lote).
- [ ] Corrección solo desde la web en v0.1 (la app solo muestra el estado).
- [ ] Varios registros del mismo formulario en la misma unidad: cuenta el más reciente.

## 11. Correcciones QA (03-12-2026)

- **QA-OL-001:** todas las lecturas de registros (listado, detalle, PDF, fotos y fotos de corrección) y de visitas (listado, detalle, PDF, fotos) de ambas áreas validan el acceso a la obra (403 sin acceso; `esAdmin` ve todo). El listado de visitas sin `obraId` se acota a las obras con acceso.
- **QA-OL-002:** el filtro de inspectores de las listas de visitas (`GET /api/{tecnica,prevencion}/visitas/inspectores`) solo muestra inspectores con visitas en obras visibles para el usuario.

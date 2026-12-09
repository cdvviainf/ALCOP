import { randomUUID } from 'expo-crypto'

import { VACIO, type Valor } from '../respuestas'
import type {
  AreaCodigo,
  EstadoVisita,
  FotoVisita,
  HallazgoPrevencion,
  HallazgoTecnico,
  ObraMini,
  RegistroDetalle,
  VisitaDetalle,
} from '../tipos'
import { borrarArchivo } from './archivos'
import { estadoGrupo, grupoRegistro, grupoVisita, opsDeGrupo } from './cola'
import { db, json } from './db'
import { emitirCambio } from './eventos'
import { usuarioActual } from './sesion'

/**
 * Repositorio local del trabajo abierto (Docs/app-movil-offline.md §4.1): las pantallas
 * de visita y registro leen de aquí, que junta la copia del servidor con lo pendiente.
 *
 * Claves: lo que viene del servidor usa `AREA-id:usuario`; lo creado en el teléfono, `l_<uuid>`
 * (= su clienteId). En la URL de la pantalla va el id de servidor si ya lo tiene.
 */
export type Hallazgo = HallazgoTecnico | HallazgoPrevencion

export const claveServidor = (area: AreaCodigo, id: number) => `${area}-${id}`
export const esClaveLocal = (s: string) => s.startsWith('l_')
export const clienteIdDe = (clave: string) => clave.slice(2)

function usuarioId(): string {
  const u = usuarioActual()
  if (!u) throw new Error('Sin sesión')
  return u.id
}

const ahora = () => new Date().toISOString()

// ─── Visitas ──────────────────────────────────────────────────────────────────
export interface OverlayVisita {
  /** Datos de una visita creada en el teléfono (sin copia del servidor aún). */
  base?: { obra: ObraMini; fecha: string; horaInicio: string | null; usuario: { id: string; nombre: string } }
  estado?: EstadoVisita
  resumenFinal?: string | null
  horaTermino?: string | null
  /** Hallazgos del servidor quitados en el teléfono (BORRAR_HALLAZGO pendiente). */
  quitados?: number[]
  /** Hallazgos del servidor editados en el teléfono (EDITAR_HALLAZGO pendiente), por id. */
  editados?: Record<string, HallazgoLocalDatos>
}

interface VisitaRow {
  clave: string
  usuarioId: string
  area: AreaCodigo
  serverId: number | null
  servidor: string | null
  local: string
  actualizadoEn: string | null
}

export interface HallazgoLocalDatos {
  /** Hallazgo con el mismo formato del DTO de la API (nombres resueltos del paquete). */
  h: Hallazgo
  /** Campos del multipart de alta. */
  campos: Record<string, string>
}

export interface HallazgoVista {
  clave: string
  local: boolean
  h: Hallazgo
  fotosLocales: { clave: string; uri: string }[]
}

export interface VisitaVista {
  clave: string
  /** Lo que va en la URL: id de servidor o la clave local. */
  param: string
  area: AreaCodigo
  serverId: number | null
  obra: ObraMini
  fecha: string
  horaInicio: string | null
  horaTermino: string | null
  estado: EstadoVisita
  resumenFinal: string | null
  usuario: { id: string; nombre: string }
  hallazgos: HallazgoVista[]
  pendientes: number
  atencion: string | null
}

async function filaVisita(area: AreaCodigo, param: string): Promise<VisitaRow | null> {
  // Solo lo del usuario de la sesión (R-7).
  const u = usuarioActual()?.id ?? ''
  if (esClaveLocal(param)) return db().getFirstAsync<VisitaRow>('SELECT * FROM visita WHERE clave = ? AND usuarioId = ?', param, u)
  const id = Number(param)
  return db().getFirstAsync<VisitaRow>(
    'SELECT * FROM visita WHERE usuarioId = ? AND area = ? AND serverId = ? ORDER BY clave LIKE ? DESC LIMIT 1',
    u,
    area,
    id,
    'l_%'
  )
}

export async function leerVisita(area: AreaCodigo, param: string): Promise<VisitaVista | null> {
  const row = await filaVisita(area, param)
  return row ? componerVisita(row) : null
}

async function componerVisita(row: VisitaRow): Promise<VisitaVista | null> {
  const servidor = json<VisitaDetalle<Hallazgo> | null>(row.servidor, null)
  const local = json<OverlayVisita>(row.local, {})
  const base = servidor ?? (local.base ? { ...local.base, horaTermino: null, estado: 'EN_CURSO' as const, resumenFinal: null, hallazgos: [] } : null)
  if (!base) return null
  const quitados = new Set(local.quitados ?? [])
  const editados = local.editados ?? {}
  const remotos: HallazgoVista[] = base.hallazgos
    .filter((h) => !quitados.has(h.id))
    // Lo editado en el teléfono se ve encima de la copia del servidor (conserva sus fotos).
    .map((h) => ({ clave: `s${h.id}`, local: false, h: editados[h.id] ? { ...editados[h.id].h, id: h.id, fotos: h.fotos } : h, fotosLocales: [] }))
  const idsRemotos = new Set(base.hallazgos.map((h) => h.id))
  const locales = await db().getAllAsync<{ clave: string; serverId: number | null; datos: string }>(
    'SELECT clave, serverId, datos FROM hallazgo WHERE visitaClave = ? ORDER BY creadoEn',
    row.clave
  )
  const fotos = await db().getAllAsync<{ clave: string; entidadClave: string; archivo: string }>(
    "SELECT clave, entidadClave, archivo FROM foto WHERE entidad = 'hallazgo' AND entidadClave IN (SELECT clave FROM hallazgo WHERE visitaClave = ?) ORDER BY capturadoEn",
    row.clave
  )
  const hLocales: HallazgoVista[] = locales
    .filter((l) => l.serverId === null || !idsRemotos.has(l.serverId))
    .map((l) => ({
      clave: l.clave,
      local: true,
      h: json<HallazgoLocalDatos>(l.datos, { h: {} as Hallazgo, campos: {} }).h,
      fotosLocales: fotos.filter((f) => f.entidadClave === l.clave).map((f) => ({ clave: f.clave, uri: f.archivo })),
    }))
  const g = await estadoGrupo(grupoVisita(row.clave))
  return {
    clave: row.clave,
    param: row.serverId ? String(row.serverId) : row.clave,
    area: row.area,
    serverId: row.serverId,
    obra: base.obra,
    fecha: base.fecha,
    horaInicio: base.horaInicio,
    horaTermino: local.horaTermino !== undefined ? local.horaTermino : base.horaTermino,
    estado: local.estado ?? base.estado,
    resumenFinal: local.resumenFinal !== undefined ? local.resumenFinal : base.resumenFinal,
    usuario: base.usuario,
    hallazgos: [...remotos, ...hLocales],
    pendientes: g.pendientes,
    atencion: g.atencion,
  }
}

/** Visitas locales de un área que el servidor aún no conoce del todo (con cambios por enviar). */
export async function visitasConPendientes(area: AreaCodigo): Promise<VisitaVista[]> {
  const u = usuarioActual()
  if (!u) return []
  const rows = await db().getAllAsync<VisitaRow>(
    "SELECT * FROM visita WHERE usuarioId = ? AND area = ? AND (serverId IS NULL OR 'v:' || clave IN (SELECT grupo FROM cola)) ORDER BY actualizadoEn DESC",
    u.id,
    area
  )
  const out: VisitaVista[] = []
  for (const r of rows) {
    const v = await componerVisita(r)
    if (v) out.push(v)
  }
  return out
}

/**
 * Guarda la copia del servidor de una visita. `generadoEn` evita que un paquete
 * descargado antes de una sincronización pise una copia más nueva.
 */
export async function guardarVisitaServidor(area: AreaCodigo, v: VisitaDetalle<Hallazgo>, generadoEn = ahora()) {
  const u = usuarioId()
  const row = await filaVisita(area, String(v.id))
  if (row) {
    if (row.actualizadoEn && row.actualizadoEn > generadoEn) return
    const local = json<OverlayVisita>(row.local, {})
    const ids = new Set(v.hallazgos.map((h) => h.id))
    if (local.quitados) local.quitados = local.quitados.filter((id) => ids.has(id))
    if (local.editados) for (const k of Object.keys(local.editados)) if (!ids.has(Number(k))) delete local.editados[k]
    if (v.estado === 'FINALIZADA') {
      delete local.estado
      delete local.resumenFinal
      delete local.horaTermino
    }
    await db().runAsync(
      'UPDATE visita SET serverId = ?, servidor = ?, local = ?, actualizadoEn = ? WHERE clave = ?',
      v.id,
      JSON.stringify(v),
      JSON.stringify(local),
      generadoEn,
      row.clave
    )
    // Hallazgos locales ya incluidos en la copia del servidor: se purgan.
    await purgarHallazgosEnviados(row.clave, ids)
  } else {
    await db().runAsync(
      'INSERT INTO visita (clave, usuarioId, area, serverId, servidor, local, actualizadoEn) VALUES (?, ?, ?, ?, ?, ?, ?)',
      `${claveServidor(area, v.id)}:${u}`,
      u,
      area,
      v.id,
      JSON.stringify(v),
      '{}',
      generadoEn
    )
  }
  emitirCambio()
}

async function purgarHallazgosEnviados(visitaClave: string, idsServidor: Set<number>) {
  const enviados = await db().getAllAsync<{ clave: string; serverId: number }>(
    'SELECT clave, serverId FROM hallazgo WHERE visitaClave = ? AND serverId IS NOT NULL',
    visitaClave
  )
  for (const h of enviados) if (idsServidor.has(h.serverId)) await borrarHallazgoLocal(h.clave)
}

export async function crearVisitaLocal(input: {
  area: AreaCodigo
  obra: ObraMini
  fecha: string
  horaInicio: string | null
}): Promise<{ clave: string; clienteId: string }> {
  const u = usuarioActual()
  if (!u) throw new Error('Sin sesión')
  const clienteId = randomUUID()
  const clave = `l_${clienteId}`
  const local: OverlayVisita = {
    base: { obra: input.obra, fecha: input.fecha, horaInicio: input.horaInicio, usuario: { id: u.id, nombre: u.nombre } },
  }
  await db().runAsync(
    'INSERT INTO visita (clave, usuarioId, area, serverId, servidor, local, actualizadoEn) VALUES (?, ?, ?, NULL, NULL, ?, ?)',
    clave,
    u.id,
    input.area,
    JSON.stringify(local),
    ahora()
  )
  emitirCambio()
  return { clave, clienteId }
}

export async function actualizarOverlayVisita(clave: string, cambio: (o: OverlayVisita) => OverlayVisita) {
  const row = await db().getFirstAsync<{ local: string }>('SELECT local FROM visita WHERE clave = ?', clave)
  if (!row) return
  await db().runAsync(
    'UPDATE visita SET local = ? WHERE clave = ?',
    JSON.stringify(cambio(json<OverlayVisita>(row.local, {}))),
    clave
  )
  emitirCambio()
}

export async function filaVisitaPorClave(clave: string): Promise<VisitaRow | null> {
  return db().getFirstAsync<VisitaRow>('SELECT * FROM visita WHERE clave = ?', clave)
}

export async function fijarServerIdVisita(clave: string, v: VisitaDetalle<Hallazgo>) {
  await db().runAsync('UPDATE visita SET serverId = ?, servidor = ?, actualizadoEn = ? WHERE clave = ?', v.id, JSON.stringify(v), ahora(), clave)
  emitirCambio()
}

/** Reemplaza la copia del servidor tras una respuesta de la API (finalizar, alta, baja). */
export async function editarServidorVisita(clave: string, cambio: (v: VisitaDetalle<Hallazgo>) => VisitaDetalle<Hallazgo>) {
  const row = await filaVisitaPorClave(clave)
  if (!row?.servidor) return
  const v = cambio(json<VisitaDetalle<Hallazgo>>(row.servidor, {} as VisitaDetalle<Hallazgo>))
  await guardarVisitaServidor(row.area, v)
}

// ─── Hallazgos locales ────────────────────────────────────────────────────────
export async function crearHallazgoLocal(input: {
  visitaClave: string
  area: AreaCodigo
  datos: HallazgoLocalDatos
  fotos: string[]
}): Promise<{ clave: string; clienteId: string; capturadoEn: string }> {
  const u = usuarioId()
  const clienteId = randomUUID()
  const clave = `l_${clienteId}`
  const capturadoEn = ahora()
  await db().withTransactionAsync(async () => {
    await db().runAsync(
      'INSERT INTO hallazgo (clave, usuarioId, visitaClave, area, serverId, datos, creadoEn) VALUES (?, ?, ?, ?, NULL, ?, ?)',
      clave,
      u,
      input.visitaClave,
      input.area,
      JSON.stringify(input.datos),
      capturadoEn
    )
    for (const uri of input.fotos) {
      await db().runAsync(
        "INSERT INTO foto (clave, usuarioId, entidad, entidadClave, preguntaId, archivo, capturadoEn) VALUES (?, ?, 'hallazgo', ?, NULL, ?, ?)",
        `l_${randomUUID()}`,
        u,
        clave,
        uri,
        capturadoEn
      )
    }
  })
  emitirCambio()
  return { clave, clienteId, capturadoEn }
}

export async function hallazgoLocal(clave: string): Promise<{ datos: HallazgoLocalDatos; fotos: string[]; visitaClave: string } | null> {
  const row = await db().getFirstAsync<{ datos: string; visitaClave: string }>('SELECT datos, visitaClave FROM hallazgo WHERE clave = ?', clave)
  if (!row) return null
  const fotos = await db().getAllAsync<{ archivo: string }>(
    "SELECT archivo FROM foto WHERE entidad = 'hallazgo' AND entidadClave = ? ORDER BY capturadoEn",
    clave
  )
  return { datos: json<HallazgoLocalDatos>(row.datos, { h: {} as Hallazgo, campos: {} }), fotos: fotos.map((f) => f.archivo), visitaClave: row.visitaClave }
}

/** Edita un hallazgo aún no enviado: cambia lo que irá en su alta (R-3b). */
export async function actualizarHallazgoLocal(clave: string, datos: HallazgoLocalDatos) {
  await db().runAsync('UPDATE hallazgo SET datos = ? WHERE clave = ?', JSON.stringify(datos), clave)
  emitirCambio()
}

export async function borrarHallazgoLocal(clave: string) {
  const fotos = await db().getAllAsync<{ archivo: string }>("SELECT archivo FROM foto WHERE entidad = 'hallazgo' AND entidadClave = ?", clave)
  for (const f of fotos) borrarArchivo(f.archivo)
  await db().runAsync("DELETE FROM foto WHERE entidad = 'hallazgo' AND entidadClave = ?", clave)
  await db().runAsync('DELETE FROM hallazgo WHERE clave = ?', clave)
  emitirCambio()
}

// ─── Registros ────────────────────────────────────────────────────────────────
export interface OverlayRegistro {
  /** Registro técnico creado en el teléfono: estructura armada desde el paquete. */
  base?: RegistroDetalle
  cerrado?: boolean
  fechaRevision?: string
  /** Fotos del servidor quitadas en el teléfono (BORRAR_FOTO_PREGUNTA pendiente). */
  fotosQuitadas?: number[]
}

interface RegistroRow {
  clave: string
  usuarioId: string
  area: AreaCodigo
  serverId: number | null
  servidor: string | null
  local: string
  actualizadoEn: string | null
}

export interface RegistroVista {
  clave: string
  param: string
  area: AreaCodigo
  serverId: number | null
  /** Copia del servidor con lo local aplicado (cierre y fotos quitadas). */
  reg: RegistroDetalle
  /** Respuestas editadas en el teléfono aún no confirmadas. */
  valores: Map<number, Valor>
  fotosLocales: Map<number, { clave: string; uri: string }[]>
  pendientes: number
  atencion: string | null
}

async function filaRegistro(area: AreaCodigo, param: string): Promise<RegistroRow | null> {
  // Solo lo del usuario de la sesión (R-7).
  const u = usuarioActual()?.id ?? ''
  if (esClaveLocal(param)) return db().getFirstAsync<RegistroRow>('SELECT * FROM registro WHERE clave = ? AND usuarioId = ?', param, u)
  const id = Number(param)
  return db().getFirstAsync<RegistroRow>(
    'SELECT * FROM registro WHERE usuarioId = ? AND area = ? AND serverId = ? ORDER BY clave LIKE ? DESC LIMIT 1',
    u,
    area,
    id,
    'l_%'
  )
}

export async function filaRegistroPorClave(clave: string): Promise<RegistroRow | null> {
  return db().getFirstAsync<RegistroRow>('SELECT * FROM registro WHERE clave = ?', clave)
}

export async function leerRegistro(area: AreaCodigo, param: string): Promise<RegistroVista | null> {
  const row = await filaRegistro(area, param)
  return row ? componerRegistro(row) : null
}

async function componerRegistro(row: RegistroRow): Promise<RegistroVista | null> {
  const local = json<OverlayRegistro>(row.local, {})
  const servidor = json<RegistroDetalle | null>(row.servidor, null) ?? local.base ?? null
  if (!servidor) return null
  const quitadas = new Set(local.fotosQuitadas ?? [])
  const reg: RegistroDetalle = {
    ...servidor,
    cerrado: servidor.cerrado || !!local.cerrado,
    fechaRevision: servidor.fechaRevision ?? local.fechaRevision ?? null,
    respuestas: servidor.respuestas.map((r) => ({ ...r, fotos: r.fotos.filter((f) => !quitadas.has(f.id)) })),
  }
  const resp = await db().getAllAsync<{ preguntaId: number; valor: string }>(
    'SELECT preguntaId, valor FROM respuesta WHERE registroClave = ?',
    row.clave
  )
  const valores = new Map(resp.map((r) => [r.preguntaId, json<Valor>(r.valor, VACIO)]))
  const fotos = await db().getAllAsync<{ clave: string; preguntaId: number; archivo: string }>(
    "SELECT clave, preguntaId, archivo FROM foto WHERE entidad = 'pregunta' AND entidadClave = ? ORDER BY capturadoEn",
    row.clave
  )
  const fotosLocales = new Map<number, { clave: string; uri: string }[]>()
  for (const f of fotos) fotosLocales.set(f.preguntaId, [...(fotosLocales.get(f.preguntaId) ?? []), { clave: f.clave, uri: f.archivo }])
  const g = await estadoGrupo(grupoRegistro(row.clave))
  return {
    clave: row.clave,
    param: row.serverId ? String(row.serverId) : row.clave,
    area: row.area,
    serverId: row.serverId,
    reg,
    valores,
    fotosLocales,
    pendientes: g.pendientes,
    atencion: g.atencion,
  }
}

/** Registros con cambios por enviar o creados en el teléfono. */
export async function registrosConPendientes(area: AreaCodigo): Promise<RegistroVista[]> {
  const u = usuarioActual()
  if (!u) return []
  const rows = await db().getAllAsync<RegistroRow>(
    "SELECT * FROM registro WHERE usuarioId = ? AND area = ? AND (serverId IS NULL OR 'r:' || clave IN (SELECT grupo FROM cola)) ORDER BY actualizadoEn DESC",
    u.id,
    area
  )
  const out: RegistroVista[] = []
  for (const r of rows) {
    const v = await componerRegistro(r)
    if (v) out.push(v)
  }
  return out
}

/** Registros abiertos guardados en el teléfono (para listas sin conexión). */
export async function registrosLocales(area: AreaCodigo): Promise<RegistroVista[]> {
  const u = usuarioActual()
  if (!u) return []
  const rows = await db().getAllAsync<RegistroRow>('SELECT * FROM registro WHERE usuarioId = ? AND area = ?', u.id, area)
  const out: RegistroVista[] = []
  for (const r of rows) {
    const v = await componerRegistro(r)
    if (v) out.push(v)
  }
  return out
}

/** Registro técnico abierto de una obra + formulario (local o del servidor), si existe. */
/** Registro técnico abierto de la obra para ese formulario (cualquier versión: mismo código). */
export async function registroTecnicoAbierto(obraId: number, formularioId: number, codigo?: string): Promise<RegistroVista | null> {
  for (const r of await registrosLocales('TECNICA')) {
    const mismo = r.reg.formulario.id === formularioId || (codigo !== undefined && r.reg.formulario.codigo === codigo)
    if (r.reg.obra.id === obraId && mismo && !r.reg.cerrado) return r
  }
  return null
}

export async function guardarRegistroServidor(area: AreaCodigo, r: RegistroDetalle, generadoEn = ahora()) {
  const u = usuarioId()
  const row = await filaRegistro(area, String(r.id))
  if (row) {
    if (row.actualizadoEn && row.actualizadoEn > generadoEn) return
    const local = json<OverlayRegistro>(row.local, {})
    const ids = new Set(r.respuestas.flatMap((x) => x.fotos.map((f) => f.id)))
    if (local.fotosQuitadas) local.fotosQuitadas = local.fotosQuitadas.filter((id) => ids.has(id))
    if (r.cerrado) {
      delete local.cerrado
      delete local.fechaRevision
    }
    await db().runAsync(
      'UPDATE registro SET serverId = ?, servidor = ?, local = ?, actualizadoEn = ? WHERE clave = ?',
      r.id,
      JSON.stringify(r),
      JSON.stringify(local),
      generadoEn,
      row.clave
    )
  } else {
    await db().runAsync(
      'INSERT INTO registro (clave, usuarioId, area, serverId, servidor, local, actualizadoEn) VALUES (?, ?, ?, ?, ?, ?, ?)',
      `${claveServidor(area, r.id)}:${u}`,
      u,
      area,
      r.id,
      JSON.stringify(r),
      '{}',
      generadoEn
    )
  }
  emitirCambio()
}

/** Guarda la copia del servidor en una fila concreta (tras aplicar/guardar/cerrar). */
export async function guardarRegistroServidorEnClave(clave: string, r: RegistroDetalle) {
  const row = await filaRegistroPorClave(clave)
  if (!row) return
  const local = json<OverlayRegistro>(row.local, {})
  if (r.cerrado) {
    delete local.cerrado
    delete local.fechaRevision
  }
  const ids = new Set(r.respuestas.flatMap((x) => x.fotos.map((f) => f.id)))
  if (local.fotosQuitadas) local.fotosQuitadas = local.fotosQuitadas.filter((id) => ids.has(id))
  await db().runAsync(
    'UPDATE registro SET serverId = ?, servidor = ?, local = ?, actualizadoEn = ? WHERE clave = ?',
    r.id,
    JSON.stringify(r),
    JSON.stringify(local),
    ahora(),
    clave
  )
  // Si el paquete ya traía ese mismo registro con otra clave y sin cambios, sobra.
  const otras = await db().getAllAsync<{ clave: string }>(
    'SELECT clave FROM registro WHERE usuarioId = ? AND area = ? AND serverId = ? AND clave != ?',
    row.usuarioId,
    row.area,
    r.id,
    clave
  )
  for (const o of otras) {
    if ((await opsDeGrupo(grupoRegistro(o.clave))).length === 0) await borrarRegistroLocal(o.clave)
  }
  emitirCambio()
}

export async function crearRegistroTecnicoLocal(base: RegistroDetalle): Promise<{ clave: string; clienteId: string; capturadoEn: string }> {
  const u = usuarioId()
  const clienteId = randomUUID()
  const clave = `l_${clienteId}`
  const capturadoEn = ahora()
  await db().runAsync(
    "INSERT INTO registro (clave, usuarioId, area, serverId, servidor, local, actualizadoEn) VALUES (?, ?, 'TECNICA', NULL, NULL, ?, ?)",
    clave,
    u,
    JSON.stringify({ base } satisfies OverlayRegistro),
    capturadoEn
  )
  emitirCambio()
  return { clave, clienteId, capturadoEn }
}

export async function actualizarOverlayRegistro(clave: string, cambio: (o: OverlayRegistro) => OverlayRegistro) {
  const row = await db().getFirstAsync<{ local: string }>('SELECT local FROM registro WHERE clave = ?', clave)
  if (!row) return
  await db().runAsync('UPDATE registro SET local = ? WHERE clave = ?', JSON.stringify(cambio(json<OverlayRegistro>(row.local, {}))), clave)
  emitirCambio()
}

/** Guarda (o reemplaza) la respuesta editada de una pregunta. */
/** Guarda la respuesta editada; `sinSenal` es de su última captura (define el origen al enviar). */
export async function guardarRespuestaLocal(registroClave: string, preguntaId: number, valor: Valor, sinSenal: boolean) {
  await db().runAsync(
    `INSERT INTO respuesta (registroClave, preguntaId, valor, respondidoEn, version, sinSenal) VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT (registroClave, preguntaId) DO UPDATE SET valor = excluded.valor, respondidoEn = excluded.respondidoEn,
       version = respuesta.version + 1, sinSenal = excluded.sinSenal`,
    registroClave,
    preguntaId,
    JSON.stringify(valor),
    ahora(),
    sinSenal ? 1 : 0
  )
}

export async function respuestasLocales(
  registroClave: string
): Promise<{ preguntaId: number; valor: Valor; respondidoEn: string; version: number; sinSenal: boolean }[]> {
  const rows = await db().getAllAsync<{ preguntaId: number; valor: string; respondidoEn: string; version: number; sinSenal: number }>(
    'SELECT * FROM respuesta WHERE registroClave = ?',
    registroClave
  )
  return rows.map((r) => ({ ...r, valor: json<Valor>(r.valor, VACIO), sinSenal: r.sinSenal === 1 }))
}

/** Tras enviarlas: quita las respuestas que no se editaron mientras tanto. */
export async function confirmarRespuestas(registroClave: string, enviadas: { preguntaId: number; version: number }[]) {
  for (const e of enviadas) {
    await db().runAsync(
      'DELETE FROM respuesta WHERE registroClave = ? AND preguntaId = ? AND version = ?',
      registroClave,
      e.preguntaId,
      e.version
    )
  }
}

export async function crearFotoPreguntaLocal(registroClave: string, preguntaId: number, uri: string) {
  const clienteId = randomUUID()
  const clave = `l_${clienteId}`
  const capturadoEn = ahora()
  await db().runAsync(
    "INSERT INTO foto (clave, usuarioId, entidad, entidadClave, preguntaId, archivo, capturadoEn) VALUES (?, ?, 'pregunta', ?, ?, ?, ?)",
    clave,
    usuarioId(),
    registroClave,
    preguntaId,
    uri,
    capturadoEn
  )
  emitirCambio()
  return { clave, clienteId, capturadoEn }
}

export async function fotoLocal(clave: string): Promise<{ archivo: string; capturadoEn: string; preguntaId: number | null } | null> {
  return db().getFirstAsync('SELECT archivo, capturadoEn, preguntaId FROM foto WHERE clave = ?', clave)
}

export async function borrarFotoLocal(clave: string) {
  const f = await db().getFirstAsync<{ archivo: string }>('SELECT archivo FROM foto WHERE clave = ?', clave)
  if (f) borrarArchivo(f.archivo)
  await db().runAsync('DELETE FROM foto WHERE clave = ?', clave)
  emitirCambio()
}

/** Agrega una foto recién subida a la copia del servidor del registro. */
export async function agregarFotoServidorRegistro(clave: string, preguntaId: number, foto: FotoVisita) {
  const row = await filaRegistroPorClave(clave)
  if (!row?.servidor) return
  const r = json<RegistroDetalle>(row.servidor, {} as RegistroDetalle)
  let resp = r.respuestas.find((x) => x.preguntaId === preguntaId)
  if (!resp) {
    resp = {
      preguntaId,
      valorTexto: null,
      valorNumero: null,
      valorCheckbox: null,
      valorSeleccionMultiple: [],
      valorLoteUnidadId: null,
      valorLoteUnidad: null,
      fotos: [],
    }
    r.respuestas.push(resp)
  }
  if (!resp.fotos.some((f) => f.id === foto.id)) resp.fotos.push(foto)
  await db().runAsync('UPDATE registro SET servidor = ?, actualizadoEn = ? WHERE clave = ?', JSON.stringify(r), ahora(), clave)
  emitirCambio()
}

export async function quitarFotoServidorRegistro(clave: string, fotoId: number) {
  const row = await filaRegistroPorClave(clave)
  if (!row?.servidor) return
  const r = json<RegistroDetalle>(row.servidor, {} as RegistroDetalle)
  for (const x of r.respuestas) x.fotos = x.fotos.filter((f) => f.id !== fotoId)
  await db().runAsync('UPDATE registro SET servidor = ?, actualizadoEn = ? WHERE clave = ?', JSON.stringify(r), ahora(), clave)
  await actualizarOverlayRegistro(clave, (o) => ({ ...o, fotosQuitadas: (o.fotosQuitadas ?? []).filter((id) => id !== fotoId) }))
}

export async function borrarRegistroLocal(clave: string) {
  const fotos = await db().getAllAsync<{ archivo: string }>("SELECT archivo FROM foto WHERE entidad = 'pregunta' AND entidadClave = ?", clave)
  for (const f of fotos) borrarArchivo(f.archivo)
  await db().runAsync("DELETE FROM foto WHERE entidad = 'pregunta' AND entidadClave = ?", clave)
  await db().runAsync('DELETE FROM respuesta WHERE registroClave = ?', clave)
  await db().runAsync('DELETE FROM registro WHERE clave = ?', clave)
  emitirCambio()
}

export async function borrarVisitaLocal(clave: string) {
  const hs = await db().getAllAsync<{ clave: string }>('SELECT clave FROM hallazgo WHERE visitaClave = ?', clave)
  for (const h of hs) await borrarHallazgoLocal(h.clave)
  await db().runAsync('DELETE FROM visita WHERE clave = ?', clave)
  emitirCambio()
}

// ─── Limpieza ─────────────────────────────────────────────────────────────────
/**
 * Descarta los cambios locales de una visita o registro (pantalla Sincronización,
 * con confirmación — R-2). Si la entidad existe en el servidor, se conserva su copia.
 */
export async function descartarGrupo(grupo: string) {
  const [tipo, clave] = [grupo.slice(0, 1), grupo.slice(2)]
  await db().runAsync('DELETE FROM cola WHERE grupo = ?', grupo)
  if (tipo === 'v') {
    const row = await filaVisitaPorClave(clave)
    const hs = await db().getAllAsync<{ clave: string }>('SELECT clave FROM hallazgo WHERE visitaClave = ?', clave)
    for (const h of hs) await borrarHallazgoLocal(h.clave)
    if (row?.serverId) await db().runAsync("UPDATE visita SET local = '{}' WHERE clave = ?", clave)
    else await db().runAsync('DELETE FROM visita WHERE clave = ?', clave)
  } else {
    const row = await filaRegistroPorClave(clave)
    const fotos = await db().getAllAsync<{ archivo: string }>("SELECT archivo FROM foto WHERE entidad = 'pregunta' AND entidadClave = ?", clave)
    for (const f of fotos) borrarArchivo(f.archivo)
    await db().runAsync("DELETE FROM foto WHERE entidad = 'pregunta' AND entidadClave = ?", clave)
    await db().runAsync('DELETE FROM respuesta WHERE registroClave = ?', clave)
    if (row?.serverId) await db().runAsync("UPDATE registro SET local = '{}' WHERE clave = ?", clave)
    else await db().runAsync('DELETE FROM registro WHERE clave = ?', clave)
  }
  emitirCambio()
}

/**
 * Tras importar un paquete: quita del teléfono lo que ya no está abierto en el
 * servidor, no tiene cambios por enviar y no se usó en las últimas 12 horas.
 */
export async function podarTrabajo(usuarioId: string, vigentes: { visitas: Set<string>; registros: Set<string> }) {
  const limite = new Date(Date.now() - 12 * 3600_000).toISOString()
  const grupos = new Set((await db().getAllAsync<{ grupo: string }>('SELECT DISTINCT grupo FROM cola')).map((g) => g.grupo))
  const vs = await db().getAllAsync<{ clave: string; area: string; serverId: number | null; actualizadoEn: string | null }>(
    'SELECT clave, area, serverId, actualizadoEn FROM visita WHERE usuarioId = ?',
    usuarioId
  )
  for (const v of vs) {
    if (grupos.has(grupoVisita(v.clave))) continue
    if (v.serverId && vigentes.visitas.has(`${v.area}-${v.serverId}`)) continue
    if ((v.actualizadoEn ?? '') > limite && v.serverId) continue
    await borrarVisitaLocal(v.clave)
  }
  const rs = await db().getAllAsync<{ clave: string; area: string; serverId: number | null; actualizadoEn: string | null }>(
    'SELECT clave, area, serverId, actualizadoEn FROM registro WHERE usuarioId = ?',
    usuarioId
  )
  for (const r of rs) {
    if (grupos.has(grupoRegistro(r.clave))) continue
    if (r.serverId && vigentes.registros.has(`${r.area}-${r.serverId}`)) continue
    if ((r.actualizadoEn ?? '') > limite && r.serverId) continue
    // Respuestas o fotos sin operación (no debería pasar) también impiden borrar.
    const sucias = await db().getFirstAsync<{ n: number }>(
      "SELECT (SELECT COUNT(*) FROM respuesta WHERE registroClave = ?) + (SELECT COUNT(*) FROM foto WHERE entidad = 'pregunta' AND entidadClave = ?) AS n",
      r.clave,
      r.clave
    )
    if ((sucias?.n ?? 0) > 0) continue
    await borrarRegistroLocal(r.clave)
  }
}

/** Borra todo lo local de un usuario (cerrar sesión). */
export async function borrarTodoDelUsuario(usuarioId: string) {
  const fotos = await db().getAllAsync<{ archivo: string }>('SELECT archivo FROM foto WHERE usuarioId = ?', usuarioId)
  for (const f of fotos) borrarArchivo(f.archivo)
  await db().withTransactionAsync(async () => {
    await db().runAsync('DELETE FROM foto WHERE usuarioId = ?', usuarioId)
    await db().runAsync('DELETE FROM respuesta WHERE registroClave IN (SELECT clave FROM registro WHERE usuarioId = ?)', usuarioId)
    await db().runAsync('DELETE FROM hallazgo WHERE usuarioId = ?', usuarioId)
    await db().runAsync('DELETE FROM visita WHERE usuarioId = ?', usuarioId)
    await db().runAsync('DELETE FROM registro WHERE usuarioId = ?', usuarioId)
    await db().runAsync('DELETE FROM cola WHERE usuarioId = ?', usuarioId)
    await db().runAsync('DELETE FROM paquete WHERE usuarioId = ?', usuarioId)
  })
  emitirCambio()
}

export async function leerVisitaPorClave(clave: string): Promise<VisitaVista | null> {
  const row = await filaVisitaPorClave(clave)
  return row ? componerVisita(row) : null
}

export async function leerRegistroPorClave(clave: string): Promise<RegistroVista | null> {
  const row = await filaRegistroPorClave(clave)
  return row ? componerRegistro(row) : null
}

/** Todas las visitas guardadas en el teléfono de un área (para listas sin conexión). */
export async function visitasLocales(area: AreaCodigo): Promise<VisitaVista[]> {
  const u = usuarioActual()
  if (!u) return []
  const rows = await db().getAllAsync<VisitaRow>('SELECT * FROM visita WHERE usuarioId = ? AND area = ?', u.id, area)
  const out: VisitaVista[] = []
  for (const r of rows) {
    const v = await componerVisita(r)
    if (v) out.push(v)
  }
  return out
}

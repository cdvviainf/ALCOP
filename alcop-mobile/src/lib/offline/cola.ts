import { db, json } from './db'
import { emitirCambio } from './eventos'
import { usuarioActual } from './sesion'

/**
 * Cola de operaciones por enviar (Docs/app-movil-offline.md §5.4). Se envían en orden
 * de creación; dentro de un mismo `grupo` (una visita o un registro) una operación
 * espera a que las anteriores se confirmen, así cada una ya tiene el id de servidor
 * de lo que necesita.
 */
export type TipoOp =
  | 'CREAR_VISITA'
  | 'CREAR_HALLAZGO'
  | 'BORRAR_HALLAZGO'
  | 'EDITAR_HALLAZGO'
  | 'FINALIZAR_VISITA'
  | 'APLICAR_FORMULARIO'
  | 'GUARDAR_RESPUESTAS'
  | 'SUBIR_FOTO_PREGUNTA'
  | 'BORRAR_FOTO_PREGUNTA'
  | 'CERRAR_REGISTRO'

export type EstadoOp = 'pendiente' | 'enviando' | 'error_red' | 'requiere_atencion'

export interface Op {
  id: number
  usuarioId: string
  tipo: TipoOp
  grupo: string
  entidadClave: string
  payload: Record<string, unknown>
  estado: EstadoOp
  intentos: number
  error: string | null
  proximoEn: number | null
  creadaEn: string
}

interface OpRow extends Omit<Op, 'payload'> {
  payload: string
}

export const grupoVisita = (clave: string) => `v:${clave}`
export const grupoRegistro = (clave: string) => `r:${clave}`

let alEncolar: (() => void) | null = null
/** El motor de sync se registra aquí para arrancar después de cada operación nueva. */
export function registrarAlEncolar(fn: () => void) {
  alEncolar = fn
}

function usuario(): string {
  const u = usuarioActual()
  if (!u) throw new Error('Sin sesión')
  return u.id
}

export async function encolar(tipo: TipoOp, grupo: string, entidadClave: string, payload: Record<string, unknown>) {
  await db().runAsync(
    'INSERT INTO cola (usuarioId, tipo, grupo, entidadClave, payload, estado, creadaEn) VALUES (?, ?, ?, ?, ?, ?, ?)',
    usuario(),
    tipo,
    grupo,
    entidadClave,
    JSON.stringify(payload),
    'pendiente',
    new Date().toISOString()
  )
  emitirCambio()
  alEncolar?.()
}

/**
 * Coalescencia (R-3b): un registro tiene a lo más un GUARDAR_RESPUESTAS por enviar.
 * Si el que hay ya se está enviando, se agrega otro para lo editado después.
 */
/**
 * Un único envío pendiente de respuestas por registro. El origen no va en la cola: se
 * calcula al enviar según las respuestas que viajan (QA-OFF-APP-003).
 */
export async function encolarGuardarRespuestas(registroClave: string) {
  const ya = await db().getFirstAsync<{ id: number }>(
    "SELECT id FROM cola WHERE usuarioId = ? AND tipo = 'GUARDAR_RESPUESTAS' AND entidadClave = ? AND estado != 'enviando'",
    usuario(),
    registroClave
  )
  if (ya) {
    emitirCambio()
    alEncolar?.()
    return
  }
  await encolar('GUARDAR_RESPUESTAS', grupoRegistro(registroClave), registroClave, {})
}

function aOp(r: OpRow): Op {
  return { ...r, payload: json<Record<string, unknown>>(r.payload, {}) }
}

export async function opsDelUsuario(usuarioId: string): Promise<Op[]> {
  const rows = await db().getAllAsync<OpRow>('SELECT * FROM cola WHERE usuarioId = ? ORDER BY id', usuarioId)
  return rows.map(aOp)
}

export async function opsDeGrupo(grupo: string): Promise<Op[]> {
  const rows = await db().getAllAsync<OpRow>('SELECT * FROM cola WHERE grupo = ? ORDER BY id', grupo)
  return rows.map(aOp)
}

/** ¿Alguna operación de esta entidad se está enviando ahora? */
export async function enviandoEntidad(entidadClave: string): Promise<boolean> {
  const r = await db().getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM cola WHERE entidadClave = ? AND estado = 'enviando'",
    entidadClave
  )
  return (r?.n ?? 0) > 0
}

/** Quita de la cola lo de una entidad aún no enviada (borrar algo pendiente, R-3b). */
export async function quitarOpsDeEntidad(entidadClave: string) {
  await db().runAsync("DELETE FROM cola WHERE entidadClave = ? AND estado != 'enviando'", entidadClave)
  emitirCambio()
}

export async function actualizarOp(id: number, cambios: Partial<Pick<Op, 'estado' | 'intentos' | 'error' | 'proximoEn'>>) {
  const campos = Object.keys(cambios)
  if (!campos.length) return
  await db().runAsync(
    `UPDATE cola SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
    ...campos.map((c) => (cambios as Record<string, string | number | null>)[c] ?? null),
    id
  )
}

export async function borrarOp(id: number) {
  await db().runAsync('DELETE FROM cola WHERE id = ?', id)
}

/**
 * Encola una operación solo si no hay otra igual por enviar para esa entidad
 * (coalescencia: el contenido se lee del teléfono al momento de enviar — R-3b).
 */
export async function encolarUnica(tipo: TipoOp, grupo: string, entidadClave: string, payload: Record<string, unknown>) {
  const ya = await db().getFirstAsync<{ id: number }>(
    "SELECT id FROM cola WHERE usuarioId = ? AND tipo = ? AND entidadClave = ? AND estado != 'enviando'",
    usuario(),
    tipo,
    entidadClave
  )
  if (ya) {
    emitirCambio()
    alEncolar?.()
    return
  }
  await encolar(tipo, grupo, entidadClave, payload)
}

/** Reintento manual de lo que requiere atención en un grupo. */
export async function reintentarGrupo(grupo: string) {
  await db().runAsync(
    "UPDATE cola SET estado = 'pendiente', error = NULL, proximoEn = NULL WHERE grupo = ? AND estado IN ('requiere_atencion', 'error_red')",
    grupo
  )
  emitirCambio()
  alEncolar?.()
}

/** Al abrir la app: lo que quedó "enviando" (app cerrada a la fuerza) se reintenta. */
export async function recuperarEnviando() {
  await db().runAsync("UPDATE cola SET estado = 'pendiente' WHERE estado = 'enviando'")
}

export interface ResumenCola {
  total: number
  atencion: number
}

export async function resumenCola(usuarioId: string): Promise<ResumenCola> {
  const r = await db().getFirstAsync<{ total: number; atencion: number }>(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN estado = 'requiere_atencion' THEN 1 ELSE 0 END) AS atencion FROM cola WHERE usuarioId = ?",
    usuarioId
  )
  return { total: r?.total ?? 0, atencion: r?.atencion ?? 0 }
}

/** Estado de sincronización de un grupo (visita o registro). */
export async function estadoGrupo(grupo: string): Promise<{ pendientes: number; atencion: string | null }> {
  const ops = await opsDeGrupo(grupo)
  const err = ops.find((o) => o.estado === 'requiere_atencion')
  return { pendientes: ops.length, atencion: err ? (err.error ?? 'No se pudo enviar.') : null }
}

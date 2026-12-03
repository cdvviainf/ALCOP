import { useSyncExternalStore } from 'react'
import { HTTPError, TimeoutError } from 'ky'
import type { QueryClient } from '@tanstack/react-query'

import { api, ErrorSubida, subirMultipart } from '../api'
import { aItem } from '../respuestas'
import { AREA, type AreaCodigo, type FotoVisita, type RegistroDetalle, type VisitaDetalle } from '../tipos'
import { actualizarOp, borrarOp, opsDelUsuario, recuperarEnviando, registrarAlEncolar, type Op } from './cola'
import { emitirCambio } from './eventos'
import { descargarPaquete } from './paquete'
import { hayRed } from './red'
import {
  actualizarOverlayVisita,
  agregarFotoServidorRegistro,
  borrarFotoLocal,
  borrarHallazgoLocal,
  confirmarRespuestas,
  editarServidorVisita,
  filaRegistroPorClave,
  filaVisitaPorClave,
  fijarServerIdVisita,
  fotoLocal,
  guardarRegistroServidorEnClave,
  hallazgoLocal,
  quitarFotoServidorRegistro,
  respuestasLocales,
  type Hallazgo,
  type OverlayVisita,
} from './repo'
import { marcarSesionVencida, usuarioActual } from './sesion'

/**
 * Motor de sincronización (Docs/app-movil-offline.md §5.4). Envía la cola en orden; un
 * grupo (visita o registro) se detiene en su primera operación con problema y los
 * demás siguen. Una sola sincronización a la vez.
 */

// Reintentos por falta de red: 5 s, 30 s, 2 min y luego cada 10 min.
const BACKOFF = [5_000, 30_000, 120_000, 600_000]

type TipoFallo = 'red' | 'sesion' | 'atencion' | 'hecho'

class FalloOp extends Error {
  constructor(
    public tipo: TipoFallo,
    message: string
  ) {
    super(message)
  }
}

async function clasificar(err: unknown): Promise<FalloOp> {
  if (err instanceof FalloOp) return err
  let status = 0
  let msg: string | null = null
  if (err instanceof HTTPError) {
    status = err.response.status
    try {
      msg = ((await err.response.clone().json()) as { error?: { message?: string } })?.error?.message ?? null
    } catch {
      // sin cuerpo JSON
    }
  } else if (err instanceof ErrorSubida) {
    status = err.status
    msg = err.message
  } else if (err instanceof TimeoutError || err instanceof TypeError) {
    return new FalloOp('red', 'Sin conexión con el servidor.')
  } else {
    return new FalloOp('red', err instanceof Error ? err.message : 'Error desconocido.')
  }
  if (status === 0 || status >= 500 || status === 408 || status === 429) return new FalloOp('red', msg ?? 'El servidor no respondió.')
  if (status === 401) return new FalloOp('sesion', 'Tu sesión expiró. Vuelve a ingresar.')
  return new FalloOp('atencion', msg ?? `El servidor rechazó el cambio (${status}).`)
}

/** 404 en un borrado = ya no existe = hecho (§4.3-4). */
function es404(err: unknown) {
  return (err instanceof HTTPError && err.response.status === 404) || (err instanceof ErrorSubida && err.status === 404)
}

// ─── Estado observable ────────────────────────────────────────────────────────
interface EstadoSync {
  sincronizando: boolean
  ultimoFin: string | null
}
let estado: EstadoSync = { sincronizando: false, ultimoFin: null }
const oyentes = new Set<() => void>()
function fijarEstado(cambio: Partial<EstadoSync>) {
  estado = { ...estado, ...cambio }
  for (const o of oyentes) o()
}
export function useEstadoSync(): EstadoSync {
  return useSyncExternalStore(
    (o) => {
      oyentes.add(o)
      return () => oyentes.delete(o)
    },
    () => estado
  )
}

let queryClient: QueryClient | null = null
export function registrarQueryClient(qc: QueryClient) {
  queryClient = qc
}

// ─── Ejecución de cada operación ──────────────────────────────────────────────
type P = Record<string, unknown>

async function serverIdVisita(op: Op): Promise<{ id: number; area: AreaCodigo; clave: string }> {
  const clave = op.grupo.slice(2)
  const row = await filaVisitaPorClave(clave)
  if (!row) throw new FalloOp('hecho', 'La visita ya no está en el teléfono.')
  if (!row.serverId) throw new FalloOp('atencion', 'La visita aún no se crea en el servidor.')
  return { id: row.serverId, area: row.area, clave }
}

async function serverIdRegistro(op: Op): Promise<{ id: number; area: AreaCodigo; clave: string }> {
  const clave = op.grupo.slice(2)
  const row = await filaRegistroPorClave(clave)
  if (!row) throw new FalloOp('hecho', 'El registro ya no está en el teléfono.')
  if (!row.serverId) throw new FalloOp('atencion', 'El registro aún no se crea en el servidor.')
  return { id: row.serverId, area: row.area, clave }
}

const archivo = (uri: string) => ({ uri, name: uri.split('/').pop() ?? 'foto.jpg', type: 'image/jpeg' }) as unknown as Blob

async function ejecutar(op: Op): Promise<void> {
  const p = op.payload as P
  switch (op.tipo) {
    case 'CREAR_VISITA': {
      const area = p.area as AreaCodigo
      const v = await api
        .post(AREA[area].visitas, {
          json: {
            obraId: p.obraId,
            fecha: p.fecha,
            horaInicio: p.horaInicio,
            clienteId: p.clienteId,
            capturadoEn: p.capturadoEn,
            origen: p.origen,
          },
        })
        .json<VisitaDetalle<Hallazgo>>()
      await fijarServerIdVisita(op.entidadClave, v)
      return
    }
    case 'CREAR_HALLAZGO': {
      const visita = await serverIdVisita(op)
      const local = await hallazgoLocal(op.entidadClave)
      if (!local) return // se borró antes de enviarse
      const fd = new FormData()
      for (const [k, v] of Object.entries(local.datos.campos)) fd.append(k, v)
      fd.append('clienteId', String(p.clienteId))
      fd.append('capturadoEn', String(p.capturadoEn))
      fd.append('origen', String(p.origen))
      for (const f of local.fotos) fd.append('imagen', archivo(f))
      const h = await subirMultipart<Hallazgo>(`${AREA[visita.area].visitas}/${visita.id}/hallazgos`, fd)
      await editarServidorVisita(visita.clave, (v) => ({
        ...v,
        hallazgos: v.hallazgos.some((x) => x.id === h.id) ? v.hallazgos : [...v.hallazgos, h],
      }))
      await borrarHallazgoLocal(op.entidadClave)
      return
    }
    case 'BORRAR_HALLAZGO': {
      const visita = await serverIdVisita(op)
      const hid = Number(p.hallazgoId)
      try {
        await api.delete(`${AREA[visita.area].visitas}/${visita.id}/hallazgos/${hid}`)
      } catch (err) {
        if (!es404(err)) throw err
      }
      await editarServidorVisita(visita.clave, (v) => ({ ...v, hallazgos: v.hallazgos.filter((x) => x.id !== hid) }))
      await actualizarOverlayVisita(visita.clave, (o) => ({ ...o, quitados: (o.quitados ?? []).filter((x) => x !== hid) }))
      return
    }
    case 'EDITAR_HALLAZGO': {
      const visita = await serverIdVisita(op)
      const hid = Number(p.hallazgoId)
      const row = await filaVisitaPorClave(visita.clave)
      const local = row ? (JSON.parse(row.local) as OverlayVisita) : {}
      const datos = local.editados?.[hid]
      if (!datos) return
      const json: Record<string, unknown> = { ...datos.campos }
      if (json.tipoRegistro === 'NOTA_TECNICA') json.tipoHallazgoId = null
      const h = await api.patch(`${AREA[visita.area].visitas}/${visita.id}/hallazgos/${hid}`, { json }).json<Hallazgo>()
      await editarServidorVisita(visita.clave, (v) => ({ ...v, hallazgos: v.hallazgos.map((x) => (x.id === hid ? h : x)) }))
      // Se quita lo editado solo si no se volvió a editar mientras se enviaba.
      await actualizarOverlayVisita(visita.clave, (o) => {
        if (JSON.stringify(o.editados?.[hid]) !== JSON.stringify(datos)) return o
        const editados = { ...(o.editados ?? {}) }
        delete editados[hid]
        return { ...o, editados }
      })
      return
    }
    case 'FINALIZAR_VISITA': {
      const visita = await serverIdVisita(op)
      const base = AREA[visita.area].visitas
      // La hora de término viaja en el mismo finalizar: si se rechaza, la visita queda
      // en "requiere atención" en vez de finalizarse con otra hora (QA-OFF-APP-002).
      const v = await api
        .post(`${base}/${visita.id}/finalizar`, {
          json: { resumenFinal: p.resumenFinal ?? null, ...(p.horaTermino ? { horaTermino: p.horaTermino } : {}) },
        })
        .json<VisitaDetalle<Hallazgo>>()
      await editarServidorVisita(visita.clave, () => v)
      return
    }
    case 'APLICAR_FORMULARIO': {
      const r = await api
        .post('tecnica/registros', {
          json: {
            obraId: p.obraId,
            formularioId: p.formularioId,
            clienteId: p.clienteId,
            capturadoEn: p.capturadoEn,
            origen: p.origen,
          },
        })
        .json<{ id: number }>()
      const det = await api.get(`tecnica/registros/${r.id}`).json<RegistroDetalle>()
      await guardarRegistroServidorEnClave(op.entidadClave, det)
      return
    }
    case 'GUARDAR_RESPUESTAS': {
      const reg = await serverIdRegistro(op)
      const row = await filaRegistroPorClave(reg.clave)
      const servidor = row?.servidor ? (JSON.parse(row.servidor) as RegistroDetalle) : null
      const preguntas = new Map((servidor?.preguntas ?? []).map((q) => [q.id, q]))
      const locales = (await respuestasLocales(reg.clave)).filter((r) => preguntas.has(r.preguntaId))
      if (!locales.length) return
      const capturadoEn = locales.map((r) => r.respondidoEn).sort()[0]
      const det = await api
        .put(`${AREA[reg.area].registros}/${reg.id}/respuestas`, {
          json: {
            respuestas: locales.map((r) => ({ preguntaId: r.preguntaId, ...aItem(preguntas.get(r.preguntaId)!, r.valor), respondidoEn: r.respondidoEn })),
            capturadoEn,
            // Sin conexión si alguna respuesta que viaja se capturó sin señal (en su última edición).
            origen: locales.some((r) => r.sinSenal) ? 'APP_OFFLINE' : 'APP',
          },
        })
        .json<RegistroDetalle>()
      await guardarRegistroServidorEnClave(reg.clave, det)
      await confirmarRespuestas(reg.clave, locales)
      return
    }
    case 'SUBIR_FOTO_PREGUNTA': {
      const reg = await serverIdRegistro(op)
      const f = await fotoLocal(op.entidadClave)
      if (!f) return
      const fd = new FormData()
      fd.append('clienteId', String(p.clienteId))
      fd.append('capturadoEn', f.capturadoEn)
      fd.append('origen', String(p.origen))
      fd.append('imagen', archivo(f.archivo))
      const preguntaId = Number(p.preguntaId)
      const foto = await subirMultipart<FotoVisita>(`${AREA[reg.area].registros}/${reg.id}/preguntas/${preguntaId}/fotos`, fd)
      await agregarFotoServidorRegistro(reg.clave, preguntaId, foto)
      await borrarFotoLocal(op.entidadClave)
      return
    }
    case 'BORRAR_FOTO_PREGUNTA': {
      const reg = await serverIdRegistro(op)
      const fotoId = Number(p.fotoId)
      try {
        await api.delete(`${AREA[reg.area].registros}/fotos/${fotoId}`)
      } catch (err) {
        if (!es404(err)) throw err
      }
      await quitarFotoServidorRegistro(reg.clave, fotoId)
      return
    }
    case 'CERRAR_REGISTRO': {
      const reg = await serverIdRegistro(op)
      const det = await api
        .post(`${AREA[reg.area].registros}/${reg.id}/cerrar`, { json: { fechaRevision: p.fechaRevision, capturadoEn: p.capturadoEn } })
        .json<RegistroDetalle>()
      await guardarRegistroServidorEnClave(reg.clave, det)
      return
    }
  }
}

// ─── Bucle ────────────────────────────────────────────────────────────────────
let corriendo = false
let otraVuelta = false
let forzarSiguiente = false
let temporizador: ReturnType<typeof setTimeout> | null = null

/**
 * Sincroniza la cola del usuario de la sesión. `forzar` (botón "Sincronizar ahora" o
 * deslizar) ignora la espera de reintento de lo que falló por red.
 */
export async function sincronizar(opciones: { forzar?: boolean } = {}): Promise<void> {
  if (opciones.forzar) forzarSiguiente = true
  if (corriendo) {
    otraVuelta = true
    return
  }
  const u = usuarioActual()
  if (!u || !hayRed()) return
  corriendo = true
  fijarEstado({ sincronizando: true })
  let enviadas = 0
  try {
    do {
      otraVuelta = false
      const forzar = forzarSiguiente
      forzarSiguiente = false
      enviadas += await unaVuelta(u.id, forzar)
    } while (otraVuelta && hayRed() && usuarioActual()?.id === u.id)
  } finally {
    corriendo = false
    fijarEstado({ sincronizando: false, ultimoFin: new Date().toISOString() })
    emitirCambio()
  }
  const restantes = await opsDelUsuario(u.id)
  programarReintento(restantes)
  if (enviadas > 0 && restantes.length === 0) {
    // Todo enviado: se refrescan las listas y el paquete (§5.4-4).
    void queryClient?.invalidateQueries({ queryKey: ['visitas'] })
    void queryClient?.invalidateQueries({ queryKey: ['registros'] })
    void queryClient?.invalidateQueries({ queryKey: ['dashboard'] })
    void descargarPaquete().catch(() => undefined)
  }
}

async function unaVuelta(usuarioId: string, forzar: boolean): Promise<number> {
  const ops = await opsDelUsuario(usuarioId)
  const bloqueados = new Set<string>()
  let enviadas = 0
  for (const op of ops) {
    if (usuarioActual()?.id !== usuarioId || !hayRed()) break
    if (bloqueados.has(op.grupo)) continue
    if (op.estado === 'requiere_atencion' || op.estado === 'enviando') {
      bloqueados.add(op.grupo)
      continue
    }
    if (op.estado === 'error_red' && !forzar && (op.proximoEn ?? 0) > Date.now()) {
      bloqueados.add(op.grupo)
      continue
    }
    await actualizarOp(op.id, { estado: 'enviando' })
    emitirCambio()
    try {
      await ejecutar(op)
      await borrarOp(op.id)
      enviadas++
      marcarSesionVencida(false)
    } catch (err) {
      const f = await clasificar(err)
      bloqueados.add(op.grupo)
      if (f.tipo === 'hecho') {
        await borrarOp(op.id)
      } else if (f.tipo === 'sesion') {
        // 401: se pausa toda la cola hasta volver a ingresar (§5.5). No se toca nada.
        await actualizarOp(op.id, { estado: 'pendiente' })
        marcarSesionVencida(true)
        break
      } else if (f.tipo === 'red') {
        const intentos = op.intentos + 1
        await actualizarOp(op.id, {
          estado: 'error_red',
          intentos,
          error: f.message,
          proximoEn: Date.now() + BACKOFF[Math.min(intentos - 1, BACKOFF.length - 1)],
        })
      } else {
        await actualizarOp(op.id, { estado: 'requiere_atencion', intentos: op.intentos + 1, error: f.message })
      }
    }
    emitirCambio()
  }
  return enviadas
}

function programarReintento(ops: Op[]) {
  if (temporizador) clearTimeout(temporizador)
  temporizador = null
  const proximos = ops.filter((o) => o.estado === 'error_red' && o.proximoEn).map((o) => o.proximoEn!)
  const hayPendientes = ops.some((o) => o.estado === 'pendiente')
  const cuando = proximos.length ? Math.min(...proximos) - Date.now() : hayPendientes ? 30_000 : null
  if (cuando === null) return
  temporizador = setTimeout(() => void sincronizar(), Math.max(1_000, cuando))
}

// Después de cada operación nueva, con red, se envía (con una pequeña espera para
// agrupar varios cambios seguidos, p. ej. respuestas que se van escribiendo).
let espera: ReturnType<typeof setTimeout> | null = null
registrarAlEncolar(() => {
  if (espera) clearTimeout(espera)
  espera = setTimeout(() => void sincronizar(), 1_500)
})

/** Al abrir la app: lo que quedó a medio enviar vuelve a la cola. */
export async function prepararCola() {
  await recuperarEnviando()
}

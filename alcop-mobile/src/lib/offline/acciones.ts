import { horaActual, hoyIso } from '../fechas'
import type { Valor } from '../respuestas'
import type { AreaCodigo, ObraMini, Paquete, RegistroDetalle } from '../tipos'
import { guardarFotoPendiente } from './archivos'
import { descargarPaquete, paqueteGuardado } from './paquete'
import { encolar, encolarGuardarRespuestas, encolarUnica, enviandoEntidad, grupoRegistro, grupoVisita, quitarOpsDeEntidad } from './cola'
import { hayRed } from './red'
import {
  actualizarOverlayRegistro,
  actualizarHallazgoLocal,
  actualizarOverlayVisita,
  borrarFotoLocal,
  borrarHallazgoLocal,
  clienteIdDe,
  crearFotoPreguntaLocal,
  crearHallazgoLocal,
  crearRegistroTecnicoLocal,
  crearVisitaLocal,
  guardarRespuestaLocal,
  registroTecnicoAbierto,
  type HallazgoLocalDatos,
  type RegistroVista,
  type VisitaVista,
} from './repo'

/**
 * Acciones de terreno sobre el repositorio local + cola (Docs/app-movil-offline.md
 * §5.2–5.3). Todo se guarda primero en el teléfono; con red se envía al tiro.
 */
const origen = () => (hayRed() ? 'APP' : 'APP_OFFLINE')

export class ErrorAccion extends Error {}

async function noEnviando(clave: string) {
  if (await enviandoEntidad(clave)) throw new ErrorAccion('Se está enviando en este momento. Intenta de nuevo en unos segundos.')
}

// ─── Visitas ──────────────────────────────────────────────────────────────────
export async function crearVisita(input: { area: AreaCodigo; obra: ObraMini; fecha: string; horaInicio: string | null }) {
  const { clave, clienteId } = await crearVisitaLocal(input)
  await encolar('CREAR_VISITA', grupoVisita(clave), clave, {
    area: input.area,
    obraId: input.obra.id,
    fecha: input.fecha,
    horaInicio: input.horaInicio,
    clienteId,
    capturadoEn: new Date().toISOString(),
    origen: origen(),
  })
  return clave
}

export async function agregarHallazgo(v: VisitaVista, datos: HallazgoLocalDatos, fotos: string[]) {
  // Las fotos se copian a la carpeta de pendientes antes de guardar.
  const archivos: string[] = []
  for (const f of fotos) archivos.push(await guardarFotoPendiente(f))
  const { clave, clienteId, capturadoEn } = await crearHallazgoLocal({ visitaClave: v.clave, area: v.area, datos, fotos: archivos })
  await encolar('CREAR_HALLAZGO', grupoVisita(v.clave), clave, { clienteId, capturadoEn, origen: origen() })
}

export async function quitarHallazgo(v: VisitaVista, hallazgo: { clave: string; local: boolean; id: number }) {
  if (hallazgo.local) {
    // Aún no enviado: se quita de la cola y nunca llega al servidor (R-3b).
    await noEnviando(hallazgo.clave)
    await quitarOpsDeEntidad(hallazgo.clave)
    await borrarHallazgoLocal(hallazgo.clave)
    return
  }
  await actualizarOverlayVisita(v.clave, (o) => ({ ...o, quitados: [...(o.quitados ?? []), hallazgo.id] }))
  await encolar('BORRAR_HALLAZGO', grupoVisita(v.clave), `${v.clave}#h${hallazgo.id}`, { hallazgoId: hallazgo.id })
}

/**
 * Edita un hallazgo (sin fotos). Si aún no se envía, cambia su alta pendiente; si ya
 * está en el servidor, queda editado en el teléfono y se envía un PATCH (R-3b).
 */
export async function editarHallazgo(v: VisitaVista, hallazgo: { clave: string; local: boolean; id: number }, datos: HallazgoLocalDatos) {
  if (hallazgo.local) {
    await noEnviando(hallazgo.clave)
    await actualizarHallazgoLocal(hallazgo.clave, datos)
    return
  }
  await actualizarOverlayVisita(v.clave, (o) => ({ ...o, editados: { ...(o.editados ?? {}), [hallazgo.id]: datos } }))
  await encolarUnica('EDITAR_HALLAZGO', grupoVisita(v.clave), `${v.clave}#e${hallazgo.id}`, { hallazgoId: hallazgo.id })
}

export async function finalizarVisita(v: VisitaVista, resumenFinal: string | null) {
  // Visita de hoy sin hora de término: se registra la hora actual.
  const hora = horaActual()
  const horaTermino =
    !v.horaTermino && v.fecha.slice(0, 10) === hoyIso() && (!v.horaInicio || v.horaInicio <= hora) ? hora : null
  await actualizarOverlayVisita(v.clave, (o) => ({
    ...o,
    // Prevención: todo hallazgo debe solucionarse (en la web) → queda No conforme (prevencion.md §11).
    estado: v.area === 'PREVENCION' ? 'NO_CONFORME' : 'FINALIZADA',
    resumenFinal,
    ...(horaTermino ? { horaTermino } : {}),
  }))
  await encolar('FINALIZAR_VISITA', grupoVisita(v.clave), v.clave, { resumenFinal, horaTermino })
}

// ─── Registros ────────────────────────────────────────────────────────────────
/**
 * Aplicar un formulario técnico: si en el teléfono ya hay uno abierto de esa obra y
 * formulario, se retoma; si no, se crea local y se encola (la API retoma el borrador
 * del servidor si existe). Devuelve lo que va en la URL y si se retomó.
 */
/** Al aplicar con red, el paquete se vuelve a pedir si tiene más de 1 minuto. */
const PAQUETE_AL_APLICAR_MS = 60_000

export async function aplicarFormularioTecnico(
  paquete: Paquete,
  obraId: number,
  formularioId: number
): Promise<{ param: string; retomado: boolean }> {
  // Con red se usa el paquete al día: si se publicó una versión nueva del formulario,
  // se aplica esa y no la que quedó guardada en el teléfono.
  const elegido = paquete.formulariosTecnicos.find((f) => f.id === formularioId)
  if (hayRed()) {
    const g = await paqueteGuardado()
    if (!g || Date.now() - new Date(g.descargadoEn).getTime() > PAQUETE_AL_APLICAR_MS || !elegido) {
      await descargarPaquete().catch(() => undefined)
    }
    paquete = (await paqueteGuardado())?.paquete ?? paquete
  }
  const form =
    paquete.formulariosTecnicos.find((f) => f.id === formularioId) ??
    (elegido ? paquete.formulariosTecnicos.find((f) => f.codigo === elegido.codigo) : undefined)
  const abierto = await registroTecnicoAbierto(obraId, formularioId, form?.codigo ?? elegido?.codigo)
  if (abierto) return { param: abierto.param, retomado: true }
  const obra = paquete.obras.find((o) => o.id === obraId)
  if (!obra || !form) throw new ErrorAccion('La obra o el formulario no están disponibles sin conexión. Actualiza los datos con conexión.')
  const base: RegistroDetalle = {
    id: 0,
    fecha: hoyIso(),
    obra: { id: obra.id, codigo: obra.codigo, nombre: obra.nombre },
    formulario: { id: form.id, codigo: form.codigo, nombre: form.nombre },
    estado: 'BORRADOR',
    cerrado: false,
    fechaRevision: null,
    preguntas: form.preguntas,
    respuestas: [],
    unidades: obra.unidades,
  }
  const { clave, clienteId, capturadoEn } = await crearRegistroTecnicoLocal(base)
  await encolar('APLICAR_FORMULARIO', grupoRegistro(clave), clave, { obraId, formularioId: form.id, clienteId, capturadoEn, origen: origen() })
  return { param: clave, retomado: false }
}

/** Guarda en el teléfono las respuestas cambiadas y deja un único envío pendiente. */
export async function guardarRespuestas(r: RegistroVista, cambios: Map<number, Valor>) {
  if (!cambios.size) return
  const sinSenal = origen() === 'APP_OFFLINE'
  for (const [pid, v] of cambios) await guardarRespuestaLocal(r.clave, pid, v, sinSenal)
  await encolarGuardarRespuestas(r.clave)
}

export async function agregarFotoPregunta(r: RegistroVista, preguntaId: number, uriOrigen: string) {
  const uri = await guardarFotoPendiente(uriOrigen)
  const { clave, clienteId } = await crearFotoPreguntaLocal(r.clave, preguntaId, uri)
  await encolar('SUBIR_FOTO_PREGUNTA', grupoRegistro(r.clave), clave, { preguntaId, clienteId, origen: origen() })
}

export async function quitarFotoPregunta(r: RegistroVista, foto: { local: true; clave: string } | { local: false; id: number }) {
  if (foto.local) {
    await noEnviando(foto.clave)
    await quitarOpsDeEntidad(foto.clave)
    await borrarFotoLocal(foto.clave)
    return
  }
  await actualizarOverlayRegistro(r.clave, (o) => ({ ...o, fotosQuitadas: [...(o.fotosQuitadas ?? []), foto.id] }))
  await encolar('BORRAR_FOTO_PREGUNTA', grupoRegistro(r.clave), `${r.clave}#f${foto.id}`, { fotoId: foto.id })
}

export async function cerrarRegistro(r: RegistroVista, fechaRevision: string) {
  await actualizarOverlayRegistro(r.clave, (o) => ({ ...o, cerrado: true, fechaRevision }))
  await encolar('CERRAR_REGISTRO', grupoRegistro(r.clave), r.clave, { fechaRevision, capturadoEn: new Date().toISOString() })
}

export { clienteIdDe }

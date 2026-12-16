import { operacionClienteRepository } from '../../../shared/operacion-cliente.repository.js'
import { encolarPush } from '../../alertas/push/push.queue.js'
import { Prisma, type CalidadImagen, type EstadoVisita, type OrigenRegistro, type PlazoUnidad } from '@prisma/client'
import { env } from '../../../config/env.js'
import { prisma } from '../../../lib/prisma.js'
import { BusinessError, ConflictError, NotFoundError } from '../../../shared/errors.js'
import { paginate } from '../../../shared/pagination.js'
import type { Paginated, PaginationQuery } from '../../../shared/pagination.js'
import { esImagenValida, optimizarImagen } from '../../../shared/imagen.js'
import { htmlToPdf } from '../../../shared/pdf.js'
import type { AlcanceObras } from '../../../shared/obra-alcance.js'
import {
  datosOffline,
  datosOfflineFoto,
  asegurarMismoAutor,
  esClienteIdDuplicado,
  textoSincronizacion,
  type CamposOffline,
  type Creado,
} from '../../../shared/offline.js'
import { configuracionService } from '../../nucleo/configuracion/configuracion.service.js'
import { obrasService } from '../../nucleo/obras/obras.service.js'
import { construirHtmlReporte } from './visitas.reporte.js'
import { visitasRepository } from './visitas.repository.js'
import type {
  ActualizarHallazgoInput,
  ActualizarVisitaInput,
  CrearHallazgoInput,
  CrearVisitaInput,
  FinalizarVisitaInput,
  SolucionarHallazgoInput,
} from './visitas.schema.js'
import type { FotoDTO, HallazgoDTO, VisitaDetalleDTO, VisitaDTO } from './visitas.types.js'

type FotoRow = {
  id: number
  mimetype: string
  calidad: CalidadImagen
  tamano: number
  ancho: number | null
  alto: number | null
  orden: number
}
type HallazgoRow = {
  id: number
  comentario: string
  orden: number
  plazoValor: number
  plazoUnidad: PlazoUnidad
  categoria: { id: number; nombre: string }
  subcategoria: { id: number; nombre: string }
  nivelRiesgo: { id: number; nombre: string }
  fotos: FotoRow[]
  solucion: {
    id: number
    observacion: string
    creadoEn: Date
    usuario: { id: string; nombre: string }
    foto: { id: number } | null
  } | null
  origen: OrigenRegistro
  capturadoEn: Date | null
  creadoEn: Date
}
type VisitaRow = {
  id: number
  fecha: Date
  horaInicio: string | null
  horaTermino: string | null
  estado: EstadoVisita
  resumenFinal: string | null
  creadoEn: Date
  capturadoEn: Date | null
  origen: OrigenRegistro
  obra: { id: number; codigo: string; nombre: string }
  usuario: { id: string; nombre: string }
  hallazgos: HallazgoRow[]
}

function fotoToDTO(f: FotoRow): FotoDTO {
  return { ...f, url: `/api/prevencion/fotos/${f.id}` }
}

const fotoSolucionUrl = (id: number) => `/api/prevencion/soluciones/fotos/${id}`

function hallazgoToDTO(h: HallazgoRow): HallazgoDTO {
  return {
    id: h.id,
    categoria: h.categoria,
    subcategoria: h.subcategoria,
    nivelRiesgo: h.nivelRiesgo,
    plazoValor: h.plazoValor,
    plazoUnidad: h.plazoUnidad,
    comentario: h.comentario,
    orden: h.orden,
    fotos: h.fotos.map(fotoToDTO),
    solucion: h.solucion
      ? {
          id: h.solucion.id,
          observacion: h.solucion.observacion,
          usuario: h.solucion.usuario,
          creadoEn: h.solucion.creadoEn.toISOString(),
          fotoUrl: h.solucion.foto ? fotoSolucionUrl(h.solucion.foto.id) : null,
        }
      : null,
    origen: h.origen,
    capturadoEn: h.capturadoEn ? h.capturadoEn.toISOString() : null,
    creadoEn: h.creadoEn.toISOString(),
  }
}

function baseVisitaDTO(row: {
  id: number
  fecha: Date
  horaInicio: string | null
  horaTermino: string | null
  estado: EstadoVisita
  creadoEn: Date
  capturadoEn: Date | null
  origen: OrigenRegistro
  obra: { id: number; codigo: string; nombre: string }
  usuario: { id: string; nombre: string }
}) {
  return {
    id: row.id,
    obra: row.obra,
    usuario: row.usuario,
    fecha: row.fecha.toISOString(),
    horaInicio: row.horaInicio,
    horaTermino: row.horaTermino,
    estado: row.estado,
    creadoEn: row.creadoEn.toISOString(),
    capturadoEn: row.capturadoEn ? row.capturadoEn.toISOString() : null,
    origen: row.origen,
  }
}

function toDTO(row: Parameters<typeof baseVisitaDTO>[0] & { _count: { hallazgos: number } }, pendientes: number): VisitaDTO {
  return { ...baseVisitaDTO(row), hallazgos: row._count.hallazgos, pendientes }
}

function detalleToDTO(row: VisitaRow): VisitaDetalleDTO {
  return { ...baseVisitaDTO(row), resumenFinal: row.resumenFinal, hallazgos: row.hallazgos.map(hallazgoToDTO) }
}

const VISITA_CERRADA = 'La visita ya fue finalizada; no se puede modificar.'

/** Bloquea la visita (FOR UPDATE) y exige acceso a su obra. */
async function lockVisita(tx: Prisma.TransactionClient, visitaId: number, actor: AlcanceObras) {
  const v = await visitasRepository.lock(tx, visitaId)
  if (!v) throw new NotFoundError('Visita', String(visitaId))
  await obrasService.asegurarAcceso(actor, v.obraId, tx)
  return v
}

/** Bloquea la visita y exige EN_CURSO (serializa finalizar vs mutaciones). */
async function lockVisitaEnCurso(
  tx: Prisma.TransactionClient,
  visitaId: number,
  actor: AlcanceObras
): Promise<{ obraId: number; horaInicio: string | null; horaTermino: string | null }> {
  const v = await lockVisita(tx, visitaId, actor)
  if (v.estado !== 'EN_CURSO') throw new ConflictError(VISITA_CERRADA)
  return { obraId: v.obraId, horaInicio: v.horaInicio, horaTermino: v.horaTermino }
}

export const visitasService = {
  async listar(
    pagination: PaginationQuery,
    opts: {
      q?: string
      obraId?: number
      usuarioId?: string
      estado?: EstadoVisita
      orden: 'fecha' | 'obra' | 'inspector'
      dir: 'asc' | 'desc'
    },
    actor: AlcanceObras
  ): Promise<Paginated<VisitaDTO>> {
    if (opts.obraId) await obrasService.asegurarAcceso(actor, opts.obraId)
    const { rows, total } = await visitasRepository.listar(pagination, opts, actor)
    const pendientes = await visitasRepository.pendientesPorVisita(rows.map((r) => r.id))
    return paginate(rows.map((r) => toDTO(r, pendientes.get(r.id) ?? 0)), total, pagination)
  },

  /** Solo inspectores con visitas en obras visibles para el actor (QA-OL-002). */
  async listarInspectores(actor: AlcanceObras): Promise<Array<{ id: string; nombre: string }>> {
    return visitasRepository.inspectores(actor)
  },

  /** Detalle. Con `actor` (lecturas desde la API) se valida el acceso a la obra (QA-OL-001). */
  async obtener(id: number, actor?: AlcanceObras): Promise<VisitaDetalleDTO> {
    const row = await visitasRepository.buscarPorId(id)
    if (!row) throw new NotFoundError('Visita', String(id))
    if (actor) await obrasService.asegurarAcceso(actor, row.obra.id)
    return detalleToDTO(row)
  },

  async generarReportePdf(id: number, actor: AlcanceObras): Promise<{ pdf: Buffer; obraCodigo: string }> {
    const data = await visitasRepository.reporteData(id)
    if (!data) throw new NotFoundError('Visita', String(id))
    await obrasService.asegurarAcceso(actor, data.obra.id)
    if (data.estado === 'EN_CURSO') {
      throw new ConflictError('El reporte solo está disponible una vez finalizada la visita.')
    }
    const sincronizacion = textoSincronizacion(data.capturadoEn, data.creadoEn)
    const pdf = await htmlToPdf(construirHtmlReporte({ ...data, sincronizacion }))
    return { pdf, obraCodigo: data.obra.codigo }
  },

  /** Crea la visita. Con `clienteId` es idempotente (Docs/app-movil-offline.md §4.3). */
  async crear(data: CrearVisitaInput, actor: AlcanceObras): Promise<Creado<VisitaDetalleDTO>> {
    const previa = await this.visitaPorClienteId(data.clienteId, actor)
    if (previa) return { data: previa, nuevo: false }
    try {
      // Lock de la obra (FOR UPDATE) para no crear la visita si la obra se elimina
      // en paralelo (QA-OKA-018).
      const creada = await prisma.$transaction(async (tx) => {
        const viva = await visitasRepository.lockObraViva(tx, data.obraId)
        if (!viva) throw new NotFoundError('Obra', String(data.obraId))
        await obrasService.asegurarAcceso(actor, data.obraId, tx)
        const row = await visitasRepository.crear(data, datosOffline(data), actor.usuarioId, tx)
        return detalleToDTO(row)
      })
      return { data: creada, nuevo: true }
    } catch (err) {
      if (esClienteIdDuplicado(err)) {
        const otra = await this.visitaPorClienteId(data.clienteId, actor)
        if (otra) return { data: otra, nuevo: false }
      }
      throw err
    }
  },

  /** Visita ya creada con ese clienteId (null si no hay). Solo la reutiliza su autor. */
  async visitaPorClienteId(clienteId: string | undefined, actor: AlcanceObras): Promise<VisitaDetalleDTO | null> {
    if (!clienteId) return null
    const v = await visitasRepository.buscarPorClienteId(clienteId)
    if (!v) return null
    asegurarMismoAutor(v.usuarioId, actor.usuarioId, 'de la visita')
    if (v.eliminadoEn) throw new NotFoundError('Visita', String(v.id))
    // Un reintento no salta la revocación de acceso a la obra (R-6).
    await obrasService.asegurarAcceso(actor, v.obraId)
    return this.obtener(v.id)
  },

  async actualizar(id: number, data: ActualizarVisitaInput, actor: AlcanceObras): Promise<VisitaDetalleDTO> {
    const actualizadoPor = actor.usuarioId
    return prisma.$transaction(async (tx) => {
      const { horaInicio, horaTermino } = await lockVisitaEnCurso(tx, id, actor)
      const inicioEf = data.horaInicio !== undefined ? data.horaInicio : horaInicio
      const terminoEf = data.horaTermino !== undefined ? data.horaTermino : horaTermino
      if (inicioEf && terminoEf && terminoEf < inicioEf) {
        throw new BusinessError('VALIDATION_ERROR', 'La hora de término no puede ser anterior al inicio.', 422)
      }
      const row = await visitasRepository.actualizar(id, data, actualizadoPor, tx)
      return detalleToDTO(row)
    })
  },

  /**
   * Finaliza la captura. Con hallazgos sin solución queda NO_CONFORME (prevencion.md §11);
   * pasa a FINALIZADA al solucionar el último. Idempotente para quien la finalizó.
   */
  async finalizar(id: number, data: FinalizarVisitaInput, actor: AlcanceObras): Promise<VisitaDetalleDTO> {
    const actualizadoPor = actor.usuarioId
    let yaFinalizada = false
    const visita = await prisma.$transaction(async (tx) => {
      const v = await lockVisita(tx, id, actor)
      if (v.estado !== 'EN_CURSO') {
        if (v.actualizadoPor !== actualizadoPor) throw new ConflictError(VISITA_CERRADA)
        yaFinalizada = true
        const row = await visitasRepository.buscarPorId(id)
        return detalleToDTO(row!)
      }
      const hallazgos = await visitasRepository.contarHallazgos(id, tx)
      if (hallazgos === 0) throw new ConflictError('No se puede finalizar una visita sin hallazgos.')
      // Cada hallazgo de prevención requiere ≥1 foto (red de seguridad; §6/§7).
      const sinFoto = await visitasRepository.contarHallazgosSinFoto(id, tx)
      if (sinFoto > 0) {
        throw new ConflictError(`No se puede finalizar: ${sinFoto} hallazgo(s) sin foto.`)
      }
      if (data.horaTermino && v.horaInicio && data.horaTermino < v.horaInicio) {
        throw new BusinessError('VALIDATION_ERROR', 'La hora de término no puede ser anterior al inicio.', 422)
      }
      const pendientes = await visitasRepository.contarPendientes(id, tx)
      const estado = pendientes > 0 ? 'NO_CONFORME' : 'FINALIZADA'
      const row = await visitasRepository.finalizar(id, estado, data.resumenFinal ?? null, actualizadoPor, tx, data.horaTermino)
      return detalleToDTO(row)
    })
    if (!yaFinalizada) encolarPush({ tipo: 'visita-finalizada', area: 'PREVENCION', visitaId: id, actorId: actualizadoPor })
    return visita
  },

  /**
   * Registra la solución de un hallazgo (observación obligatoria + foto opcional) en una
   * visita NO_CONFORME. Al solucionar el último pendiente la visita pasa a FINALIZADA.
   */
  async solucionarHallazgo(
    visitaId: number,
    hallazgoId: number,
    input: SolucionarHallazgoInput,
    archivo: { buffer: Buffer } | null,
    calidad: CalidadImagen | null,
    actor: AlcanceObras
  ): Promise<VisitaDetalleDTO> {
    let foto: Awaited<ReturnType<typeof optimizarImagen>> | null = null
    let calidadEf: CalidadImagen | null = null
    if (archivo && archivo.buffer.length > 0) {
      if (archivo.buffer.length > env.IMAGEN_MAX_MB * 1024 * 1024) {
        throw new BusinessError('ARCHIVO_DEMASIADO_GRANDE', `La foto supera el límite de ${env.IMAGEN_MAX_MB} MB. Elige una resolución menor en la cámara e intenta de nuevo.`, 413)
      }
      if (!(await esImagenValida(archivo.buffer))) throw new BusinessError('ARCHIVO_INVALIDO', 'El archivo no es una imagen válida.', 422)
      calidadEf = calidad ?? (await configuracionService.obtenerCalidadImagen())
      foto = await optimizarImagen(archivo.buffer, calidadEf)
    }
    await prisma.$transaction(async (tx) => {
      const v = await lockVisita(tx, visitaId, actor)
      if (v.estado === 'EN_CURSO') throw new ConflictError('Finaliza la visita antes de registrar soluciones.')
      if (v.estado !== 'NO_CONFORME') throw new ConflictError('La visita no tiene hallazgos pendientes de solución.')
      const h = await visitasRepository.hallazgoConSolucion(hallazgoId, tx)
      if (!h || h.visitaId !== visitaId) throw new NotFoundError('Hallazgo', String(hallazgoId))
      if (h.solucion) throw new ConflictError('El hallazgo ya está solucionado.')
      await visitasRepository.crearSolucion(
        tx,
        { hallazgoId, observacion: input.observacion, usuarioId: actor.usuarioId },
        foto && calidadEf
          ? { mimetype: foto.mimetype, calidad: calidadEf, tamano: foto.tamano, ancho: foto.ancho, alto: foto.alto, datos: foto.buffer }
          : null
      )
      if ((await visitasRepository.contarPendientes(visitaId, tx)) === 0) await visitasRepository.marcarFinalizada(visitaId, tx)
    })
    return this.obtener(visitaId)
  },

  async descargarFotoSolucion(fotoId: number, actor: AlcanceObras): Promise<{ datos: Buffer; mimetype: string }> {
    const f = await visitasRepository.buscarFotoSolucion(fotoId)
    if (!f?.data) throw new NotFoundError('Foto', String(fotoId))
    await obrasService.asegurarAcceso(actor, f.solucion.hallazgo.visita.obraId)
    return { datos: Buffer.from(f.data.datos), mimetype: f.mimetype }
  },

  async eliminar(id: number, actor: AlcanceObras): Promise<void> {
    const eliminadoPor = actor.usuarioId
    const visita = await visitasRepository.buscarBasica(id)
    if (!visita) throw new NotFoundError('Visita', String(id))
    await obrasService.asegurarAcceso(actor, visita.obraId)
    await visitasRepository.softDelete(id, eliminadoPor)
  },

  // ─── Hallazgos ──────────────────────────────────────────────────────────────
  async agregarHallazgo(
    visitaId: number,
    data: CrearHallazgoInput,
    offline: CamposOffline,
    archivos: Buffer[],
    calidad: CalidadImagen | null,
    actor: AlcanceObras
  ): Promise<Creado<HallazgoDTO>> {
    const previo = await this.hallazgoPorClienteId(offline.clienteId, visitaId, actor)
    if (previo) return { data: previo, nuevo: false }
    // Foto obligatoria en el alta (prevención: hallazgo con foto, alcop-esquema §06).
    if (archivos.length === 0) {
      throw new BusinessError('FOTO_REQUERIDA', 'Un hallazgo requiere al menos una foto.', 422)
    }
    const calidadEf = calidad ?? (await configuracionService.obtenerCalidadImagen())
    const optimizadas: Array<Awaited<ReturnType<typeof optimizarImagen>>> = []
    for (const buffer of archivos) {
      if (!buffer || buffer.length === 0) throw new BusinessError('ARCHIVO_REQUERIDO', 'Una de las imágenes está vacía.', 422)
      if (buffer.length > env.IMAGEN_MAX_MB * 1024 * 1024) {
        throw new BusinessError('ARCHIVO_DEMASIADO_GRANDE', `La foto supera el límite de ${env.IMAGEN_MAX_MB} MB. Elige una resolución menor en la cámara e intenta de nuevo.`, 413)
      }
      if (!(await esImagenValida(buffer))) {
        throw new BusinessError('ARCHIVO_INVALIDO', 'Uno de los archivos no es una imagen válida.', 422)
      }
      optimizadas.push(await optimizarImagen(buffer, calidadEf))
    }

    try {
      const creado = await this.crearHallazgoConFotos(visitaId, data, offline, optimizadas, calidadEf, actor)
      return { data: creado, nuevo: true }
    } catch (err) {
      if (esClienteIdDuplicado(err)) {
        const otro = await this.hallazgoPorClienteId(offline.clienteId, visitaId, actor)
        if (otro) return { data: otro, nuevo: false }
      }
      throw err
    }
  },

  /** Hallazgo ya creado con ese clienteId en esta visita (null si no hay). */
  async hallazgoPorClienteId(
    clienteId: string | undefined,
    visitaId: number,
    actor: AlcanceObras
  ): Promise<HallazgoDTO | null> {
    if (!clienteId) return null
    const h = await visitasRepository.buscarHallazgoPorClienteId(clienteId)
    if (!h) return null
    if (h.visitaId !== visitaId) throw new ConflictError('El identificador del hallazgo ya está en uso.')
    asegurarMismoAutor(h.creadoPor, actor.usuarioId, 'del hallazgo')
    if (h.eliminadoEn) throw new NotFoundError('Hallazgo', String(h.id))
    await obrasService.asegurarAcceso(actor, h.visita.obraId)
    const detalle = await visitasRepository.buscarHallazgoDetalle(h.id)
    return hallazgoToDTO(detalle!)
  },

  async crearHallazgoConFotos(
    visitaId: number,
    data: CrearHallazgoInput,
    offline: CamposOffline,
    optimizadas: Array<Awaited<ReturnType<typeof optimizarImagen>>>,
    calidadEf: CalidadImagen,
    actor: AlcanceObras
  ): Promise<HallazgoDTO> {
    const creadoPor = actor.usuarioId
    return prisma.$transaction(async (tx) => {
      await lockVisitaEnCurso(tx, visitaId, actor)
      // Clasificación: categoría (prevención) → subcategoría (de esa categoría) → nivel.
      const categoria = await visitasRepository.categoriaPrevencion(data.categoriaId, tx)
      if (!categoria) throw new ConflictError('La categoría no existe o no es de Prevención.')
      const sub = await visitasRepository.subcategoriaDeCategoria(data.subcategoriaId, data.categoriaId, tx)
      if (!sub) throw new ConflictError('La subcategoría no pertenece a la categoría seleccionada.')
      const nivel = await visitasRepository.nivelRiesgoActivo(data.nivelRiesgoId, tx)
      if (!nivel) throw new NotFoundError('Nivel de riesgo', String(data.nivelRiesgoId))

      const orden = await visitasRepository.contarHallazgos(visitaId, tx)
      const creado = await visitasRepository.crearHallazgo(
        visitaId,
        {
          categoriaId: data.categoriaId,
          subcategoriaId: data.subcategoriaId,
          nivelRiesgoId: data.nivelRiesgoId,
          plazoValor: data.plazoValor,
          plazoUnidad: data.plazoUnidad,
          comentario: data.comentario,
          creadoPor,
          ...datosOffline(offline),
        },
        orden,
        tx
      )
      for (let i = 0; i < optimizadas.length; i++) {
        const o = optimizadas[i]
        await visitasRepository.crearFoto(
          creado.id,
          { mimetype: o.mimetype, calidad: calidadEf, tamano: o.tamano, ancho: o.ancho, alto: o.alto, capturadoEn: offline.capturadoEn ?? null, origen: datosOffline(offline).origen, creadoPor: actor.usuarioId },
          i,
          o.buffer,
          tx
        )
      }
      const detalle = await visitasRepository.buscarHallazgoDetalle(creado.id, tx)
      return hallazgoToDTO(detalle!)
    })
  },

  async actualizarHallazgo(
    visitaId: number,
    hallazgoId: number,
    data: ActualizarHallazgoInput,
    actor: AlcanceObras
  ): Promise<HallazgoDTO> {
    const actualizadoPor = actor.usuarioId
    return prisma.$transaction(async (tx) => {
      await lockVisitaEnCurso(tx, visitaId, actor)
      const hallazgo = await visitasRepository.buscarHallazgo(hallazgoId, tx)
      if (!hallazgo || hallazgo.visitaId !== visitaId) throw new NotFoundError('Hallazgo', String(hallazgoId))

      // Valida el triple efectivo (lo enviado combinado con lo persistido).
      const categoriaEf = data.categoriaId ?? hallazgo.categoriaId
      const subcategoriaEf = data.subcategoriaId ?? hallazgo.subcategoriaId
      if (data.categoriaId !== undefined) {
        const categoria = await visitasRepository.categoriaPrevencion(categoriaEf, tx)
        if (!categoria) throw new ConflictError('La categoría no existe o no es de Prevención.')
      }
      if (data.categoriaId !== undefined || data.subcategoriaId !== undefined) {
        const sub = await visitasRepository.subcategoriaDeCategoria(subcategoriaEf, categoriaEf, tx)
        if (!sub) throw new ConflictError('La subcategoría no pertenece a la categoría seleccionada.')
      }
      if (data.nivelRiesgoId !== undefined) {
        const nivel = await visitasRepository.nivelRiesgoActivo(data.nivelRiesgoId, tx)
        if (!nivel) throw new NotFoundError('Nivel de riesgo', String(data.nivelRiesgoId))
      }

      const row = await visitasRepository.actualizarHallazgo(hallazgoId, data, actualizadoPor, tx)
      return hallazgoToDTO(row)
    })
  },

  async quitarHallazgo(visitaId: number, hallazgoId: number, actor: AlcanceObras): Promise<void> {
    const eliminadoPor = actor.usuarioId
    await prisma.$transaction(async (tx) => {
      await lockVisitaEnCurso(tx, visitaId, actor)
      const hallazgo = await visitasRepository.buscarHallazgo(hallazgoId, tx)
      if (!hallazgo || hallazgo.visitaId !== visitaId) throw new NotFoundError('Hallazgo', String(hallazgoId))
      await visitasRepository.softDeleteHallazgo(hallazgoId, eliminadoPor, tx)
    })
  },

  // ─── Fotos ────────────────────────────────────────────────────────────────
  async agregarFoto(
    hallazgoId: number,
    archivo: { buffer: Buffer } | null,
    calidad: CalidadImagen | null,
    offline: CamposOffline,
    actor: AlcanceObras
  ): Promise<Creado<FotoDTO>> {
    const previa = await this.fotoPorClienteId(offline.clienteId, hallazgoId, actor)
    if (previa) return { data: previa, nuevo: false }
    if (!archivo || archivo.buffer.length === 0) {
      throw new BusinessError('ARCHIVO_REQUERIDO', 'Debe adjuntar una imagen.', 422)
    }
    if (archivo.buffer.length > env.IMAGEN_MAX_MB * 1024 * 1024) {
      throw new BusinessError('ARCHIVO_DEMASIADO_GRANDE', `La foto supera el límite de ${env.IMAGEN_MAX_MB} MB. Elige una resolución menor en la cámara e intenta de nuevo.`, 413)
    }
    const hallazgo = await visitasRepository.buscarHallazgo(hallazgoId)
    if (!hallazgo) throw new NotFoundError('Hallazgo', String(hallazgoId))
    if (!(await esImagenValida(archivo.buffer))) {
      throw new BusinessError('ARCHIVO_INVALIDO', 'El archivo no es una imagen válida.', 422)
    }
    const calidadEf = calidad ?? (await configuracionService.obtenerCalidadImagen())
    const optimizada = await optimizarImagen(archivo.buffer, calidadEf)

    try {
      const foto = await prisma.$transaction(async (tx) => {
        await lockVisitaEnCurso(tx, hallazgo.visitaId, actor)
        const vivo = await visitasRepository.buscarHallazgo(hallazgoId, tx)
        if (!vivo) throw new NotFoundError('Hallazgo', String(hallazgoId))
        const orden = await visitasRepository.contarFotos(hallazgoId, tx)
        const row = await visitasRepository.crearFoto(
          hallazgoId,
          {
            mimetype: optimizada.mimetype,
            calidad: calidadEf,
            tamano: optimizada.tamano,
            ancho: optimizada.ancho,
            alto: optimizada.alto,
            ...datosOfflineFoto(offline),
            creadoPor: actor.usuarioId,
          },
          orden,
          optimizada.buffer,
          tx
        )
        return fotoToDTO(row)
      })
      return { data: foto, nuevo: true }
    } catch (err) {
      if (esClienteIdDuplicado(err)) {
        const otra = await this.fotoPorClienteId(offline.clienteId, hallazgoId, actor)
        if (otra) return { data: otra, nuevo: false }
      }
      throw err
    }
  },

  /** Foto ya subida con ese clienteId a este hallazgo (null si no hay). */
  async fotoPorClienteId(clienteId: string | undefined, hallazgoId: number, actor: AlcanceObras): Promise<FotoDTO | null> {
    if (!clienteId) return null
    const f = await visitasRepository.buscarFotoPorClienteId(clienteId)
    if (!f) {
      // Ya se subió y después se borró: el reintento no la vuelve a crear (QA-OFF-API-009).
      const borrada = await operacionClienteRepository.fotoEliminada(clienteId)
      if (!borrada) return null
      // Mismas validaciones que una foto viva (QA-OFF-API-003): padre, autor y acceso.
      const ctx = borrada.contexto
      if (!ctx || !(ctx.hallazgoId === hallazgoId)) throw new ConflictError('El identificador de la foto ya está en uso.')
      asegurarMismoAutor(borrada.usuarioId, actor.usuarioId, 'de la foto')
      await obrasService.asegurarAcceso(actor, ctx.obraId)
      throw new NotFoundError('Foto', clienteId)
    }
    const { hallazgoId: deHallazgo, creadoPor, hallazgo, ...meta } = f
    if (deHallazgo !== hallazgoId) throw new ConflictError('El identificador de la foto ya está en uso.')
    asegurarMismoAutor(creadoPor, actor.usuarioId, 'de la foto')
    await obrasService.asegurarAcceso(actor, hallazgo.visita.obraId)
    // Su hallazgo (o la visita, o la obra) se eliminó: lo creado ya no existe (QA-OFF-API-009).
    if (hallazgo.eliminadoEn || hallazgo.visita.eliminadoEn || hallazgo.visita.obra.eliminadoEn) throw new NotFoundError('Foto', clienteId)
    return fotoToDTO(meta)
  },

  async descargarFoto(fotoId: number, actor: AlcanceObras): Promise<{ datos: Buffer; mimetype: string }> {
    const foto = await visitasRepository.buscarFotoParaDescarga(fotoId)
    if (!foto || !foto.data) throw new NotFoundError('Foto', String(fotoId))
    await obrasService.asegurarAcceso(actor, foto.hallazgo.visita.obraId)
    return { datos: Buffer.from(foto.data.datos), mimetype: foto.mimetype }
  },

  async quitarFoto(fotoId: number, actor: AlcanceObras): Promise<void> {
    const foto = await visitasRepository.buscarFotoConVisita(fotoId)
    if (!foto || foto.hallazgo.eliminadoEn || foto.hallazgo.visita.eliminadoEn) {
      throw new NotFoundError('Foto', String(fotoId))
    }
    const visitaId = foto.hallazgo.visita.id
    await prisma.$transaction(async (tx) => {
      await lockVisitaEnCurso(tx, visitaId, actor)
      await visitasRepository.borrarFoto(fotoId, tx)
    })
  },
}

import { operacionClienteRepository } from '../../../shared/operacion-cliente.repository.js'
import { encolarPush } from '../../alertas/push/push.queue.js'
import { Prisma, type CalidadImagen, type EstadoVisita, type OrigenRegistro, type TipoRegistroHallazgo } from '@prisma/client'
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
  comentario: string | null
  orden: number
  tipoRegistro: TipoRegistroHallazgo
  loteUnidad: { id: number; descripcion: string }
  tipoHallazgo: { id: number; nombre: string } | null
  fotos: FotoRow[]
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
  return {
    id: f.id,
    mimetype: f.mimetype,
    calidad: f.calidad,
    tamano: f.tamano,
    ancho: f.ancho,
    alto: f.alto,
    orden: f.orden,
    url: `/api/tecnica/fotos/${f.id}`,
  }
}

function hallazgoToDTO(h: HallazgoRow): HallazgoDTO {
  return {
    id: h.id,
    loteUnidad: h.loteUnidad,
    tipoRegistro: h.tipoRegistro,
    tipoHallazgo: h.tipoHallazgo,
    comentario: h.comentario,
    orden: h.orden,
    fotos: h.fotos.map(fotoToDTO),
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

function toDTO(row: Parameters<typeof baseVisitaDTO>[0] & { _count: { hallazgos: number } }): VisitaDTO {
  return { ...baseVisitaDTO(row), hallazgos: row._count.hallazgos }
}

function detalleToDTO(row: VisitaRow): VisitaDetalleDTO {
  return {
    ...baseVisitaDTO(row),
    resumenFinal: row.resumenFinal,
    hallazgos: row.hallazgos.map(hallazgoToDTO),
  }
}

/**
 * Bloquea la fila de la visita (SELECT … FOR UPDATE) y exige acceso a su obra.
 * Serializa finalizar y las mutaciones de hallazgo/foto sobre una misma visita,
 * evitando el TOCTOU que permitía finalizar con un hallazgo vacío (QA-OLA-A-011).
 */
async function lockVisita(tx: Prisma.TransactionClient, visitaId: number, actor: AlcanceObras) {
  const v = await visitasRepository.lock(tx, visitaId)
  if (!v) throw new NotFoundError('Visita', String(visitaId))
  await obrasService.asegurarAcceso(actor, v.obraId, tx)
  return v
}

/** Igual que lockVisita, exigiendo además que la visita siga EN_CURSO. */
async function lockVisitaEnCurso(
  tx: Prisma.TransactionClient,
  visitaId: number,
  actor: AlcanceObras
): Promise<{ obraId: number; horaInicio: string | null; horaTermino: string | null }> {
  const v = await lockVisita(tx, visitaId, actor)
  if (v.estado !== 'EN_CURSO') throw new ConflictError('La visita está finalizada; no se puede modificar.')
  return { obraId: v.obraId, horaInicio: v.horaInicio, horaTermino: v.horaTermino }
}

export const visitasService = {
  async listar(
    pagination: PaginationQuery,
    opts: {
      q?: string
      obraId?: number
      usuarioId?: string
      estado?: 'EN_CURSO' | 'FINALIZADA'
      orden: 'fecha' | 'obra' | 'inspector'
      dir: 'asc' | 'desc'
    },
    actor: AlcanceObras
  ): Promise<Paginated<VisitaDTO>> {
    if (opts.obraId) await obrasService.asegurarAcceso(actor, opts.obraId)
    const { rows, total } = await visitasRepository.listar(pagination, opts, actor)
    return paginate(rows.map(toDTO), total, pagination)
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

  /** Genera el PDF del reporte de la visita (HTML→PDF, Docs/tecnica.md §5.5).
   *  Solo para visitas FINALIZADA: el reporte oficial se emite tras cerrar (QA-OLA-B-004). */
  async generarReportePdf(id: number, actor: AlcanceObras): Promise<{ pdf: Buffer; obraCodigo: string }> {
    const data = await visitasRepository.reporteData(id)
    if (!data) throw new NotFoundError('Visita', String(id))
    await obrasService.asegurarAcceso(actor, data.obra.id)
    if (data.estado !== 'FINALIZADA') {
      throw new ConflictError('El reporte solo está disponible una vez finalizada la visita.')
    }
    const sincronizacion = textoSincronizacion(data.capturadoEn, data.creadoEn)
    const pdf = await htmlToPdf(construirHtmlReporte({ ...data, sincronizacion }))
    return { pdf, obraCodigo: data.obra.codigo }
  },

  /**
   * Crea la visita. Con `clienteId` es idempotente (Docs/app-movil-offline.md §4.3):
   * un reintento devuelve la ya creada (`nuevo=false`) en vez de duplicarla.
   */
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
      // Dos reintentos simultáneos con el mismo clienteId: gana el primero.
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
      // Coherencia de horas ante PATCH parcial: combina lo recibido con lo persistido (QA-OLA-A-005).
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
   * Finaliza la visita. Idempotente para quien la finalizó: repetir el request (p. ej.
   * un reintento de la app sin conexión) devuelve la visita sin error ni nuevo aviso.
   */
  async finalizar(id: number, data: FinalizarVisitaInput, actor: AlcanceObras): Promise<VisitaDetalleDTO> {
    const actualizadoPor = actor.usuarioId
    let yaFinalizada = false
    const visita = await prisma.$transaction(async (tx) => {
      const v = await lockVisita(tx, id, actor)
      if (v.estado === 'FINALIZADA') {
        if (v.actualizadoPor !== actualizadoPor) throw new ConflictError('La visita está finalizada; no se puede modificar.')
        yaFinalizada = true
        const row = await visitasRepository.buscarPorId(id)
        return detalleToDTO(row!)
      }
      const hallazgos = await visitasRepository.contarHallazgos(id, tx)
      if (hallazgos === 0) {
        throw new ConflictError('No se puede finalizar una visita sin registros.')
      }
      // Reglas por tipo de registro (Docs/tecnica.md §7): comentario obligatorio en
      // ambos; foto obligatoria solo en HALLAZGO. Las fotos se suben en paso aparte,
      // así que la obligatoriedad de foto se valida aquí, al cerrar.
      const sinComentario = await visitasRepository.contarSinComentario(id, tx)
      if (sinComentario > 0) {
        throw new ConflictError(`No se puede finalizar: ${sinComentario} registro(s) sin comentario.`)
      }
      const sinFoto = await visitasRepository.contarHallazgosSinFoto(id, tx)
      if (sinFoto > 0) {
        throw new ConflictError(`No se puede finalizar: ${sinFoto} hallazgo(s) sin foto (los hallazgos requieren al menos una foto).`)
      }
      if (data.horaTermino && v.horaInicio && data.horaTermino < v.horaInicio) {
        throw new BusinessError('VALIDATION_ERROR', 'La hora de término no puede ser anterior al inicio.', 422)
      }
      const row = await visitasRepository.finalizar(id, data.resumenFinal ?? null, actualizadoPor, tx, data.horaTermino)
      return detalleToDTO(row)
    })
    if (!yaFinalizada) encolarPush({ tipo: 'visita-finalizada', area: 'TECNICA', visitaId: id, actorId: actualizadoPor })
    return visita
  },

  async eliminar(id: number, actor: AlcanceObras): Promise<void> {
    const eliminadoPor = actor.usuarioId
    const visita = await visitasRepository.buscarBasica(id)
    if (!visita) throw new NotFoundError('Visita', String(id))
    await obrasService.asegurarAcceso(actor, visita.obraId)
    // Soft delete con timestamp, en cualquier estado (decisión de Christian 13-10-2026:
    // la lista ofrece eliminar; supersede QA-OLA-A-004). Reversible: eliminadoEn/eliminadoPor.
    await visitasRepository.softDelete(id, eliminadoPor)
  },

  // ─── Hallazgos ─────────────────────────────────────────────────────────────
  /** Alta del hallazgo con sus fotos. Con `clienteId` es idempotente (§4.3 offline). */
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
    // Las fotos son parte del alta del hallazgo (Docs/tecnica.md, item 2). Un
    // HALLAZGO exige ≥1 foto desde el ingreso; una NOTA_TECNICA la hace opcional.
    if (data.tipoRegistro === 'HALLAZGO' && archivos.length === 0) {
      throw new BusinessError('FOTO_REQUERIDA', 'Un hallazgo requiere al menos una foto.', 422)
    }
    // Validación + optimización FUERA del lock (CPU-heavy; no sostener la transacción).
    const calidadEf = calidad ?? (await configuracionService.obtenerCalidadImagen())
    const optimizadas: Array<Awaited<ReturnType<typeof optimizarImagen>>> = []
    for (const buffer of archivos) {
      if (!buffer || buffer.length === 0) {
        throw new BusinessError('ARCHIVO_REQUERIDO', 'Una de las imágenes está vacía.', 422)
      }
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
    if (h.visitaId !== visitaId) throw new ConflictError('El identificador del registro ya está en uso.')
    asegurarMismoAutor(h.creadoPor, actor.usuarioId, 'del registro')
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
    return prisma.$transaction(async (tx) => {
      const { obraId } = await lockVisitaEnCurso(tx, visitaId, actor)
      const unidad = await visitasRepository.loteUnidadDeObra(data.loteUnidadId, obraId, tx)
      if (!unidad) throw new ConflictError('La unidad de lote no pertenece a la obra de la visita.')
      // El tipo de hallazgo (catálogo) solo aplica a HALLAZGO; en NOTA_TECNICA se ignora.
      let tipoHallazgoId: number | null = null
      if (data.tipoRegistro === 'HALLAZGO') {
        if (!data.tipoHallazgoId) throw new BusinessError('VALIDATION_ERROR', 'El tipo de hallazgo es obligatorio.', 422)
        const tipo = await visitasRepository.tipoHallazgoActivo(data.tipoHallazgoId, tx)
        if (!tipo) throw new NotFoundError('Tipo de hallazgo', String(data.tipoHallazgoId))
        tipoHallazgoId = data.tipoHallazgoId
      }
      const orden = await visitasRepository.contarHallazgos(visitaId, tx)
      const creado = await visitasRepository.crearHallazgo(
        visitaId,
        {
          loteUnidadId: data.loteUnidadId,
          tipoRegistro: data.tipoRegistro,
          tipoHallazgoId,
          comentario: data.comentario,
          ...datosOffline(offline),
          creadoPor: actor.usuarioId,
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
    return prisma.$transaction(async (tx) => {
      const { obraId } = await lockVisitaEnCurso(tx, visitaId, actor)
      const hallazgo = await visitasRepository.buscarHallazgo(hallazgoId, tx)
      if (!hallazgo || hallazgo.visitaId !== visitaId) throw new NotFoundError('Hallazgo', String(hallazgoId))
      if (data.loteUnidadId !== undefined) {
        const unidad = await visitasRepository.loteUnidadDeObra(data.loteUnidadId, obraId, tx)
        if (!unidad) throw new ConflictError('La unidad de lote no pertenece a la obra de la visita.')
      }
      // Resuelve el tipo de registro efectivo (el enviado o el actual) y, con él, el
      // tipo de hallazgo: obligatorio+activo para HALLAZGO; forzado a null en NOTA_TECNICA.
      const tipoRegistroEf = data.tipoRegistro ?? hallazgo.tipoRegistro
      let tipoHallazgoIdEf: number | null
      if (tipoRegistroEf === 'NOTA_TECNICA') {
        tipoHallazgoIdEf = null
      } else {
        tipoHallazgoIdEf = data.tipoHallazgoId !== undefined ? data.tipoHallazgoId : hallazgo.tipoHallazgoId
        if (!tipoHallazgoIdEf) {
          throw new BusinessError('VALIDATION_ERROR', 'El tipo de hallazgo es obligatorio para un hallazgo.', 422)
        }
        const tipo = await visitasRepository.tipoHallazgoActivo(tipoHallazgoIdEf, tx)
        if (!tipo) throw new NotFoundError('Tipo de hallazgo', String(tipoHallazgoIdEf))
      }
      const row = await visitasRepository.actualizarHallazgo(
        hallazgoId,
        {
          loteUnidadId: data.loteUnidadId,
          tipoRegistro: tipoRegistroEf,
          tipoHallazgoId: tipoHallazgoIdEf,
          comentario: data.comentario,
        },
        tx
      )
      return hallazgoToDTO(row)
    })
  },

  async quitarHallazgo(visitaId: number, hallazgoId: number, actor: AlcanceObras): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await lockVisitaEnCurso(tx, visitaId, actor)
      const hallazgo = await visitasRepository.buscarHallazgo(hallazgoId, tx)
      if (!hallazgo || hallazgo.visitaId !== visitaId) throw new NotFoundError('Hallazgo', String(hallazgoId))
      await visitasRepository.softDeleteHallazgo(hallazgoId, tx)
    })
  },

  // ─── Fotos ─────────────────────────────────────────────────────────────────
  /** Foto adicional de un hallazgo. Con `clienteId` es idempotente (§4.3 offline). */
  async agregarFoto(
    hallazgoId: number,
    archivo: { buffer: Buffer } | null,
    calidad: CalidadImagen | null,
    offline: CamposOffline,
    actor: AlcanceObras
  ): Promise<Creado<FotoDTO>> {
    const previa = await this.fotoPorClienteId(offline.clienteId, hallazgoId, actor)
    if (previa) return { data: previa, nuevo: false }
    // Validación + optimización FUERA del lock (CPU-heavy; no sostener la transacción).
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
        // Re-verifica que el hallazgo siga vivo dentro del lock.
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
    if (f.hallazgoId !== hallazgoId) throw new ConflictError('El identificador de la foto ya está en uso.')
    asegurarMismoAutor(f.creadoPor, actor.usuarioId, 'de la foto')
    await obrasService.asegurarAcceso(actor, f.hallazgo.visita.obraId)
    // Su hallazgo (o la visita, o la obra) se eliminó: lo creado ya no existe (QA-OFF-API-009).
    const { hallazgo } = f
    if (hallazgo.eliminadoEn || hallazgo.visita.eliminadoEn || hallazgo.visita.obra.eliminadoEn) throw new NotFoundError('Foto', clienteId)
    return fotoToDTO(f)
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

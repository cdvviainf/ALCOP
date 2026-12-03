import { operacionClienteRepository } from '../../../shared/operacion-cliente.repository.js'
import { encolarPush } from '../../alertas/push/push.queue.js'
import type { CalidadImagen } from '@prisma/client'
import { env } from '../../../config/env.js'
import { prisma } from '../../../lib/prisma.js'
import { BusinessError, ConflictError, NotFoundError } from '../../../shared/errors.js'
import { paginate } from '../../../shared/pagination.js'
import type { Paginated, PaginationQuery } from '../../../shared/pagination.js'
import { esImagenValida, optimizarImagen } from '../../../shared/imagen.js'
import { htmlToPdf } from '../../../shared/pdf.js'
import { mapValores, tieneValor, validarUnidadesDeObra } from '../../../shared/respuestas-formulario.js'
import type { AlcanceObras } from '../../../shared/obra-alcance.js'
import { asegurarMismoAutor, datosOfflineFoto, esClienteIdDuplicado, sincronizacionRegistro, textoSincronizacion, type CamposOffline, type Creado } from '../../../shared/offline.js'
import { configuracionService } from '../../nucleo/configuracion/configuracion.service.js'
import { obrasService } from '../../nucleo/obras/obras.service.js'
import { construirHtmlReporte } from './registros.reporte.js'
import { registrosRepository } from './registros.repository.js'
import type { CerrarRegistroInput, GuardarRespuestasInput } from './registros.schema.js'
import type {
  EstadoRegistro,
  RegistroDetalleDTO,
  RegistroListaDTO,
  RespuestaPreguntaDTO,
  UnidadOpcionDTO,
} from './registros.types.js'

// "Hoy" en la zona de la obra (igual que programación/procedimientos).
const TZ_OBRA = 'America/Santiago'
const hoyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_OBRA, year: 'numeric', month: '2-digit', day: '2-digit' })
function hoyStr(): string {
  return hoyFmt.format(new Date())
}
function diaDe(fecha: Date): string {
  return fecha.toISOString().slice(0, 10)
}
function diaAUtc(dia: string): Date {
  return new Date(`${dia}T00:00:00.000Z`)
}

function estadoDe(fechaStr: string, cerrado: boolean, hoy: string): EstadoRegistro {
  if (cerrado) return 'COMPLETADO'
  if (fechaStr > hoy) return 'POR_APLICAR'
  if (fechaStr === hoy) return 'VIGENTE'
  return 'ATRASADO'
}

type FotoRegistroDTO = { id: number; mimetype: string; orden: number; url: string }
const fotoUrl = (id: number) => `/api/prevencion/registros/fotos/${id}`

type RegistroRow = NonNullable<Awaited<ReturnType<typeof registrosRepository.buscarRegistro>>>

function detalleToDTO(reg: RegistroRow, hoy: string, unidades: UnidadOpcionDTO[]): RegistroDetalleDTO {
  const cerrado = reg.respuesta?.estado === 'CERRADO'
  const fecha = diaDe(reg.programacion.fecha)
  const respuestas: RespuestaPreguntaDTO[] = (reg.respuesta?.respuestas ?? []).map((r) => ({
    preguntaId: r.preguntaId,
    valorTexto: r.valorTexto,
    valorNumero: r.valorNumero !== null ? Number(r.valorNumero) : null,
    valorCheckbox: r.valorCheckbox,
    valorSeleccionMultiple: r.valorSeleccionMultiple,
    valorLoteUnidadId: r.valorLoteUnidadId,
    valorLoteUnidad: r.valorLoteUnidad,
    fotos: r.fotos.map((f) => ({ id: f.id, mimetype: f.mimetype, orden: f.orden, url: `/api/prevencion/registros/fotos/${f.id}` })),
    respondidoEn: r.respondidoEn ? r.respondidoEn.toISOString() : null,
  }))
  return {
    id: reg.id,
    fecha,
    obra: reg.programacion.obra,
    formulario: { id: reg.formulario.id, codigo: reg.formulario.codigo, nombre: reg.formulario.nombre },
    estado: estadoDe(fecha, cerrado, hoy),
    cerrado,
    fechaRevision: reg.respuesta?.fechaRevision ? diaDe(reg.respuesta.fechaRevision) : null,
    preguntas: reg.formulario.preguntas.map((p) => ({
      id: p.id,
      orden: p.orden,
      texto: p.texto,
      tipoRespuesta: p.tipoRespuesta,
      obligatoria: p.obligatoria,
      permiteFoto: p.permiteFoto,
      fotoObligatoria: p.fotoObligatoria,
      opciones: p.opciones,
    })),
    respuestas,
    unidades,
    sincronizacion: reg.respuesta ? sincronizacionRegistro(reg.respuesta) : null,
  }
}

export const registrosService = {
  async listar(
    pagination: PaginationQuery,
    obraId: number,
    estado: EstadoRegistro | undefined,
    actor: AlcanceObras
  ): Promise<Paginated<RegistroListaDTO>> {
    if (!(await registrosRepository.obraViva(obraId))) throw new NotFoundError('Obra', String(obraId))
    await obrasService.asegurarAcceso(actor, obraId)
    const hoy = hoyStr()
    const { rows, total } = await registrosRepository.listar(pagination, obraId, estado, diaAUtc(hoy))
    const data: RegistroListaDTO[] = rows.map((r) => {
      const cerrado = r.respuesta?.estado === 'CERRADO'
      const fecha = diaDe(r.programacion.fecha)
      return {
        id: r.id,
        fecha,
        obra: r.programacion.obra,
        formulario: { id: r.formulario.id, codigo: r.formulario.codigo, nombre: r.formulario.nombre },
        estado: estadoDe(fecha, cerrado, hoy),
        enProgreso: !cerrado && !!r.respuesta && (r.respuesta._count.respuestas > 0),
        fechaRevision: r.respuesta?.fechaRevision ? diaDe(r.respuesta.fechaRevision) : null,
      }
    })
    return paginate(data, total, pagination)
  },

  /** Detalle. Con `actor` (lecturas desde la API) se valida el acceso a la obra (QA-OL-001). */
  async obtener(fpId: number, actor?: AlcanceObras): Promise<RegistroDetalleDTO> {
    const reg = await registrosRepository.buscarRegistro(fpId)
    if (!reg) throw new NotFoundError('Registro', String(fpId))
    if (actor) await obrasService.asegurarAcceso(actor, reg.programacion.obra.id)
    // Opciones de las preguntas "Unidad (Lote)": solo las unidades de ESTA obra.
    const usaUnidad = reg.formulario.preguntas.some((p) => p.tipoRespuesta === 'LOTE_UNIDAD')
    const unidades = usaUnidad ? await registrosRepository.unidadesDeObra(reg.programacion.obra.id) : []
    return detalleToDTO(reg, hoyStr(), unidades)
  },

  /** Guardado parcial de respuestas (no exige completar). */
  async guardar(fpId: number, input: GuardarRespuestasInput, actor: AlcanceObras): Promise<RegistroDetalleDTO> {
    const usuarioId = actor.usuarioId
    await prisma.$transaction(async (tx) => {
      const vivo = await registrosRepository.lockRegistro(tx, fpId)
      if (!vivo) throw new NotFoundError('Registro', String(fpId))
      const reg = await registrosRepository.buscarRegistro(fpId, tx)
      if (!reg) throw new NotFoundError('Registro', String(fpId))
      await obrasService.asegurarAcceso(actor, reg.programacion.obra.id, tx)
      if (reg.respuesta?.estado === 'CERRADO') throw new ConflictError('El registro está cerrado; no se puede editar.')
      if (!reg.formulario.activo) throw new ConflictError('El formulario está desactivado; no admite respuestas.')

      const preguntas = new Map(reg.formulario.preguntas.map((p) => [p.id, p]))
      // Valida y mapea antes de escribir (si algo falla, no se guarda nada).
      const aGuardar = input.respuestas.map((item) => {
        const p = preguntas.get(item.preguntaId)
        if (!p) throw new ConflictError(`La pregunta ${item.preguntaId} no pertenece a este formulario.`)
        return {
          preguntaId: item.preguntaId,
          valores: mapValores(p.tipoRespuesta, item, p.opciones),
          respondidoEn: item.respondidoEn ?? null,
        }
      })
      const unidadesPedidas = aGuardar.map((r) => r.valores.valorLoteUnidadId).filter((id): id is number => id !== null)
      validarUnidadesDeObra(
        unidadesPedidas,
        await registrosRepository.unidadesVivasDeObra(reg.programacion.obra.id, unidadesPedidas, tx)
      )

      const rf = await registrosRepository.ensureRespuesta(
        {
          formularioProgramadoId: fpId,
          formularioId: reg.formulario.id,
          obraId: reg.programacion.obra.id,
          usuarioId,
          capturadoEn: input.capturadoEn ?? null,
          origen: input.origen,
        },
        tx
      )
      if (rf.estado === 'CERRADO') throw new ConflictError('El registro está cerrado; no se puede editar.')
      for (const r of aGuardar) {
        await registrosRepository.upsertRespuestaPregunta(rf.id, r.preguntaId, r.valores, tx, r.respondidoEn)
      }
      await registrosRepository.tocarRespuesta(rf.id, usuarioId, tx)
    })
    return this.obtener(fpId)
  },

  /** Cierra el registro: exige obligatorias (valores + fotos) y fecha de revisión. */
  /** Idempotente para quien lo cerró: un reintento de la app devuelve el registro sin error. */
  async cerrar(fpId: number, input: CerrarRegistroInput, actor: AlcanceObras): Promise<RegistroDetalleDTO> {
    const usuarioId = actor.usuarioId
    const hoy = hoyStr()
    if (input.fechaRevision > hoy) throw new ConflictError('La fecha de revisión no puede ser futura.')

    let yaCerrado = false
    await prisma.$transaction(async (tx) => {
      const vivo = await registrosRepository.lockRegistro(tx, fpId)
      if (!vivo) throw new NotFoundError('Registro', String(fpId))
      const reg = await registrosRepository.buscarRegistro(fpId, tx)
      if (!reg) throw new NotFoundError('Registro', String(fpId))
      await obrasService.asegurarAcceso(actor, reg.programacion.obra.id, tx)
      if (reg.respuesta?.estado === 'CERRADO') {
        // Lo cerró otra persona (p. ej. dos prevencionistas sin conexión): conflicto (R-5).
        if (reg.respuesta.usuarioId !== usuarioId) throw new ConflictError('El registro ya está cerrado.')
        yaCerrado = true
        return
      }
      if (!reg.formulario.activo) throw new ConflictError('El formulario está desactivado; no se puede cerrar.')
      if (diaDe(reg.programacion.fecha) > hoy) {
        throw new ConflictError('No se puede cerrar un registro antes de su fecha de aplicación.')
      }

      // Valida obligatorias: valor presente y, si la foto es obligatoria, ≥1 foto.
      const porPregunta = new Map((reg.respuesta?.respuestas ?? []).map((r) => [r.preguntaId, r]))
      for (const p of reg.formulario.preguntas) {
        const r = porPregunta.get(p.id)
        if (p.obligatoria && !tieneValor(p.tipoRespuesta, r)) {
          throw new ConflictError(`Falta responder una pregunta obligatoria: "${p.texto}".`)
        }
        if (p.permiteFoto && p.fotoObligatoria && (r?.fotos.length ?? 0) === 0) {
          throw new ConflictError(`Falta la foto obligatoria de: "${p.texto}".`)
        }
      }

      const rf = await registrosRepository.ensureRespuesta(
        { formularioProgramadoId: fpId, formularioId: reg.formulario.id, obraId: reg.programacion.obra.id, usuarioId },
        tx
      )
      if (rf.estado === 'CERRADO') throw new ConflictError('El registro ya está cerrado.')
      await registrosRepository.cerrar(rf.id, diaAUtc(input.fechaRevision), usuarioId, tx, input.capturadoEn ?? null)
    })
    if (!yaCerrado) {
      encolarPush({ tipo: 'registro-cerrado', area: 'PREVENCION', formularioProgramadoId: fpId, actorId: usuarioId })
    }
    return this.obtener(fpId)
  },

  // ─── Fotos ──────────────────────────────────────────────────────────────────
  async agregarFoto(
    fpId: number,
    preguntaId: number,
    archivo: { buffer: Buffer } | null,
    calidad: CalidadImagen | null,
    offline: CamposOffline,
    actor: AlcanceObras
  ): Promise<Creado<FotoRegistroDTO>> {
    const previa = await this.fotoPorClienteId(offline.clienteId, fpId, preguntaId, actor)
    if (previa) return { data: previa, nuevo: false }
    if (!archivo || archivo.buffer.length === 0) throw new BusinessError('ARCHIVO_REQUERIDO', 'Debe adjuntar una imagen.', 422)
    if (archivo.buffer.length > env.IMAGEN_MAX_MB * 1024 * 1024) {
      throw new BusinessError('ARCHIVO_DEMASIADO_GRANDE', `La foto supera el límite de ${env.IMAGEN_MAX_MB} MB. Elige una resolución menor en la cámara e intenta de nuevo.`, 413)
    }
    const reg = await registrosRepository.buscarRegistro(fpId)
    if (!reg) throw new NotFoundError('Registro', String(fpId))
    await obrasService.asegurarAcceso(actor, reg.programacion.obra.id)
    if (reg.respuesta?.estado === 'CERRADO') throw new ConflictError('El registro está cerrado; no se puede editar.')
    if (!reg.formulario.activo) throw new ConflictError('El formulario está desactivado; no admite respuestas.')
    const pregunta = reg.formulario.preguntas.find((p) => p.id === preguntaId)
    if (!pregunta) throw new NotFoundError('Pregunta', String(preguntaId))
    if (!pregunta.permiteFoto) throw new ConflictError('Esta pregunta no admite foto.')
    if (!(await esImagenValida(archivo.buffer))) {
      throw new BusinessError('ARCHIVO_INVALIDO', 'El archivo no es una imagen válida.', 422)
    }
    const calidadEf = calidad ?? (await configuracionService.obtenerCalidadImagen())
    const optimizada = await optimizarImagen(archivo.buffer, calidadEf)
    try {
      const foto = await this.guardarFoto(fpId, preguntaId, optimizada, calidadEf, offline, actor)
      return { data: foto, nuevo: true }
    } catch (err) {
      if (esClienteIdDuplicado(err)) {
        const otra = await this.fotoPorClienteId(offline.clienteId, fpId, preguntaId, actor)
        if (otra) return { data: otra, nuevo: false }
      }
      throw err
    }
  },

  /** Foto ya subida con ese clienteId a esta pregunta del registro (null si no hay). */
  async fotoPorClienteId(
    clienteId: string | undefined,
    fpId: number,
    preguntaId: number,
    actor: AlcanceObras
  ): Promise<FotoRegistroDTO | null> {
    if (!clienteId) return null
    const f = await registrosRepository.buscarFotoPorClienteId(clienteId)
    if (!f) {
      // Ya se subió y después se borró: el reintento no la vuelve a crear (QA-OFF-API-009).
      const borrada = await operacionClienteRepository.fotoEliminada(clienteId)
      if (!borrada) return null
      // Mismas validaciones que una foto viva (QA-OFF-API-003): padre, autor y acceso.
      const ctx = borrada.contexto
      if (!ctx || !(ctx.formularioProgramadoId === fpId && ctx.preguntaId === preguntaId)) throw new ConflictError('El identificador de la foto ya está en uso.')
      asegurarMismoAutor(borrada.usuarioId, actor.usuarioId, 'de la foto')
      await obrasService.asegurarAcceso(actor, ctx.obraId)
      throw new NotFoundError('Foto', clienteId)
    }
    const rp = f.respuestaPregunta
    if (rp.respuestaFormulario.formularioProgramadoId !== fpId || rp.preguntaId !== preguntaId) {
      throw new ConflictError('El identificador de la foto ya está en uso.')
    }
    asegurarMismoAutor(f.creadoPor, actor.usuarioId, 'de la foto')
    await obrasService.asegurarAcceso(actor, rp.respuestaFormulario.obraId)
    // El agendamiento o la obra se eliminaron: lo creado ya no existe (QA-OFF-API-009).
    if (rp.respuestaFormulario.formularioProgramado?.eliminadoEn || rp.respuestaFormulario.obra.eliminadoEn) {
      throw new NotFoundError('Foto', clienteId)
    }
    return { id: f.id, mimetype: f.mimetype, orden: f.orden, url: fotoUrl(f.id) }
  },

  async guardarFoto(
    fpId: number,
    preguntaId: number,
    optimizada: Awaited<ReturnType<typeof optimizarImagen>>,
    calidadEf: CalidadImagen,
    offline: CamposOffline,
    actor: AlcanceObras
  ): Promise<FotoRegistroDTO> {
    const usuarioId = actor.usuarioId
    return prisma.$transaction(async (tx) => {
      const vivo = await registrosRepository.lockRegistro(tx, fpId)
      if (!vivo) throw new NotFoundError('Registro', String(fpId))
      // Revalida DENTRO del lock (QA-RP-008): buscarRegistro filtra obra/día vivos;
      // además re-chequea formulario activo, no cerrado y pregunta con foto, por si
      // algo cambió mientras se validaba/optimizaba la imagen fuera de la tx.
      const regTx = await registrosRepository.buscarRegistro(fpId, tx)
      if (!regTx) throw new NotFoundError('Registro', String(fpId))
      if (!regTx.formulario.activo) throw new ConflictError('El formulario está desactivado; no admite respuestas.')
      if (regTx.respuesta?.estado === 'CERRADO') throw new ConflictError('El registro está cerrado; no se puede editar.')
      const pTx = regTx.formulario.preguntas.find((p) => p.id === preguntaId)
      if (!pTx) throw new NotFoundError('Pregunta', String(preguntaId))
      if (!pTx.permiteFoto) throw new ConflictError('Esta pregunta no admite foto.')

      const rf = await registrosRepository.ensureRespuesta(
        { formularioProgramadoId: fpId, formularioId: regTx.formulario.id, obraId: regTx.programacion.obra.id, usuarioId },
        tx
      )
      if (rf.estado === 'CERRADO') throw new ConflictError('El registro está cerrado; no se puede editar.')
      const rp = await registrosRepository.ensureRespuestaPregunta(rf.id, preguntaId, tx)
      const orden = await registrosRepository.contarFotos(rp.id, tx)
      return registrosRepository.crearFoto(
        rp.id,
        {
          mimetype: optimizada.mimetype,
          calidad: calidadEf,
          tamano: optimizada.tamano,
          ancho: optimizada.ancho,
          alto: optimizada.alto,
          ...datosOfflineFoto(offline),
          creadoPor: usuarioId,
        },
        orden,
        optimizada.buffer,
        tx
      ).then((f) => ({ ...f, url: fotoUrl(f.id) }))
    })
  },

  async descargarFoto(fotoId: number, actor: AlcanceObras): Promise<{ datos: Buffer; mimetype: string }> {
    const foto = await registrosRepository.buscarFotoParaDescarga(fotoId)
    if (!foto || !foto.data) throw new NotFoundError('Foto', String(fotoId))
    await obrasService.asegurarAcceso(actor, foto.respuestaPregunta.respuestaFormulario.obraId)
    return { datos: Buffer.from(foto.data.datos), mimetype: foto.mimetype }
  },

  async quitarFoto(fotoId: number, actor: AlcanceObras): Promise<void> {
    const previa = await registrosRepository.buscarFotoConRegistro(fotoId)
    const fpId = previa?.respuestaPregunta.respuestaFormulario.formularioProgramadoId
    if (!previa || !fpId || previa.respuestaPregunta.respuestaFormulario.formularioProgramado?.eliminadoEn) {
      throw new NotFoundError('Foto', String(fotoId))
    }
    await obrasService.asegurarAcceso(actor, previa.respuestaPregunta.respuestaFormulario.obraId)
    await prisma.$transaction(async (tx) => {
      await registrosRepository.lockRegistro(tx, fpId)
      // Revalida el estado DENTRO del lock: un cierre concurrente no debe permitir
      // borrar la foto obligatoria de un registro ya cerrado (QA-RP-003).
      const vivo = await registrosRepository.buscarFotoConRegistro(fotoId, tx)
      const rf = vivo?.respuestaPregunta.respuestaFormulario
      if (!vivo || !rf || rf.formularioProgramado?.eliminadoEn) throw new NotFoundError('Foto', String(fotoId))
      if (rf.estado === 'CERRADO') throw new ConflictError('El registro está cerrado; no se puede editar.')
      await registrosRepository.borrarFoto(fotoId, tx)
    })
  },

  async generarReportePdf(fpId: number, actor: AlcanceObras): Promise<{ pdf: Buffer; obraCodigo: string }> {
    const data = await registrosRepository.reporteData(fpId)
    if (!data) throw new NotFoundError('Registro', String(fpId))
    await obrasService.asegurarAcceso(actor, data.programacion.obra.id)
    if (data.respuesta?.estado !== 'CERRADO') {
      throw new ConflictError('El reporte solo está disponible para registros cerrados.')
    }
    // El reporte muestra el cierre: hora en el teléfono vs. llegada al servidor.
    const sincronizacion = data.respuesta.actualizadoEn
      ? textoSincronizacion(data.respuesta.cerradoCapturadoEn, data.respuesta.actualizadoEn)
      : null
    const pdf = await htmlToPdf(
      construirHtmlReporte({
        ...data,
        obra: data.programacion.obra,
        fecha: data.programacion.fecha,
        fechaLabel: 'Fecha programada',
        sincronizacion,
      })
    )
    return { pdf, obraCodigo: data.programacion.obra.codigo }
  },
}

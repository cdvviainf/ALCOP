import { operacionClienteRepository } from '../../../shared/operacion-cliente.repository.js'
import { encolarPush } from '../../alertas/push/push.queue.js'
import { Prisma, type CalidadImagen } from '@prisma/client'
import { env } from '../../../config/env.js'
import { prisma } from '../../../lib/prisma.js'
import { BusinessError, ConflictError, NotFoundError } from '../../../shared/errors.js'
import { esImagenValida, optimizarImagen } from '../../../shared/imagen.js'
import { paginate } from '../../../shared/pagination.js'
import type { Paginated, PaginationQuery } from '../../../shared/pagination.js'
import { htmlToPdf } from '../../../shared/pdf.js'
import { mapValores, tieneValor, validarUnidadesDeObra, type GuardarRespuestasInput } from '../../../shared/respuestas-formulario.js'
import type { AlcanceObras } from '../../../shared/obra-alcance.js'
import { asegurarMismoAutor, datosOffline, datosOfflineFoto, esClienteIdDuplicado, sincronizacionRegistro, textoSincronizacion, type CamposOffline, type Creado } from '../../../shared/offline.js'
import { configuracionService } from '../../nucleo/configuracion/configuracion.service.js'
import { obrasService } from '../../nucleo/obras/obras.service.js'
import { construirHtmlReporte } from '../../prevencion/registros/registros.reporte.js'
import type { AplicarFormularioInput, CerrarRegistroInput, CorregirRespuestaInput, EstadoRegistroTecnico } from './registros.schema.js'
import { registrosTecnicaRepository as repo } from './registros.repository.js'
import type { RegistroTecnicoDetalleDTO, RegistroTecnicoListaDTO } from './registros.types.js'

const TZ_OBRA = 'America/Santiago'
const diaObraFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_OBRA, year: 'numeric', month: '2-digit', day: '2-digit' })

/** Día de un instante en la zona de la obra (la fecha de aplicación es un timestamp). */
const diaObra = (fecha: Date): string => diaObraFmt.format(fecha)
/** Las fechas de revisión se guardan como día en UTC. */
const diaGuardado = (fecha: Date | null): string | null => (fecha ? fecha.toISOString().slice(0, 10) : null)
const fotoUrl = (id: number) => `/api/tecnica/registros/fotos/${id}`
/** Estado del registro: cerrado con alguna respuesta No cumple = OBJETADO (Docs/objetados-y-lotes.md). */
const estadoDe = (estado: 'BORRADOR' | 'CERRADO', objetado: boolean): EstadoRegistroTecnico =>
  estado === 'CERRADO' ? (objetado ? 'OBJETADO' : 'COMPLETADO') : 'EN_PROGRESO'
const fotoCorreccionUrl = (id: number) => `/api/tecnica/registros/correcciones/fotos/${id}`

type FotoRegistroDTO = { id: number; mimetype: string; orden: number; url: string }

const EDITAR_CERRADO = 'El registro está cerrado; no se puede editar.'
const OP_APLICAR = 'APLICAR_FORMULARIO_TECNICO'
const FORM_INACTIVO = 'El formulario está desactivado; no admite respuestas.'

export const registrosTecnicaService = {
  formulariosOpciones() {
    return repo.formulariosAplicables()
  },

  /**
   * Aplica un formulario en una obra. Si ya hay un borrador abierto de ese formulario
   * en esa obra lo retoma: hay uno solo abierto a la vez (índice único parcial).
   */
  async aplicar(input: AplicarFormularioInput, actor: AlcanceObras): Promise<{ id: number; reanudado: boolean }> {
    // Reintento de la app sin conexión (mismo clienteId): devuelve el ya creado.
    const previo = await this.registroPorClienteId(input.clienteId, actor)
    if (previo) return previo
    if (!(await repo.obraViva(input.obraId))) throw new NotFoundError('Obra', String(input.obraId))
    await obrasService.asegurarAcceso(actor, input.obraId)
    if (!(await repo.formularioAplicable(input.formularioId))) {
      throw new ConflictError('El formulario no se puede aplicar: debe ser de Técnica, estar activo y tener preguntas.')
    }
    const abierto = await repo.borradorAbierto(input.obraId, input.formularioId)
    if (abierto) return this.retomado(abierto.id, input.clienteId, actor)
    try {
      const creado = await repo.crear({
        obraId: input.obraId,
        formularioId: input.formularioId,
        usuarioId: actor.usuarioId,
        ...datosOffline(input),
      })
      if (!creado) throw new ConflictError('El formulario cambió (versión nueva o desactivado). Vuelve a elegirlo.')
      return { id: creado.id, reanudado: false }
    } catch (err) {
      if (esClienteIdDuplicado(err)) {
        const otro = await this.registroPorClienteId(input.clienteId, actor)
        if (otro) return otro
      }
      // Otro usuario lo abrió al mismo tiempo: se retoma ese borrador.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const otro = await repo.borradorAbierto(input.obraId, input.formularioId)
        if (otro) return this.retomado(otro.id, input.clienteId, actor)
      }
      throw err
    }
  },

  /**
   * Respuesta de "aplicar" cuando se retoma un borrador existente. Con clienteId se
   * recuerda el resultado: un reintento devuelve este mismo registro aunque otra
   * persona lo cierre entre medio (QA-OFF-API-006).
   */
  async retomado(
    id: number,
    clienteId: string | undefined,
    actor: AlcanceObras
  ): Promise<{ id: number; reanudado: boolean }> {
    if (clienteId) {
      const op = await repo.registrarOperacion({ clienteId, tipo: OP_APLICAR, usuarioId: actor.usuarioId, entidadId: id })
      // Carrera entre dos reintentos: vale lo que quedó registrado primero.
      if (op.usuarioId !== actor.usuarioId) throw new ConflictError('El identificador del registro ya está en uso.')
      return { id: op.entidadId, reanudado: true }
    }
    return { id, reanudado: true }
  },

  /** Registro ya aplicado con ese clienteId (null si no hay). Solo lo reutiliza su autor. */
  async registroPorClienteId(
    clienteId: string | undefined,
    actor: AlcanceObras
  ): Promise<{ id: number; reanudado: boolean } | null> {
    if (!clienteId) return null
    const r = await repo.buscarPorClienteId(clienteId)
    if (!r) {
      // ¿Ese clienteId retomó antes un borrador compartido?
      const op = await repo.buscarOperacion(clienteId)
      if (!op) return null
      if (op.tipo !== OP_APLICAR) throw new ConflictError('El identificador del registro ya está en uso.')
      asegurarMismoAutor(op.usuarioId, actor.usuarioId, 'del registro')
      const reg = await repo.obraDeRegistro(op.entidadId)
      if (!reg) throw new NotFoundError('Registro', String(op.entidadId))
      await obrasService.asegurarAcceso(actor, reg.obraId)
      return { id: op.entidadId, reanudado: true }
    }
    asegurarMismoAutor(r.creadoPor, actor.usuarioId, 'del registro')
    await obrasService.asegurarAcceso(actor, r.obraId)
    return { id: r.id, reanudado: true }
  },

  async listar(
    pagination: PaginationQuery,
    obraId: number,
    estado: EstadoRegistroTecnico | undefined,
    actor: AlcanceObras
  ): Promise<Paginated<RegistroTecnicoListaDTO>> {
    if (!(await repo.obraViva(obraId))) throw new NotFoundError('Obra', String(obraId))
    await obrasService.asegurarAcceso(actor, obraId)
    const { rows, total } = await repo.listar(pagination, obraId, estado)
    const data = rows.map((r) => ({
      id: r.id,
      fecha: diaObra(r.fechaHora),
      obra: r.obra,
      formulario: r.formulario,
      estado: estadoDe(r.estado, r.respuestas.length > 0),
      responsable: r.usuario.nombre,
      fechaRevision: diaGuardado(r.fechaRevision),
    }))
    return paginate(data, total, pagination)
  },

  /** Detalle. Con `actor` (lecturas desde la API) se valida el acceso a la obra (QA-OL-001). */
  async obtener(id: number, actor?: AlcanceObras): Promise<RegistroTecnicoDetalleDTO> {
    const reg = await repo.buscar(id)
    if (!reg) throw new NotFoundError('Registro', String(id))
    if (actor) await obrasService.asegurarAcceso(actor, reg.obra.id)
    // Opciones de las preguntas "Unidad (Lote)": solo las unidades de ESTA obra.
    const usaUnidad = reg.formulario.preguntas.some((p) => p.tipoRespuesta === 'LOTE_UNIDAD')
    const unidades = usaUnidad ? await repo.unidadesDeObra(reg.obra.id) : []
    return {
      id: reg.id,
      fecha: diaObra(reg.fechaHora),
      obra: reg.obra,
      formulario: { id: reg.formulario.id, codigo: reg.formulario.codigo, nombre: reg.formulario.nombre },
      estado: estadoDe(reg.estado, reg.respuestas.some((r) => r.valorCheckbox === 'NO_CUMPLE')),
      cerrado: reg.estado === 'CERRADO',
      fechaRevision: diaGuardado(reg.fechaRevision),
      preguntas: reg.formulario.preguntas,
      respuestas: reg.respuestas.map((r) => ({
        preguntaId: r.preguntaId,
        valorTexto: r.valorTexto,
        valorNumero: r.valorNumero !== null ? Number(r.valorNumero) : null,
        valorCheckbox: r.valorCheckbox,
        valorSeleccionMultiple: r.valorSeleccionMultiple,
        valorLoteUnidadId: r.valorLoteUnidadId,
        valorLoteUnidad: r.valorLoteUnidad,
        fotos: r.fotos.map((f) => ({ id: f.id, mimetype: f.mimetype, orden: f.orden, url: fotoUrl(f.id) })),
        respondidoEn: r.respondidoEn ? r.respondidoEn.toISOString() : null,
        correcciones: r.correcciones.map((c) => ({
          id: c.id,
          valorAnterior: c.valorAnterior,
          valorNuevo: c.valorNuevo,
          observacion: c.observacion,
          fecha: c.creadoEn.toISOString(),
          usuario: c.usuario.nombre,
          fotoUrl: c.foto ? fotoCorreccionUrl(c.foto.id) : null,
        })),
      })),
      unidades,
      sincronizacion: sincronizacionRegistro(reg),
    }
  },

  /** Guardado parcial (no exige completar). */
  async guardar(id: number, input: GuardarRespuestasInput, actor: AlcanceObras): Promise<RegistroTecnicoDetalleDTO> {
    const usuarioId = actor.usuarioId
    await prisma.$transaction(async (tx) => {
      if (!(await repo.lock(tx, id))) throw new NotFoundError('Registro', String(id))
      const reg = await repo.buscar(id, tx)
      if (!reg) throw new NotFoundError('Registro', String(id))
      await obrasService.asegurarAcceso(actor, reg.obra.id, tx)
      if (reg.estado === 'CERRADO') throw new ConflictError(EDITAR_CERRADO)
      if (!reg.formulario.activo) throw new ConflictError(FORM_INACTIVO)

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
      const unidadesPedidas = aGuardar.map((r) => r.valores.valorLoteUnidadId).filter((uid): uid is number => uid !== null)
      validarUnidadesDeObra(unidadesPedidas, await repo.unidadesVivasDeObra(reg.obra.id, unidadesPedidas, tx))
      for (const r of aGuardar) await repo.upsertRespuestaPregunta(id, r.preguntaId, r.valores, tx, r.respondidoEn)
      await repo.tocarRespuesta(id, usuarioId, tx)
    })
    return this.obtener(id)
  },

  /** Cierra el registro: exige obligatorias (valores + fotos) y fecha de revisión. */
  /** Idempotente para quien lo cerró: un reintento de la app devuelve el registro sin error. */
  async cerrar(id: number, input: CerrarRegistroInput, actor: AlcanceObras): Promise<RegistroTecnicoDetalleDTO> {
    const usuarioId = actor.usuarioId
    if (input.fechaRevision > diaObra(new Date())) throw new ConflictError('La fecha de revisión no puede ser futura.')

    let yaCerrado = false
    await prisma.$transaction(async (tx) => {
      if (!(await repo.lock(tx, id))) throw new NotFoundError('Registro', String(id))
      const reg = await repo.buscar(id, tx)
      if (!reg) throw new NotFoundError('Registro', String(id))
      await obrasService.asegurarAcceso(actor, reg.obra.id, tx)
      if (reg.estado === 'CERRADO') {
        if (reg.usuarioId !== usuarioId) throw new ConflictError('El registro ya está cerrado.')
        yaCerrado = true
        return
      }
      if (!reg.formulario.activo) throw new ConflictError('El formulario está desactivado; no se puede cerrar.')

      const porPregunta = new Map(reg.respuestas.map((r) => [r.preguntaId, r]))
      for (const p of reg.formulario.preguntas) {
        const r = porPregunta.get(p.id)
        if (p.obligatoria && !tieneValor(p.tipoRespuesta, r)) {
          throw new ConflictError(`Falta responder una pregunta obligatoria: "${p.texto}".`)
        }
        if (p.permiteFoto && p.fotoObligatoria && (r?.fotos.length ?? 0) === 0) {
          throw new ConflictError(`Falta la foto obligatoria de: "${p.texto}".`)
        }
      }
      await repo.cerrar(id, new Date(`${input.fechaRevision}T00:00:00.000Z`), usuarioId, tx, input.capturadoEn ?? null)
    })
    if (!yaCerrado) encolarPush({ tipo: 'registro-cerrado', area: 'TECNICA', respuestaId: id, actorId: usuarioId })
    return this.obtener(id)
  },

  async agregarFoto(
    id: number,
    preguntaId: number,
    archivo: { buffer: Buffer } | null,
    calidad: CalidadImagen | null,
    offline: CamposOffline,
    actor: AlcanceObras
  ): Promise<Creado<FotoRegistroDTO>> {
    const previa = await this.fotoPorClienteId(offline.clienteId, id, preguntaId, actor)
    if (previa) return { data: previa, nuevo: false }
    if (!archivo || archivo.buffer.length === 0) throw new BusinessError('ARCHIVO_REQUERIDO', 'Debe adjuntar una imagen.', 422)
    if (archivo.buffer.length > env.IMAGEN_MAX_MB * 1024 * 1024) {
      throw new BusinessError('ARCHIVO_DEMASIADO_GRANDE', `La foto supera el límite de ${env.IMAGEN_MAX_MB} MB. Elige una resolución menor en la cámara e intenta de nuevo.`, 413)
    }
    if (!(await esImagenValida(archivo.buffer))) {
      throw new BusinessError('ARCHIVO_INVALIDO', 'El archivo no es una imagen válida.', 422)
    }
    const calidadEf = calidad ?? (await configuracionService.obtenerCalidadImagen())
    const optimizada = await optimizarImagen(archivo.buffer, calidadEf)
    try {
      const foto = await this.guardarFoto(id, preguntaId, optimizada, calidadEf, offline, actor)
      return { data: foto, nuevo: true }
    } catch (err) {
      if (esClienteIdDuplicado(err)) {
        const otra = await this.fotoPorClienteId(offline.clienteId, id, preguntaId, actor)
        if (otra) return { data: otra, nuevo: false }
      }
      throw err
    }
  },

  /** Foto ya subida con ese clienteId a esta pregunta del registro (null si no hay). */
  async fotoPorClienteId(
    clienteId: string | undefined,
    id: number,
    preguntaId: number,
    actor: AlcanceObras
  ): Promise<FotoRegistroDTO | null> {
    if (!clienteId) return null
    const f = await repo.buscarFotoPorClienteId(clienteId)
    if (!f) {
      // Ya se subió y después se borró: el reintento no la vuelve a crear (QA-OFF-API-009).
      const borrada = await operacionClienteRepository.fotoEliminada(clienteId)
      if (!borrada) return null
      // Mismas validaciones que una foto viva (QA-OFF-API-003): padre, autor y acceso.
      const ctx = borrada.contexto
      if (!ctx || !(ctx.respuestaFormularioId === id && ctx.preguntaId === preguntaId)) throw new ConflictError('El identificador de la foto ya está en uso.')
      asegurarMismoAutor(borrada.usuarioId, actor.usuarioId, 'de la foto')
      await obrasService.asegurarAcceso(actor, ctx.obraId)
      throw new NotFoundError('Foto', clienteId)
    }
    if (f.respuestaPregunta.respuestaFormularioId !== id || f.respuestaPregunta.preguntaId !== preguntaId) {
      throw new ConflictError('El identificador de la foto ya está en uso.')
    }
    asegurarMismoAutor(f.creadoPor, actor.usuarioId, 'de la foto')
    await obrasService.asegurarAcceso(actor, f.respuestaPregunta.respuestaFormulario.obraId)
    // La obra se eliminó: el registro ya no existe (QA-OFF-API-009).
    if (f.respuestaPregunta.respuestaFormulario.obra.eliminadoEn) throw new NotFoundError('Foto', clienteId)
    return { id: f.id, mimetype: f.mimetype, orden: f.orden, url: fotoUrl(f.id) }
  },

  async guardarFoto(
    id: number,
    preguntaId: number,
    optimizada: Awaited<ReturnType<typeof optimizarImagen>>,
    calidadEf: CalidadImagen,
    offline: CamposOffline,
    actor: AlcanceObras
  ): Promise<FotoRegistroDTO> {
    return prisma.$transaction(async (tx) => {
      if (!(await repo.lock(tx, id))) throw new NotFoundError('Registro', String(id))
      const reg = await repo.buscar(id, tx)
      if (!reg) throw new NotFoundError('Registro', String(id))
      await obrasService.asegurarAcceso(actor, reg.obra.id, tx)
      if (reg.estado === 'CERRADO') throw new ConflictError(EDITAR_CERRADO)
      if (!reg.formulario.activo) throw new ConflictError(FORM_INACTIVO)
      const pregunta = reg.formulario.preguntas.find((p) => p.id === preguntaId)
      if (!pregunta) throw new NotFoundError('Pregunta', String(preguntaId))
      if (!pregunta.permiteFoto) throw new ConflictError('Esta pregunta no admite foto.')

      const rp = await repo.ensureRespuestaPregunta(id, preguntaId, tx)
      const orden = await repo.contarFotos(rp.id, tx)
      const foto = await repo.crearFoto(
        rp.id,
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
      await repo.tocarRespuesta(id, actor.usuarioId, tx)
      return { ...foto, url: fotoUrl(foto.id) }
    })
  },

  async descargarFoto(fotoId: number, actor: AlcanceObras): Promise<{ datos: Buffer; mimetype: string }> {
    const foto = await repo.buscarFotoParaDescarga(fotoId)
    if (!foto || !foto.data) throw new NotFoundError('Foto', String(fotoId))
    await obrasService.asegurarAcceso(actor, foto.respuestaPregunta.respuestaFormulario.obraId)
    return { datos: Buffer.from(foto.data.datos), mimetype: foto.mimetype }
  },

  async quitarFoto(fotoId: number, actor: AlcanceObras): Promise<void> {
    const previa = await repo.buscarFotoConRegistro(fotoId)
    if (!previa) throw new NotFoundError('Foto', String(fotoId))
    await obrasService.asegurarAcceso(actor, previa.respuestaPregunta.respuestaFormulario.obraId)
    const registroId = previa.respuestaPregunta.respuestaFormulario.id
    await prisma.$transaction(async (tx) => {
      await repo.lock(tx, registroId)
      // Revalida dentro del lock: un cierre concurrente no debe perder una foto obligatoria.
      const vivo = await repo.buscarFotoConRegistro(fotoId, tx)
      if (!vivo) throw new NotFoundError('Foto', String(fotoId))
      if (vivo.respuestaPregunta.respuestaFormulario.estado === 'CERRADO') throw new ConflictError(EDITAR_CERRADO)
      await repo.borrarFoto(fotoId, tx)
    })
  },

  /**
   * Corrige una respuesta No cumple → Cumple de un registro técnico cerrado (objetado),
   * con observación obligatoria y foto opcional (Docs/objetados-y-lotes.md §5.1).
   */
  async corregir(
    id: number,
    preguntaId: number,
    input: CorregirRespuestaInput,
    archivo: { buffer: Buffer } | null,
    calidad: CalidadImagen | null,
    actor: AlcanceObras
  ): Promise<RegistroTecnicoDetalleDTO> {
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
      if (!(await repo.lock(tx, id))) throw new NotFoundError('Registro', String(id))
      const reg = await repo.buscar(id, tx)
      if (!reg) throw new NotFoundError('Registro', String(id))
      await obrasService.asegurarAcceso(actor, reg.obra.id, tx)
      if (reg.estado !== 'CERRADO') throw new ConflictError('Solo se corrigen respuestas de registros cerrados.')
      const pregunta = reg.formulario.preguntas.find((p) => p.id === preguntaId)
      if (!pregunta) throw new NotFoundError('Pregunta', String(preguntaId))
      if (pregunta.tipoRespuesta !== 'CHECKBOX') throw new ConflictError('Solo se corrigen preguntas Cumple / No cumple.')
      const rp = await repo.respuestaDePregunta(tx, id, preguntaId)
      if (!rp || rp.valorCheckbox !== 'NO_CUMPLE') throw new ConflictError('La respuesta no está en No cumple.')
      await repo.crearCorreccion(
        tx,
        { respuestaPreguntaId: rp.id, valorAnterior: 'NO_CUMPLE', valorNuevo: 'CUMPLE', observacion: input.observacion, usuarioId: actor.usuarioId },
        foto && calidadEf
          ? { mimetype: foto.mimetype, calidad: calidadEf, tamano: foto.tamano, ancho: foto.ancho, alto: foto.alto, datos: foto.buffer }
          : null
      )
    })
    return this.obtener(id)
  },

  async descargarFotoCorreccion(fotoId: number, actor: AlcanceObras): Promise<{ datos: Buffer; mimetype: string }> {
    const f = await repo.buscarFotoCorreccion(fotoId)
    if (!f?.data) throw new NotFoundError('Foto', String(fotoId))
    await obrasService.asegurarAcceso(actor, f.correccion.respuestaPregunta.respuestaFormulario.obraId)
    return { datos: Buffer.from(f.data.datos), mimetype: f.mimetype }
  },

  async generarReportePdf(id: number, actor: AlcanceObras): Promise<{ pdf: Buffer; obraCodigo: string }> {
    const data = await repo.reporteData(id)
    if (!data) throw new NotFoundError('Registro', String(id))
    await obrasService.asegurarAcceso(actor, data.obra.id)
    if (data.estado !== 'CERRADO') throw new ConflictError('El reporte solo está disponible para registros cerrados.')
    const pdf = await htmlToPdf(
      construirHtmlReporte({
        obra: data.obra,
        // El reporte formatea días en UTC: se normaliza el día local de aplicación.
        fecha: new Date(`${diaObra(data.fechaHora)}T00:00:00.000Z`),
        fechaLabel: 'Fecha de aplicación',
        sincronizacion: data.actualizadoEn ? textoSincronizacion(data.cerradoCapturadoEn, data.actualizadoEn) : null,
        formulario: data.formulario,
        respuesta: { estado: data.estado, fechaRevision: data.fechaRevision, usuario: data.usuario, respuestas: data.respuestas },
        estadoTexto: data.respuestas.some((r) => r.valorCheckbox === 'NO_CUMPLE') ? 'OBJETADO' : 'COMPLETADO',
      })
    )
    return { pdf, obraCodigo: data.obra.codigo }
  },
}

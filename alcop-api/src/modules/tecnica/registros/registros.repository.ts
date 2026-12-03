import { Prisma, type CalidadImagen, type OrigenRegistro } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import type { PaginationQuery } from '../../../shared/pagination.js'
import { toPrismaRange } from '../../../shared/pagination.js'
import { registrosRepository as respuestasRepository } from '../../prevencion/registros/registros.repository.js'
import type { EstadoRegistroTecnico } from './registros.schema.js'

type DbClient = Prisma.TransactionClient | typeof prisma

const obraSelect = { select: { id: true, codigo: true, nombre: true } } as const

// Un registro técnico es una respuesta directa (sin calendario) a un formulario del
// área Técnica, de una obra viva. Todo acceso pasa por este filtro: así las rutas de
// Técnica nunca alcanzan un registro agendado de Prevención.
const esRegistroTecnico = {
  formularioProgramadoId: null,
  formulario: { area: { codigo: 'TECNICA' } },
  obra: { eliminadoEn: null },
} satisfies Prisma.RespuestaFormularioWhereInput

/** Respuestas No cumple (≥ 1 en un registro cerrado = Objetado). */
const noCumpleArgs = { where: { valorCheckbox: 'NO_CUMPLE' }, select: { id: true }, take: 1 } as const

/** Filtro por estado del listado (Docs/objetados-y-lotes.md §3). */
function whereEstado(estado: EstadoRegistroTecnico): Prisma.RespuestaFormularioWhereInput {
  if (estado === 'EN_PROGRESO') return { estado: 'BORRADOR' }
  const noCumple = { some: { valorCheckbox: 'NO_CUMPLE' } }
  return estado === 'OBJETADO' ? { estado: 'CERRADO', respuestas: noCumple } : { estado: 'CERRADO', NOT: { respuestas: noCumple } }
}

const respuestaSelect = {
  preguntaId: true,
  respondidoEn: true,
  valorTexto: true,
  valorNumero: true,
  valorCheckbox: true,
  valorSeleccionMultiple: true,
  valorLoteUnidadId: true,
  valorLoteUnidad: { select: { id: true, descripcion: true } },
} as const

const preguntaArgs = {
  orderBy: { orden: 'asc' as const },
  select: {
    id: true,
    orden: true,
    texto: true,
    tipoRespuesta: true,
    obligatoria: true,
    permiteFoto: true,
    fotoObligatoria: true,
    opciones: true,
  },
} as const

export const registrosTecnicaRepository = {
  // Escritura de respuestas y fotos: misma tabla y reglas que Registro Prevención.
  upsertRespuestaPregunta: respuestasRepository.upsertRespuestaPregunta,
  ensureRespuestaPregunta: respuestasRepository.ensureRespuestaPregunta,
  tocarRespuesta: respuestasRepository.tocarRespuesta,
  cerrar: respuestasRepository.cerrar,
  contarFotos: respuestasRepository.contarFotos,
  crearFoto: respuestasRepository.crearFoto,
  borrarFoto: respuestasRepository.borrarFoto,
  buscarFotoPorClienteId: respuestasRepository.buscarFotoPorClienteId,
  obraViva: respuestasRepository.obraViva,
  unidadesDeObra: respuestasRepository.unidadesDeObra,
  unidadesVivasDeObra: respuestasRepository.unidadesVivasDeObra,

  /** Formularios técnicos que se pueden aplicar: activos y con preguntas. */
  async formulariosAplicables() {
    return prisma.formulario.findMany({
      where: { eliminadoEn: null, activo: true, vigente: true, area: { codigo: 'TECNICA' }, preguntas: { some: {} } },
      orderBy: { codigo: 'asc' },
      select: { id: true, codigo: true, nombre: true },
    })
  },

  async formularioAplicable(formularioId: number, db: DbClient = prisma) {
    return db.formulario.findFirst({
      where: { id: formularioId, eliminadoEn: null, activo: true, vigente: true, area: { codigo: 'TECNICA' }, preguntas: { some: {} } },
      select: { id: true },
    })
  },

  /**
   * Borrador abierto de la obra para ese formulario, de **cualquier versión** de su
   * familia (formularios-dinamicos.md §15.2: lo pendiente se completa en su versión).
   */
  async borradorAbierto(obraId: number, formularioId: number) {
    const f = await prisma.formulario.findUnique({ where: { id: formularioId }, select: { familiaId: true } })
    const familiaId = f?.familiaId ?? formularioId
    return prisma.respuestaFormulario.findFirst({
      where: {
        ...esRegistroTecnico,
        obraId,
        estado: 'BORRADOR',
        formulario: { area: { codigo: 'TECNICA' }, OR: [{ id: familiaId }, { familiaId }] },
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    })
  },

  async crear(data: {
    obraId: number
    formularioId: number
    usuarioId: string
    clienteId: string | null
    capturadoEn: Date | null
    origen: OrigenRegistro
  }) {
    // En tx con el formulario en modo compartido (QA-VF-001): mientras se crea el
    // registro nadie cambia la estructura del formulario ni crea una versión nueva;
    // dentro del lock se revalida que siga aplicable (vigente, activo, con preguntas).
    // Devuelve null si dejó de serlo.
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Formulario" WHERE id = ${data.formularioId} FOR SHARE`
      if (!(await this.formularioAplicable(data.formularioId, tx))) return null
      return tx.respuestaFormulario.create({
        data: {
          obraId: data.obraId,
          formularioId: data.formularioId,
          usuarioId: data.usuarioId,
          clienteId: data.clienteId,
          capturadoEn: data.capturadoEn,
          origen: data.origen,
          // La fecha de aplicación es la de captura cuando se aplicó sin conexión.
          ...(data.capturadoEn ? { fechaHora: data.capturadoEn } : {}),
          creadoPor: data.usuarioId,
        },
        select: { id: true },
      })
    })
  },

  // ─── Envíos ya procesados (QA-OFF-API-006) ─────────────────────────────────
  async buscarOperacion(clienteId: string) {
    return prisma.operacionCliente.findUnique({ where: { clienteId } })
  },

  /** Recuerda a qué registro resolvió un "aplicar" (idempotente ante carreras). */
  async registrarOperacion(data: { clienteId: string; tipo: string; usuarioId: string; entidadId: number }) {
    return prisma.operacionCliente.upsert({ where: { clienteId: data.clienteId }, update: {}, create: data })
  },

  async obraDeRegistro(id: number) {
    return prisma.respuestaFormulario.findUnique({ where: { id }, select: { obraId: true } })
  },

  /** Registro técnico por clienteId (reintentos idempotentes de "aplicar"). */
  async buscarPorClienteId(clienteId: string) {
    return prisma.respuestaFormulario.findFirst({
      where: { ...esRegistroTecnico, clienteId },
      select: { id: true, obraId: true, usuarioId: true, creadoPor: true },
    })
  },

  async listar(pagination: PaginationQuery, obraId: number, estado: EstadoRegistroTecnico | undefined) {
    const where: Prisma.RespuestaFormularioWhereInput = { ...esRegistroTecnico, obraId, ...(estado ? whereEstado(estado) : {}) }
    const { skip, take } = toPrismaRange(pagination)
    const [rows, total] = await prisma.$transaction([
      prisma.respuestaFormulario.findMany({
        where,
        skip,
        take,
        orderBy: [{ fechaHora: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          estado: true,
          fechaHora: true,
          fechaRevision: true,
          obra: obraSelect,
          formulario: { select: { id: true, codigo: true, nombre: true } },
          usuario: { select: { nombre: true } },
          respuestas: noCumpleArgs,
        },
      }),
      prisma.respuestaFormulario.count({ where }),
    ])
    return { rows, total }
  },

  async buscar(id: number, db: DbClient = prisma) {
    return db.respuestaFormulario.findFirst({
      where: { ...esRegistroTecnico, id },
      select: {
        id: true,
        estado: true,
        usuarioId: true,
        fechaHora: true,
        fechaRevision: true,
        origen: true,
        capturadoEn: true,
        creadoEn: true,
        cerradoCapturadoEn: true,
        actualizadoEn: true,
        obra: obraSelect,
        formulario: { select: { id: true, codigo: true, nombre: true, activo: true, preguntas: preguntaArgs } },
        respuestas: {
          select: {
            ...respuestaSelect,
            id: true,
            fotos: { orderBy: { orden: 'asc' as const }, select: { id: true, mimetype: true, orden: true } },
            correcciones: {
              orderBy: { creadoEn: 'asc' as const },
              select: {
                id: true,
                valorAnterior: true,
                valorNuevo: true,
                observacion: true,
                creadoEn: true,
                usuario: { select: { nombre: true } },
                foto: { select: { id: true } },
              },
            },
          },
        },
      },
    })
  },

  /** Datos crudos para el PDF (incluye el binario de las fotos). */
  async reporteData(id: number) {
    return prisma.respuestaFormulario.findFirst({
      where: { ...esRegistroTecnico, id },
      select: {
        estado: true,
        cerradoCapturadoEn: true,
        actualizadoEn: true,
        fechaHora: true,
        fechaRevision: true,
        obra: { select: { id: true, codigo: true, nombre: true } },
        usuario: { select: { nombre: true } },
        formulario: { select: { codigo: true, nombre: true, preguntas: preguntaArgs } },
        respuestas: {
          select: {
            ...respuestaSelect,
            fotos: { orderBy: { orden: 'asc' as const }, select: { mimetype: true, data: { select: { datos: true } } } },
            correcciones: {
              orderBy: { creadoEn: 'asc' as const },
              select: {
                valorAnterior: true,
                valorNuevo: true,
                observacion: true,
                creadoEn: true,
                usuario: { select: { nombre: true } },
                foto: { select: { mimetype: true, data: { select: { datos: true } } } },
              },
            },
          },
        },
      },
    })
  },

  /** Bloquea el registro (FOR UPDATE) para serializar guardar/cerrar/fotos. */
  async lock(tx: Prisma.TransactionClient, id: number): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT id FROM "RespuestaFormulario" WHERE id = ${id} AND "formularioProgramadoId" IS NULL FOR UPDATE`
    return rows.length > 0
  },

  /** Respuesta de una pregunta del registro (para corregirla). */
  async respuestaDePregunta(tx: Prisma.TransactionClient, respuestaFormularioId: number, preguntaId: number) {
    return tx.respuestaPregunta.findUnique({
      where: { respuestaFormularioId_preguntaId: { respuestaFormularioId, preguntaId } },
      select: { id: true, valorCheckbox: true },
    })
  },

  /**
   * Corrección No cumple → Cumple: traza + nuevo valor (+ foto opcional), en la transacción.
   * No toca el registro (fechas y autor quedan igual — objetados-y-lotes.md R-4).
   */
  async crearCorreccion(
    tx: Prisma.TransactionClient,
    data: { respuestaPreguntaId: number; valorAnterior: string; valorNuevo: string; observacion: string; usuarioId: string },
    foto: { mimetype: string; calidad: CalidadImagen; tamano: number; ancho: number | null; alto: number | null; datos: Buffer } | null,
  ) {
    const c = await tx.correccionRespuesta.create({ data, select: { id: true } })
    await tx.respuestaPregunta.update({ where: { id: data.respuestaPreguntaId }, data: { valorCheckbox: data.valorNuevo } })
    if (foto) {
      const { datos, ...meta } = foto
      await tx.correccionFoto.create({ data: { ...meta, correccionId: c.id, data: { create: { datos } } } })
    }
    return c
  },

  async buscarFotoCorreccion(fotoId: number) {
    return prisma.correccionFoto.findFirst({
      where: { id: fotoId, correccion: { respuestaPregunta: { respuestaFormulario: esRegistroTecnico } } },
      select: {
        mimetype: true,
        data: { select: { datos: true } },
        correccion: { select: { respuestaPregunta: { select: { respuestaFormulario: { select: { obraId: true } } } } } },
      },
    })
  },

  async buscarFotoParaDescarga(fotoId: number) {
    return prisma.respuestaPreguntaFoto.findFirst({
      where: { id: fotoId, respuestaPregunta: { respuestaFormulario: esRegistroTecnico } },
      select: {
        mimetype: true,
        data: { select: { datos: true } },
        respuestaPregunta: { select: { respuestaFormulario: { select: { obraId: true } } } },
      },
    })
  },

  async buscarFotoConRegistro(fotoId: number, db: DbClient = prisma) {
    return db.respuestaPreguntaFoto.findFirst({
      where: { id: fotoId, respuestaPregunta: { respuestaFormulario: esRegistroTecnico } },
      select: { respuestaPregunta: { select: { respuestaFormulario: { select: { id: true, estado: true, obraId: true } } } } },
    })
  },
}

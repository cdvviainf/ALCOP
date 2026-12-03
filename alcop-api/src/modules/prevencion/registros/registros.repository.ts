import { ConflictError } from '../../../shared/errors.js'
import { operacionClienteRepository } from '../../../shared/operacion-cliente.repository.js'
import { Prisma, type CalidadImagen, type OrigenRegistro } from '@prisma/client'
import type { ValoresRespuesta } from '../../../shared/respuestas-formulario.js'
import { prisma } from '../../../lib/prisma.js'
import type { PaginationQuery } from '../../../shared/pagination.js'
import { toPrismaRange } from '../../../shared/pagination.js'
import type { EstadoRegistro } from './registros.types.js'

type DbClient = Prisma.TransactionClient | typeof prisma

const obraSelect = { select: { id: true, codigo: true, nombre: true } } as const
const formularioSelect = { select: { id: true, codigo: true, nombre: true } } as const

const preguntaSelect = {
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

const fotoSelect = {
  orderBy: { orden: 'asc' as const },
  select: { id: true, mimetype: true, orden: true },
} as const

// Una RespuestaPregunta "con contenido": algún valor no nulo o ≥1 foto. Se usa para
// derivar `enProgreso` sin contar filas vacías (QA-RP-007).
const conContenido: Prisma.RespuestaPreguntaWhereInput = {
  OR: [
    { valorTexto: { not: null } },
    { valorNumero: { not: null } },
    { valorCheckbox: { not: null } },
    { valorSeleccionMultiple: { isEmpty: false } },
    { valorLoteUnidadId: { not: null } },
    { fotos: { some: {} } },
  ],
}

/** Filtro de registros (formularios agendados) por obra y estado derivado. */
function buildWhere(obraId: number, estado: EstadoRegistro | undefined, hoyDate: Date): Prisma.FormularioProgramadoWhereInput {
  // Solo agendamientos de Prevención: las líneas técnicas del calendario (v0.2) no
  // son registros de Prevención.
  const programacion: Prisma.ProgramacionPrevencionWhereInput = {
    eliminadoEn: null,
    area: 'PREVENCION',
    obraId,
    obra: { eliminadoEn: null },
  }
  const where: Prisma.FormularioProgramadoWhereInput = { eliminadoEn: null, programacion }
  if (estado === 'COMPLETADO') {
    where.respuesta = { estado: 'CERRADO' }
  } else if (estado) {
    where.OR = [{ respuesta: null }, { respuesta: { estado: 'BORRADOR' } }]
    if (estado === 'POR_APLICAR') programacion.fecha = { gt: hoyDate }
    else if (estado === 'VIGENTE') programacion.fecha = hoyDate
    else programacion.fecha = { lt: hoyDate }
  }
  return where
}

export const registrosRepository = {
  async obraViva(obraId: number): Promise<boolean> {
    const o = await prisma.obra.findFirst({ where: { id: obraId, eliminadoEn: null }, select: { id: true } })
    return o !== null
  },

  async listar(pagination: PaginationQuery, obraId: number, estado: EstadoRegistro | undefined, hoyDate: Date) {
    const where = buildWhere(obraId, estado, hoyDate)
    const { skip, take } = toPrismaRange(pagination)
    const [rows, total] = await prisma.$transaction([
      prisma.formularioProgramado.findMany({
        where,
        skip,
        take,
        orderBy: [{ programacion: { fecha: 'asc' } }, { id: 'asc' }],
        include: {
          programacion: { select: { fecha: true, obra: obraSelect } },
          formulario: formularioSelect,
          respuesta: {
          select: { id: true, estado: true, fechaRevision: true, _count: { select: { respuestas: { where: conContenido } } } },
        },
        },
      }),
      prisma.formularioProgramado.count({ where }),
    ])
    return { rows, total }
  },

  /** Registro con formulario+preguntas y la respuesta (borrador/cerrado) con sus fotos. */
  async buscarRegistro(fpId: number, db: DbClient = prisma) {
    return db.formularioProgramado.findFirst({
      where: {
        id: fpId,
        eliminadoEn: null,
        programacion: { eliminadoEn: null, area: 'PREVENCION', obra: { eliminadoEn: null } },
      },
      include: {
        programacion: { select: { fecha: true, obra: obraSelect } },
        formulario: { select: { id: true, codigo: true, nombre: true, activo: true, preguntas: preguntaSelect } },
        respuesta: {
          select: {
            id: true,
            estado: true,
            usuarioId: true,
            fechaRevision: true,
            origen: true,
            capturadoEn: true,
            creadoEn: true,
            cerradoCapturadoEn: true,
            actualizadoEn: true,
            respuestas: {
              select: {
                preguntaId: true,
                respondidoEn: true,
                valorTexto: true,
                valorNumero: true,
                valorCheckbox: true,
                valorSeleccionMultiple: true,
                valorLoteUnidadId: true,
                valorLoteUnidad: { select: { id: true, descripcion: true } },
                fotos: fotoSelect,
              },
            },
          },
        },
      },
    })
  },

  /** Datos crudos del registro para el PDF (incluye binario de fotos). */
  async reporteData(fpId: number) {
    return prisma.formularioProgramado.findFirst({
      where: { id: fpId, eliminadoEn: null, programacion: { eliminadoEn: null, area: 'PREVENCION', obra: { eliminadoEn: null } } },
      include: {
        programacion: { select: { fecha: true, obra: { select: { id: true, codigo: true, nombre: true } } } },
        formulario: { select: { codigo: true, nombre: true, preguntas: preguntaSelect } },
        respuesta: {
          select: {
            estado: true,
            fechaRevision: true,
            cerradoCapturadoEn: true,
            actualizadoEn: true,
            usuario: { select: { nombre: true } },
            respuestas: {
              select: {
                preguntaId: true,
                valorTexto: true,
                valorNumero: true,
                valorCheckbox: true,
                valorSeleccionMultiple: true,
                valorLoteUnidadId: true,
                valorLoteUnidad: { select: { id: true, descripcion: true } },
                fotos: { orderBy: { orden: 'asc' }, select: { mimetype: true, data: { select: { datos: true } } } },
              },
            },
          },
        },
      },
    })
  },

  /** Unidades de lote vivas de la obra (opciones de las preguntas LOTE_UNIDAD). */
  async unidadesDeObra(obraId: number, db: DbClient = prisma) {
    return db.loteUnidad.findMany({
      where: { obraId, eliminadoEn: null },
      orderBy: [{ tipoLote: { orden: 'asc' } }, { tipoLoteId: 'asc' }, { correlativo: 'asc' }],
      select: { id: true, descripcion: true },
    })
  },

  /** De `ids`, cuáles son unidades vivas de la obra (valida respuestas LOTE_UNIDAD). */
  async unidadesVivasDeObra(obraId: number, ids: number[], db: DbClient = prisma): Promise<Set<number>> {
    if (ids.length === 0) return new Set()
    const rows = await db.loteUnidad.findMany({
      where: { id: { in: ids }, obraId, eliminadoEn: null },
      select: { id: true },
    })
    return new Set(rows.map((r) => r.id))
  },

  /** Bloquea el registro (FOR UPDATE) para serializar guardar/cerrar/fotos. */
  async lockRegistro(tx: Prisma.TransactionClient, fpId: number): Promise<boolean> {
    // Primero el formulario en modo compartido (QA-VF-001): mientras dure la tx nadie
    // cambia su estructura ni crea una versión nueva que traslade este agendamiento.
    // Va antes que el agendamiento para tomar los locks en el mismo orden que la
    // edición del formulario (Formulario → FormularioProgramado) y no bloquearse.
    const fp = await tx.formularioProgramado.findUnique({ where: { id: fpId }, select: { formularioId: true } })
    if (!fp) return false
    await tx.$queryRaw`SELECT id FROM "Formulario" WHERE id = ${fp.formularioId} FOR SHARE`
    const rows = await tx.$queryRaw<
      Array<{ id: number; formularioId: number }>
    >`SELECT id, "formularioId" FROM "FormularioProgramado" WHERE id = ${fpId} AND "eliminadoEn" IS NULL FOR UPDATE`
    if (!rows.length) return false
    // Se trasladó a otra versión justo antes del lock: lo que se envía era de la anterior.
    if (rows[0].formularioId !== fp.formularioId) {
      throw new ConflictError('El formulario cambió de versión. Recarga el registro e intenta de nuevo.')
    }
    return true
  },

  /** Garantiza una RespuestaFormulario (borrador) para el registro; única por fp. */
  async ensureRespuesta(
    data: {
      formularioProgramadoId: number
      formularioId: number
      obraId: number
      usuarioId: string
      // Solo al crearse (modo sin conexión): hora de captura y origen.
      capturadoEn?: Date | null
      origen?: OrigenRegistro
    },
    db: DbClient = prisma
  ) {
    return db.respuestaFormulario.upsert({
      where: { formularioProgramadoId: data.formularioProgramadoId },
      update: {},
      create: {
        formularioProgramadoId: data.formularioProgramadoId,
        formularioId: data.formularioId,
        obraId: data.obraId,
        usuarioId: data.usuarioId,
        capturadoEn: data.capturadoEn ?? null,
        // Iniciado sin conexión: la fecha del registro es la de captura (R-8, QA-OFF-API-007).
        ...(data.capturadoEn ? { fechaHora: data.capturadoEn } : {}),
        ...(data.origen ? { origen: data.origen } : {}),
        creadoPor: data.usuarioId,
      },
      select: { id: true, estado: true },
    })
  },

  async upsertRespuestaPregunta(
    respuestaFormularioId: number,
    preguntaId: number,
    valores: ValoresRespuesta,
    db: DbClient = prisma,
    respondidoEn: Date | null = null
  ) {
    return db.respuestaPregunta.upsert({
      where: { respuestaFormularioId_preguntaId: { respuestaFormularioId, preguntaId } },
      update: { ...valores, respondidoEn },
      create: { respuestaFormularioId, preguntaId, ...valores, respondidoEn },
      select: { id: true },
    })
  },

  /** Garantiza una RespuestaPregunta (sin pisar valores) para adjuntarle fotos. */
  async ensureRespuestaPregunta(respuestaFormularioId: number, preguntaId: number, db: DbClient = prisma) {
    return db.respuestaPregunta.upsert({
      where: { respuestaFormularioId_preguntaId: { respuestaFormularioId, preguntaId } },
      update: {},
      create: { respuestaFormularioId, preguntaId },
      select: { id: true },
    })
  },

  async tocarRespuesta(id: number, actualizadoPor: string, db: DbClient = prisma) {
    return db.respuestaFormulario.update({ where: { id }, data: { actualizadoPor } })
  },

  async cerrar(
    id: number,
    fechaRevision: Date,
    cerradoPor: string,
    db: DbClient = prisma,
    cerradoCapturadoEn: Date | null = null
  ) {
    // usuarioId pasa a ser quien cierra ("Completado por" del reporte); el creador
    // del borrador queda en creadoPor (QA-RP-005).
    return db.respuestaFormulario.update({
      where: { id },
      data: { estado: 'CERRADO', fechaRevision, usuarioId: cerradoPor, actualizadoPor: cerradoPor, cerradoCapturadoEn },
    })
  },

  // ─── Fotos ──────────────────────────────────────────────────────────────────
  async contarFotos(respuestaPreguntaId: number, db: DbClient = prisma) {
    return db.respuestaPreguntaFoto.count({ where: { respuestaPreguntaId } })
  },

  async crearFoto(
    respuestaPreguntaId: number,
    meta: {
      mimetype: string
      calidad: CalidadImagen
      tamano: number
      ancho: number | null
      alto: number | null
      clienteId?: string | null
      capturadoEn?: Date | null
      origen?: OrigenRegistro
      creadoPor?: string | null
    },
    orden: number,
    datos: Buffer,
    db: DbClient = prisma
  ) {
    return db.respuestaPreguntaFoto.create({
      data: {
        respuestaPreguntaId,
        mimetype: meta.mimetype,
        calidad: meta.calidad,
        tamano: meta.tamano,
        ancho: meta.ancho,
        alto: meta.alto,
        clienteId: meta.clienteId ?? null,
        capturadoEn: meta.capturadoEn ?? null,
        ...(meta.origen ? { origen: meta.origen } : {}),
        creadoPor: meta.creadoPor ?? null,
        orden,
        data: { create: { datos } },
      },
      select: { id: true, mimetype: true, orden: true },
    })
  },

  async buscarFotoParaDescarga(fotoId: number) {
    return prisma.respuestaPreguntaFoto.findFirst({
      where: {
        id: fotoId,
        respuestaPregunta: { respuestaFormulario: { formularioProgramado: { eliminadoEn: null } } },
      },
      select: {
        mimetype: true,
        data: { select: { datos: true } },
        respuestaPregunta: { select: { respuestaFormulario: { select: { obraId: true } } } },
      },
    })
  },

  /** Foto con su registro, para validar antes de borrar (no cerrado). */
  async buscarFotoConRegistro(fotoId: number, db: DbClient = prisma) {
    return db.respuestaPreguntaFoto.findFirst({
      where: { id: fotoId },
      select: {
        id: true,
        respuestaPregunta: {
          select: {
            respuestaFormulario: {
              select: { estado: true, obraId: true, formularioProgramadoId: true, formularioProgramado: { select: { eliminadoEn: true } } },
            },
          },
        },
      },
    })
  },

  /** Foto de respuesta por clienteId, con su registro y pregunta (reintentos idempotentes). */
  async buscarFotoPorClienteId(clienteId: string) {
    return prisma.respuestaPreguntaFoto.findUnique({
      where: { clienteId },
      select: {
        id: true,
        mimetype: true,
        orden: true,
        creadoPor: true,
        respuestaPregunta: {
          select: {
            preguntaId: true,
            respuestaFormularioId: true,
            respuestaFormulario: {
              select: {
                formularioProgramadoId: true,
                obraId: true,
                // Para responder 404 si el agendamiento o la obra se eliminaron (QA-OFF-API-009).
                formularioProgramado: { select: { eliminadoEn: true } },
                obra: { select: { eliminadoEn: true } },
              },
            },
          },
        },
      },
    })
  },

  async borrarFoto(fotoId: number, db: DbClient = prisma) {
    const foto = await db.respuestaPreguntaFoto.findUnique({
      where: { id: fotoId },
      select: {
        id: true,
        clienteId: true,
        creadoPor: true,
        respuestaPregunta: {
          select: {
            preguntaId: true,
            respuestaFormularioId: true,
            respuestaFormulario: { select: { formularioProgramadoId: true, obraId: true } },
          },
        },
      },
    })
    if (foto) {
      const rp = foto.respuestaPregunta
      await operacionClienteRepository.registrarFotoEliminada(db, foto, {
        obraId: rp.respuestaFormulario.obraId,
        respuestaFormularioId: rp.respuestaFormularioId,
        formularioProgramadoId: rp.respuestaFormulario.formularioProgramadoId,
        preguntaId: rp.preguntaId,
      })
    }
    await db.respuestaPreguntaFotoData.deleteMany({ where: { fotoId } })
    await db.respuestaPreguntaFoto.delete({ where: { id: fotoId } })
  },
}

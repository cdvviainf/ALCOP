import { operacionClienteRepository } from '../../../shared/operacion-cliente.repository.js'
import { whereObrasVisibles, type AlcanceObras } from '../../../shared/obra-alcance.js'
import type { CalidadImagen, OrigenRegistro, Prisma, TipoRegistroHallazgo } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import type { PaginationQuery } from '../../../shared/pagination.js'
import { toPrismaRange } from '../../../shared/pagination.js'
import type { ActualizarVisitaInput, CrearVisitaInput } from './visitas.schema.js'

/** Cliente Prisma o de transacción (para secciones con lock por fila de la visita). */
type DbClient = Prisma.TransactionClient | typeof prisma

const hallazgoInclude = {
  loteUnidad: { select: { id: true, descripcion: true } },
  tipoHallazgo: { select: { id: true, nombre: true } },
  fotos: {
    orderBy: { orden: 'asc' as const },
    select: { id: true, mimetype: true, calidad: true, tamano: true, ancho: true, alto: true, orden: true },
  },
} as const

const detalleInclude = {
  obra: { select: { id: true, codigo: true, nombre: true } },
  usuario: { select: { id: true, nombre: true } },
  hallazgos: {
    where: { eliminadoEn: null },
    orderBy: { orden: 'asc' as const },
    include: {
      loteUnidad: { select: { id: true, descripcion: true } },
      tipoHallazgo: { select: { id: true, nombre: true } },
      fotos: {
        orderBy: { orden: 'asc' as const },
        select: { id: true, mimetype: true, calidad: true, tamano: true, ancho: true, alto: true, orden: true },
      },
    },
  },
} as const

const listaInclude = {
  obra: { select: { id: true, codigo: true, nombre: true } },
  usuario: { select: { id: true, nombre: true } },
  _count: { select: { hallazgos: { where: { eliminadoEn: null } } } },
} as const

/** Acceso a datos de Visitas Técnicas (CLAUDE.md §12.2). */
export const visitasRepository = {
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
    alcance: AlcanceObras
  ) {
    const { q, obraId, usuarioId, estado, orden, dir } = opts
    const where: Prisma.VisitaTecnicaWhereInput = {
      eliminadoEn: null,
      // Solo obras con acceso (esAdmin ve todas) — QA-OL-001.
      AND: [{ obra: whereObrasVisibles(alcance) }],
      ...(obraId ? { obraId } : {}),
      ...(usuarioId ? { usuarioId } : {}),
      ...(estado ? { estado } : {}),
      ...(q ? { obra: { OR: [{ nombre: { contains: q, mode: 'insensitive' } }, { codigo: { contains: q, mode: 'insensitive' } }] } } : {}),
    }
    const orderBy: Prisma.VisitaTecnicaOrderByWithRelationInput[] =
      orden === 'obra'
        ? [{ obra: { nombre: dir } }, { id: 'desc' }]
        : orden === 'inspector'
          ? [{ usuario: { nombre: dir } }, { id: 'desc' }]
          : [{ fecha: dir }, { id: dir }]
    const { skip, take } = toPrismaRange(pagination)
    const [rows, total] = await prisma.$transaction([
      prisma.visitaTecnica.findMany({ where, skip, take, orderBy, include: listaInclude }),
      prisma.visitaTecnica.count({ where }),
    ])
    return { rows, total }
  },

  /** Inspectores (usuarios distintos) con visitas — para el filtro por inspector. */
  async inspectores(alcance: AlcanceObras) {
    const rows = await prisma.visitaTecnica.findMany({
      where: { eliminadoEn: null, obra: whereObrasVisibles(alcance) },
      distinct: ['usuarioId'],
      orderBy: { usuario: { nombre: 'asc' } },
      select: { usuario: { select: { id: true, nombre: true } } },
    })
    return rows.map((r) => r.usuario)
  },

  async buscarPorId(id: number) {
    return prisma.visitaTecnica.findFirst({ where: { id, eliminadoEn: null }, include: detalleInclude })
  },

  /** Datos del reporte: visita + hallazgos + fotos CON binario (para embeber en el PDF). */
  async reporteData(id: number) {
    return prisma.visitaTecnica.findFirst({
      where: { id, eliminadoEn: null },
      include: {
        obra: { select: { id: true, codigo: true, nombre: true } },
        usuario: { select: { nombre: true } },
        hallazgos: {
          where: { eliminadoEn: null },
          orderBy: { orden: 'asc' },
          include: {
            loteUnidad: { select: { descripcion: true } },
            tipoHallazgo: { select: { nombre: true } },
            fotos: {
              orderBy: { orden: 'asc' },
              select: { mimetype: true, data: { select: { datos: true } } },
            },
          },
        },
      },
    })
  },

  /** Fila mínima para chequeos de existencia/estado/horas (sin incluir hallazgos). */
  async buscarBasica(id: number) {
    return prisma.visitaTecnica.findFirst({
      where: { id, eliminadoEn: null },
      select: { id: true, obraId: true, estado: true, horaInicio: true, horaTermino: true },
    })
  },

  /** Registros sin comentario (obligatorio en ambos tipos — bloquean finalizar). */
  async contarSinComentario(visitaId: number, db: DbClient = prisma) {
    return db.hallazgoTecnico.count({
      where: { visitaId, eliminadoEn: null, OR: [{ comentario: null }, { comentario: '' }] },
    })
  },

  /** Hallazgos (no notas) sin ninguna foto (la foto es obligatoria para HALLAZGO). */
  async contarHallazgosSinFoto(visitaId: number, db: DbClient = prisma) {
    return db.hallazgoTecnico.count({
      where: { visitaId, eliminadoEn: null, tipoRegistro: 'HALLAZGO', fotos: { none: {} } },
    })
  },

  async obraExiste(obraId: number) {
    return prisma.obra.findFirst({ where: { id: obraId, eliminadoEn: null }, select: { id: true } })
  },

  /** Bloquea la obra viva (FOR UPDATE) — serializa crear-visita vs borrar-obra (QA-OKA-018). */
  async lockObraViva(tx: Prisma.TransactionClient, obraId: number): Promise<boolean> {
    const rows = await tx.$queryRaw<
      Array<{ id: number }>
    >`SELECT id FROM "Obra" WHERE id = ${obraId} AND "eliminadoEn" IS NULL FOR UPDATE`
    return rows.length > 0
  },

  async crear(
    data: CrearVisitaInput,
    offline: { clienteId: string | null; capturadoEn: Date | null; origen: OrigenRegistro },
    usuarioId: string,
    db: DbClient = prisma
  ) {
    return db.visitaTecnica.create({
      data: {
        obraId: data.obraId,
        usuarioId,
        fecha: data.fecha,
        horaInicio: data.horaInicio ?? null,
        horaTermino: data.horaTermino ?? null,
        ...offline,
        creadoPor: usuarioId,
      },
      include: detalleInclude,
    })
  },

  /** Visita por clienteId (incluye eliminadas: un reintento no debe recrearla). */
  async buscarPorClienteId(clienteId: string) {
    return prisma.visitaTecnica.findUnique({
      where: { clienteId },
      select: { id: true, obraId: true, usuarioId: true, eliminadoEn: true },
    })
  },

  /**
   * Bloquea la visita (FOR UPDATE) y devuelve estado, horas y quién la tocó por
   * última vez (para la finalización idempotente).
   */
  async lock(tx: Prisma.TransactionClient, visitaId: number) {
    const rows = await tx.$queryRaw<
      Array<{
        obraId: number
        estado: 'EN_CURSO' | 'FINALIZADA'
        horaInicio: string | null
        horaTermino: string | null
        actualizadoPor: string | null
      }>
    >`SELECT "obraId", estado, "horaInicio", "horaTermino", "actualizadoPor" FROM "VisitaTecnica" WHERE id = ${visitaId} AND "eliminadoEn" IS NULL FOR UPDATE`
    return rows[0] ?? null
  },

  async actualizar(id: number, data: ActualizarVisitaInput, actualizadoPor: string, db: DbClient = prisma) {
    return db.visitaTecnica.update({
      where: { id },
      data: {
        ...(data.fecha !== undefined ? { fecha: data.fecha } : {}),
        ...(data.horaInicio !== undefined ? { horaInicio: data.horaInicio } : {}),
        ...(data.horaTermino !== undefined ? { horaTermino: data.horaTermino } : {}),
        actualizadoPor,
      },
      include: detalleInclude,
    })
  },

  async finalizar(id: number, resumenFinal: string | null, actualizadoPor: string, db: DbClient = prisma, horaTermino?: string) {
    return db.visitaTecnica.update({
      where: { id },
      data: { estado: 'FINALIZADA', resumenFinal, actualizadoPor, ...(horaTermino ? { horaTermino } : {}) },
      include: detalleInclude,
    })
  },

  async softDelete(id: number, eliminadoPor: string, db: DbClient = prisma) {
    return db.visitaTecnica.update({ where: { id }, data: { eliminadoEn: new Date(), eliminadoPor } })
  },

  // ─── Hallazgos ─────────────────────────────────────────────────────────────
  async loteUnidadDeObra(loteUnidadId: number, obraId: number, db: DbClient = prisma) {
    return db.loteUnidad.findFirst({
      where: { id: loteUnidadId, obraId, eliminadoEn: null },
      select: { id: true },
    })
  },

  async tipoHallazgoActivo(tipoHallazgoId: number, db: DbClient = prisma) {
    return db.tipoHallazgoTecnico.findFirst({
      where: { id: tipoHallazgoId, eliminadoEn: null, activo: true },
      select: { id: true },
    })
  },

  async contarHallazgos(visitaId: number, db: DbClient = prisma) {
    return db.hallazgoTecnico.count({ where: { visitaId, eliminadoEn: null } })
  },

  async crearHallazgo(
    visitaId: number,
    data: {
      loteUnidadId: number
      tipoRegistro: TipoRegistroHallazgo
      tipoHallazgoId: number | null
      comentario: string
      clienteId: string | null
      capturadoEn: Date | null
      origen: OrigenRegistro
      creadoPor: string
    },
    orden: number,
    db: DbClient = prisma
  ) {
    return db.hallazgoTecnico.create({
      data: {
        visitaId,
        loteUnidadId: data.loteUnidadId,
        tipoRegistro: data.tipoRegistro,
        tipoHallazgoId: data.tipoHallazgoId,
        comentario: data.comentario,
        clienteId: data.clienteId,
        capturadoEn: data.capturadoEn,
        origen: data.origen,
        creadoPor: data.creadoPor,
        orden,
      },
      include: hallazgoInclude,
    })
  },

  /** Hallazgo por clienteId (incluye eliminados) — reintentos idempotentes. */
  async buscarHallazgoPorClienteId(clienteId: string) {
    return prisma.hallazgoTecnico.findUnique({
      where: { clienteId },
      select: { id: true, visitaId: true, eliminadoEn: true, creadoPor: true, visita: { select: { obraId: true } } },
    })
  },

  async buscarHallazgo(hallazgoId: number, db: DbClient = prisma) {
    return db.hallazgoTecnico.findFirst({
      where: { id: hallazgoId, eliminadoEn: null },
      select: { id: true, visitaId: true, tipoRegistro: true, tipoHallazgoId: true },
    })
  },

  /** Hallazgo completo (con fotos) para construir el DTO tras crearlo con fotos. */
  async buscarHallazgoDetalle(hallazgoId: number, db: DbClient = prisma) {
    return db.hallazgoTecnico.findFirst({ where: { id: hallazgoId }, include: hallazgoInclude })
  },

  async actualizarHallazgo(
    hallazgoId: number,
    data: {
      loteUnidadId?: number
      tipoRegistro?: TipoRegistroHallazgo
      tipoHallazgoId?: number | null
      comentario?: string
    },
    db: DbClient = prisma
  ) {
    return db.hallazgoTecnico.update({
      where: { id: hallazgoId },
      data: {
        ...(data.loteUnidadId !== undefined ? { loteUnidadId: data.loteUnidadId } : {}),
        ...(data.tipoRegistro !== undefined ? { tipoRegistro: data.tipoRegistro } : {}),
        ...(data.tipoHallazgoId !== undefined ? { tipoHallazgoId: data.tipoHallazgoId } : {}),
        ...(data.comentario !== undefined ? { comentario: data.comentario } : {}),
      },
      include: hallazgoInclude,
    })
  },

  async softDeleteHallazgo(hallazgoId: number, db: DbClient = prisma) {
    return db.hallazgoTecnico.update({ where: { id: hallazgoId }, data: { eliminadoEn: new Date() } })
  },

  // ─── Fotos ─────────────────────────────────────────────────────────────────
  async contarFotos(hallazgoId: number, db: DbClient = prisma) {
    return db.hallazgoFoto.count({ where: { hallazgoId } })
  },

  async crearFoto(
    hallazgoId: number,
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
    return db.hallazgoFoto.create({
      data: {
        hallazgoId,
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
      select: { id: true, mimetype: true, calidad: true, tamano: true, ancho: true, alto: true, orden: true },
    })
  },

  /** Foto por clienteId (metadata) — reintentos idempotentes de la subida. */
  async buscarFotoPorClienteId(clienteId: string) {
    return prisma.hallazgoFoto.findUnique({
      where: { clienteId },
      select: {
        id: true,
        hallazgoId: true,
        mimetype: true,
        calidad: true,
        tamano: true,
        ancho: true,
        alto: true,
        orden: true,
        creadoPor: true,
        // Para responder 404 si el hallazgo, la visita o la obra se eliminaron (QA-OFF-API-009).
        hallazgo: { select: { eliminadoEn: true, visita: { select: { obraId: true, eliminadoEn: true, obra: { select: { eliminadoEn: true } } } } } },
      },
    })
  },

  /** Binario + contexto de una foto para servir la descarga (verifica no-borrados). */
  async buscarFotoParaDescarga(fotoId: number) {
    return prisma.hallazgoFoto.findFirst({
      where: { id: fotoId, hallazgo: { eliminadoEn: null, visita: { eliminadoEn: null } } },
      select: { mimetype: true, data: { select: { datos: true } }, hallazgo: { select: { visita: { select: { obraId: true } } } } },
    })
  },

  /** Contexto de autorización/estado de una foto (visita de su hallazgo). */
  async buscarFotoConVisita(fotoId: number) {
    return prisma.hallazgoFoto.findFirst({
      where: { id: fotoId },
      select: { id: true, hallazgo: { select: { eliminadoEn: true, visita: { select: { id: true, estado: true, eliminadoEn: true } } } } },
    })
  },

  async borrarFoto(fotoId: number, db: DbClient = prisma) {
    // Foto y su binario son hijos sin auditoría → borrado físico (el caller abre la tx).
    const foto = await db.hallazgoFoto.findUnique({
      where: { id: fotoId },
      select: { id: true, clienteId: true, creadoPor: true, hallazgoId: true, hallazgo: { select: { visita: { select: { obraId: true } } } } },
    })
    if (foto) {
      await operacionClienteRepository.registrarFotoEliminada(db, foto, {
        obraId: foto.hallazgo.visita.obraId,
        hallazgoId: foto.hallazgoId,
      })
    }
    await db.hallazgoFotoData.deleteMany({ where: { fotoId } })
    await db.hallazgoFoto.delete({ where: { id: fotoId } })
  },
}

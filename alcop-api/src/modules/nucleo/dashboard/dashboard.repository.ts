import type { AreaProgramacion } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import { whereObrasVisibles, type AlcanceObras } from '../../../shared/obra-alcance.js'

export type EstadoRegistro = 'COMPLETADO' | 'OBJETADO' | 'EN_PROCESO' | 'VENCIDO' | 'NO_INICIADO'

/**
 * Agregados del Dashboard (CLAUDE.md §12.2). Todo se acota a las obras visibles del
 * usuario: primero se resuelven sus ids y el resto de las consultas filtra por
 * `obraId IN (...)` con agregaciones en la BD (groupBy / COUNT). Única excepción: el
 * estado de los registros técnicos, que cruza agendamientos y registros en el service
 * (no hay FK entre ambos); se traen solo las columnas mínimas.
 */
export const dashboardRepository = {
  async obrasVisibles(alcance: AlcanceObras) {
    return prisma.obra.findMany({
      where: { eliminadoEn: null, ...whereObrasVisibles(alcance) },
      select: { id: true, codigo: true, nombre: true, estado: true },
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
    })
  },

  async visitasTecnicasPorObra(obraIds: number[]) {
    return prisma.visitaTecnica.groupBy({
      by: ['obraId'],
      where: { obraId: { in: obraIds }, eliminadoEn: null },
      _count: { _all: true },
    })
  },

  async visitasPrevencionPorObra(obraIds: number[]) {
    return prisma.visitaPrevencion.groupBy({
      by: ['obraId'],
      where: { obraId: { in: obraIds }, eliminadoEn: null },
      _count: { _all: true },
    })
  },

  /** Hallazgos técnicos (tipoRegistro HALLAZGO; las notas técnicas no cuentan) por obra × tipo. */
  async hallazgosTecnicosPorObraTipo(obraIds: number[]) {
    if (!obraIds.length) return []
    return prisma.$queryRaw<Array<{ obraId: number; tipoId: number | null; n: number }>>`
      SELECT v."obraId" AS "obraId", h."tipoHallazgoId" AS "tipoId", COUNT(*)::int AS n
      FROM "HallazgoTecnico" h
      JOIN "VisitaTecnica" v ON v.id = h."visitaId"
      WHERE h."eliminadoEn" IS NULL AND v."eliminadoEn" IS NULL
        AND h."tipoRegistro" = 'HALLAZGO'
        AND v."obraId" = ANY(${obraIds})
      GROUP BY 1, 2`
  },

  /** Hallazgos de prevención por obra × nivel de riesgo. */
  async hallazgosPrevencionPorObraNivel(obraIds: number[]) {
    if (!obraIds.length) return []
    return prisma.$queryRaw<Array<{ obraId: number; nivelId: number; n: number }>>`
      SELECT v."obraId" AS "obraId", h."nivelRiesgoId" AS "nivelId", COUNT(*)::int AS n
      FROM "HallazgoPrevencion" h
      JOIN "VisitaPrevencion" v ON v.id = h."visitaId"
      WHERE h."eliminadoEn" IS NULL AND v."eliminadoEn" IS NULL
        AND v."obraId" = ANY(${obraIds})
      GROUP BY 1, 2`
  },

  /**
   * Prevención: formularios agendados por mes del día agendado ('YYYY-MM') × estado,
   * desde `desde` (gráfico mensual de registros). Mismas reglas que el conteo por obra.
   */
  async registrosPrevencionPorMesEstado(obraIds: number[], hoy: string, desde: Date) {
    if (!obraIds.length) return []
    return prisma.$queryRaw<Array<{ mes: string; estado: EstadoRegistro; n: number }>>`
      SELECT to_char(p.fecha, 'YYYY-MM') AS mes,
        CASE
          WHEN r.estado = 'CERRADO' THEN 'COMPLETADO'
          WHEN p.fecha < ${hoy}::date THEN 'VENCIDO'
          WHEN r.id IS NOT NULL THEN 'EN_PROCESO'
          ELSE 'NO_INICIADO'
        END AS estado,
        COUNT(*)::int AS n
      FROM "FormularioProgramado" fp
      JOIN "ProgramacionPrevencion" p ON p.id = fp."programacionId"
      JOIN "Formulario" f ON f.id = fp."formularioId"
      LEFT JOIN "RespuestaFormulario" r ON r."formularioProgramadoId" = fp.id
      WHERE fp."eliminadoEn" IS NULL AND p."eliminadoEn" IS NULL
        AND p.area = 'PREVENCION'
        AND (f."eliminadoEn" IS NULL OR r.estado = 'CERRADO')
        AND p.fecha >= ${desde}
        AND p."obraId" = ANY(${obraIds})
      GROUP BY 1, 2`
  },

  async tiposHallazgo() {
    return prisma.tipoHallazgoTecnico.findMany({
      where: { eliminadoEn: null },
      select: { id: true, codigo: true, nombre: true, orden: true, activo: true },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    })
  },

  async nivelesRiesgo() {
    return prisma.nivelRiesgo.findMany({
      where: { eliminadoEn: null },
      select: { id: true, codigo: true, nombre: true, orden: true, activo: true },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    })
  },

  /**
   * Formularios agendados donde el usuario es el responsable del día, sin cerrar
   * (sin respuesta o en BORRADOR), agendados hasta `limite`. El service clasifica
   * en atrasadas / próximas.
   */
  async agendaDelUsuario(usuarioId: string, obraIds: number[], areas: AreaProgramacion[], limite: Date) {
    if (!obraIds.length || !areas.length) return []
    return prisma.formularioProgramado.findMany({
      where: {
        eliminadoEn: null,
        formulario: { eliminadoEn: null },
        programacion: {
          eliminadoEn: null,
          usuarioId,
          obraId: { in: obraIds },
          area: { in: areas },
          fecha: { lte: limite },
        },
        OR: [{ respuesta: { is: null } }, { respuesta: { is: { estado: 'BORRADOR' } } }],
      },
      select: {
        id: true,
        fechaInicio: true,
        fechaTermino: true,
        formulario: { select: { id: true, codigo: true, nombre: true } },
        respuesta: { select: { estado: true } },
        programacion: {
          select: { area: true, fecha: true, obra: { select: { id: true, codigo: true, nombre: true } } },
        },
      },
      orderBy: [{ programacion: { fecha: 'asc' } }, { id: 'asc' }],
      take: 300,
    })
  },

  /**
   * Prevención: formularios agendados por obra × estado (dashboard de registros).
   * Un agendamiento se cumple al CERRAR su registro; vence el mismo día agendado.
   * Si el formulario se eliminó, solo cuentan los ya cerrados (histórico).
   */
  async registrosPrevencionPorObraEstado(obraIds: number[], hoy: string) {
    if (!obraIds.length) return []
    return prisma.$queryRaw<Array<{ obraId: number; estado: EstadoRegistro; n: number }>>`
      SELECT p."obraId" AS "obraId",
        CASE
          WHEN r.estado = 'CERRADO' THEN 'COMPLETADO'
          WHEN p.fecha < ${hoy}::date THEN 'VENCIDO'
          WHEN r.id IS NOT NULL THEN 'EN_PROCESO'
          ELSE 'NO_INICIADO'
        END AS estado,
        COUNT(*)::int AS n
      FROM "FormularioProgramado" fp
      JOIN "ProgramacionPrevencion" p ON p.id = fp."programacionId"
      JOIN "Formulario" f ON f.id = fp."formularioId"
      LEFT JOIN "RespuestaFormulario" r ON r."formularioProgramadoId" = fp.id
      WHERE fp."eliminadoEn" IS NULL AND p."eliminadoEn" IS NULL
        AND p.area = 'PREVENCION'
        AND (f."eliminadoEn" IS NULL OR r.estado = 'CERRADO')
        AND p."obraId" = ANY(${obraIds})
      GROUP BY 1, 2`
  },

  /** Técnica: formularios agendados (ventana) de las obras; el cruce con los registros lo hace el service. */
  async programadosTecnica(obraIds: number[]) {
    if (!obraIds.length) return []
    return prisma.formularioProgramado.findMany({
      where: {
        eliminadoEn: null,
        formulario: { eliminadoEn: null },
        programacion: { eliminadoEn: null, area: 'TECNICA', obraId: { in: obraIds } },
      },
      select: {
        id: true,
        formularioId: true,
        // Familia de versiones (formularios-dinamicos.md §15): el cruce es por familia.
        formulario: { select: { familiaId: true } },
        fechaInicio: true,
        fechaTermino: true,
        programacion: { select: { obraId: true, fecha: true } },
      },
    })
  },

  /** Técnica: registros directos (sin calendario) de formularios del área, de las obras. */
  async registrosTecnica(obraIds: number[]) {
    if (!obraIds.length) return []
    return prisma.respuestaFormulario.findMany({
      where: {
        formularioProgramadoId: null,
        formulario: { area: { codigo: 'TECNICA' } },
        obraId: { in: obraIds },
      },
      select: {
        id: true,
        obraId: true,
        formularioId: true,
        formulario: { select: { familiaId: true } },
        estado: true,
        fechaHora: true,
        // ≥ 1 No cumple en un registro cerrado = Objetado (Docs/objetados-y-lotes.md).
        respuestas: { where: { valorCheckbox: 'NO_CUMPLE' }, select: { id: true }, take: 1 },
      },
    })
  },

  // ─── Detalle por lote (Docs/objetados-y-lotes.md §5.3) ─────────────────────
  async obra(obraId: number) {
    return prisma.obra.findFirst({ where: { id: obraId, eliminadoEn: null }, select: { id: true, codigo: true, nombre: true } })
  },

  /** Unidades de lote vivas de la obra, en orden de tipo de lote y correlativo. */
  async unidadesDeObra(obraId: number) {
    return prisma.loteUnidad.findMany({
      where: { obraId, eliminadoEn: null },
      select: { id: true, descripcion: true, correlativo: true, tipoLoteId: true, tipoLote: { select: { nombre: true, orden: true } } },
      orderBy: [{ tipoLote: { orden: 'asc' } }, { tipoLoteId: 'asc' }, { correlativo: 'asc' }],
    })
  },

  /** Formularios técnicos que aplican a cada tipo de lote (vía procedimientos activos). */
  async formulariosPorTipoLote(tipoLoteIds: number[]) {
    if (!tipoLoteIds.length) return []
    return prisma.tipoLoteProcedimiento.findMany({
      where: { tipoLoteId: { in: tipoLoteIds }, procedimiento: { activo: true, eliminadoEn: null } },
      select: {
        tipoLoteId: true,
        procedimiento: {
          select: {
            formularios: {
              where: { formulario: { eliminadoEn: null, area: { codigo: 'TECNICA' } } },
              select: { formulario: { select: { id: true, codigo: true, nombre: true, familiaId: true } } },
            },
          },
        },
      },
    })
  },

  /** Registros técnicos de la obra con su unidad de lote (respuesta "Unidad (Lote)"). */
  async registrosTecnicosConLote(obraId: number) {
    return prisma.respuestaFormulario.findMany({
      where: { formularioProgramadoId: null, formulario: { area: { codigo: 'TECNICA' } }, obraId },
      select: {
        id: true,
        estado: true,
        fechaHora: true,
        formulario: { select: { id: true, codigo: true, nombre: true, familiaId: true } },
        respuestas: {
          where: { OR: [{ valorLoteUnidadId: { not: null } }, { valorCheckbox: 'NO_CUMPLE' }] },
          select: { valorLoteUnidadId: true, valorCheckbox: true },
        },
      },
      orderBy: [{ fechaHora: 'asc' }, { id: 'asc' }],
    })
  },
}

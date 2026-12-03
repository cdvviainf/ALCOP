import { prisma } from '../../lib/prisma.js'
import { whereObrasVisibles, type AlcanceObras } from '../../shared/obra-alcance.js'

// Tope de registros agendados que viajan en el paquete (resguardo de tamaño).
export const MAX_REGISTROS_PAQUETE = 300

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

/** Lecturas del paquete offline de la app móvil (Docs/app-movil-offline.md §5.1). */
export const movilRepository = {
  /** Obras vivas visibles para el usuario, con sus unidades de lote vivas. */
  async obrasConUnidades(alcance: AlcanceObras) {
    return prisma.obra.findMany({
      where: { eliminadoEn: null, ...whereObrasVisibles(alcance) },
      orderBy: { nombre: 'asc' },
      select: {
        id: true,
        codigo: true,
        nombre: true,
        estado: true,
        loteUnidades: {
          where: { eliminadoEn: null },
          orderBy: [{ tipoLote: { orden: 'asc' } }, { tipoLoteId: 'asc' }, { correlativo: 'asc' }],
          select: { id: true, descripcion: true },
        },
      },
    })
  },

  async areas() {
    return prisma.area.findMany({ orderBy: { id: 'asc' }, select: { id: true, codigo: true, nombre: true } })
  },

  /** Categorías activas de Prevención con sus subcategorías activas (hallazgos de visita). */
  async categoriasPrevencion() {
    return prisma.categoriaFormulario.findMany({
      where: { eliminadoEn: null, activo: true, area: { codigo: 'PREVENCION' } },
      orderBy: { nombre: 'asc' },
      select: {
        id: true,
        nombre: true,
        subcategorias: {
          where: { eliminadoEn: null, activo: true },
          orderBy: { nombre: 'asc' },
          select: { id: true, nombre: true },
        },
      },
    })
  },

  async nivelesRiesgo() {
    return prisma.nivelRiesgo.findMany({
      where: { eliminadoEn: null, activo: true },
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
      select: { id: true, codigo: true, nombre: true },
    })
  },

  async tiposHallazgo() {
    return prisma.tipoHallazgoTecnico.findMany({
      where: { eliminadoEn: null, activo: true },
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
      select: { id: true, codigo: true, nombre: true },
    })
  },

  /** Formularios técnicos aplicables (activos, con preguntas), con su definición completa. */
  async formulariosTecnicos() {
    return prisma.formulario.findMany({
      where: { eliminadoEn: null, activo: true, vigente: true, area: { codigo: 'TECNICA' }, preguntas: { some: {} } },
      orderBy: { codigo: 'asc' },
      select: { id: true, codigo: true, nombre: true, preguntas: preguntaArgs },
    })
  },

  /** Registros agendados de Prevención (FormularioProgramado) de las obras, en la ventana. */
  async registrosPrevencionEnVentana(obraIds: number[], desde: Date, hasta: Date) {
    const rows = await prisma.formularioProgramado.findMany({
      where: {
        eliminadoEn: null,
        programacion: {
          eliminadoEn: null,
          area: 'PREVENCION',
          obraId: { in: obraIds },
          fecha: { gte: desde, lte: hasta },
          obra: { eliminadoEn: null },
        },
      },
      orderBy: [{ programacion: { fecha: 'asc' } }, { id: 'asc' }],
      take: MAX_REGISTROS_PAQUETE,
      select: { id: true },
    })
    return rows.map((r) => r.id)
  },

  /** Registros técnicos abiertos (borradores) de las obras. */
  async borradoresTecnicos(obraIds: number[]) {
    const rows = await prisma.respuestaFormulario.findMany({
      where: {
        formularioProgramadoId: null,
        estado: 'BORRADOR',
        obraId: { in: obraIds },
        obra: { eliminadoEn: null },
        formulario: { area: { codigo: 'TECNICA' } },
      },
      orderBy: { id: 'asc' },
      take: MAX_REGISTROS_PAQUETE,
      select: { id: true },
    })
    return rows.map((r) => r.id)
  },

  /** Visitas EN_CURSO del usuario (su trabajo abierto) por área. */
  async visitasTecnicasEnCurso(usuarioId: string) {
    const rows = await prisma.visitaTecnica.findMany({
      where: { usuarioId, estado: 'EN_CURSO', eliminadoEn: null, obra: { eliminadoEn: null } },
      orderBy: { id: 'asc' },
      select: { id: true },
    })
    return rows.map((r) => r.id)
  },

  async visitasPrevencionEnCurso(usuarioId: string) {
    const rows = await prisma.visitaPrevencion.findMany({
      where: { usuarioId, estado: 'EN_CURSO', eliminadoEn: null, obra: { eliminadoEn: null } },
      orderBy: { id: 'asc' },
      select: { id: true },
    })
    return rows.map((r) => r.id)
  },
}

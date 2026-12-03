import type { NivelAcceso } from '@prisma/client'
import type { AlcanceObras } from '../../shared/obra-alcance.js'
import { registrosService as registrosPrevencionService } from '../prevencion/registros/registros.service.js'
import { visitasService as visitasPrevencionService } from '../prevencion/visitas/visitas.service.js'
import { registrosTecnicaService } from '../tecnica/registros/registros.service.js'
import { visitasService as visitasTecnicaService } from '../tecnica/visitas/visitas.service.js'
import { usuariosService } from '../usuarios/usuarios.service.js'
import { MAX_REGISTROS_PAQUETE, movilRepository as repo } from './movil.repository.js'
import { VERSION_PAQUETE, type PaqueteDTO } from './movil.types.js'

// Ventana de la agenda de Prevención (Docs/app-movil-offline.md §10, aprobada 03-12-2026).
const DIAS_ATRAS = 7
const DIAS_ADELANTE = 14

const TZ_OBRA = 'America/Santiago'
const diaFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_OBRA, year: 'numeric', month: '2-digit', day: '2-digit' })

/** Día YYYY-MM-DD desplazado `dias` desde hoy (zona de la obra). */
function diaRelativo(dias: number): string {
  const hoy = new Date(`${diaFmt.format(new Date())}T00:00:00.000Z`)
  hoy.setUTCDate(hoy.getUTCDate() + dias)
  return hoy.toISOString().slice(0, 10)
}

export interface ContextoPaquete {
  alcance: AlcanceObras
  permisos: Record<string, NivelAcceso>
}

/** ¿Tiene al menos LECTURA en la función? (esAdmin siempre). */
function puede(ctx: ContextoPaquete, funcion: string): boolean {
  if (ctx.alcance.esAdmin) return true
  const nivel = ctx.permisos[funcion]
  return nivel !== undefined && nivel !== 'SIN_ACCESO'
}

/** Ejecuta en serie (no satura el pool de conexiones con decenas de detalles). */
async function enSerie<T>(ids: number[], fn: (id: number) => Promise<T>): Promise<T[]> {
  const out: T[] = []
  for (const id of ids) out.push(await fn(id))
  return out
}

export const movilService = {
  /** Arma el paquete offline del usuario (Docs/app-movil-offline.md §5.1). */
  async paquete(ctx: ContextoPaquete): Promise<PaqueteDTO> {
    const { alcance } = ctx
    const desde = diaRelativo(-DIAS_ATRAS)
    const hasta = diaRelativo(DIAS_ADELANTE)

    const [me, obras, areas, categorias, niveles, tipos] = await Promise.all([
      usuariosService.obtenerMe(alcance.usuarioId),
      repo.obrasConUnidades(alcance),
      repo.areas(),
      repo.categoriasPrevencion(),
      repo.nivelesRiesgo(),
      repo.tiposHallazgo(),
    ])
    const obraIds = obras.map((o) => o.id)

    const verTecVisitas = puede(ctx, 'TEC_INSPECCION')
    const verPrevVisitas = puede(ctx, 'PREV_INSPECCION')
    const verTecRegistros = puede(ctx, 'TEC_REGISTROS')
    const verPrevRegistros = puede(ctx, 'PREV_REGISTROS')

    const [formulariosTecnicos, fpIds, borradorIds, visitaTecIds, visitaPrevIds] = await Promise.all([
      verTecRegistros ? repo.formulariosTecnicos() : Promise.resolve([]),
      verPrevRegistros
        ? repo.registrosPrevencionEnVentana(obraIds, new Date(`${desde}T00:00:00.000Z`), new Date(`${hasta}T00:00:00.000Z`))
        : Promise.resolve([]),
      verTecRegistros ? repo.borradoresTecnicos(obraIds) : Promise.resolve([]),
      verTecVisitas ? repo.visitasTecnicasEnCurso(alcance.usuarioId) : Promise.resolve([]),
      verPrevVisitas ? repo.visitasPrevencionEnCurso(alcance.usuarioId) : Promise.resolve([]),
    ])

    // Detalles con los mismos DTO que los endpoints de detalle que ya usa la app.
    const registrosPrevencion = await enSerie(fpIds, (id) => registrosPrevencionService.obtener(id))
    const registrosTecnicos = await enSerie(borradorIds, (id) => registrosTecnicaService.obtener(id))
    // Solo visitas de obras con acceso vigente (si se revocó, no se puede seguir sin conexión).
    const enObras = new Set(obraIds)
    const visitasTec = (await enSerie(visitaTecIds, (id) => visitasTecnicaService.obtener(id))).filter((v) => enObras.has(v.obra.id))
    const visitasPrev = (await enSerie(visitaPrevIds, (id) => visitasPrevencionService.obtener(id))).filter((v) =>
      enObras.has(v.obra.id)
    )

    return {
      version: VERSION_PAQUETE,
      generadoEn: new Date().toISOString(),
      ventana: { desde, hasta },
      me,
      obras: obras.map((o) => ({ id: o.id, codigo: o.codigo, nombre: o.nombre, estado: o.estado, unidades: o.loteUnidades })),
      // Cada catálogo viaja solo a quien usa la función que lo necesita (QA-OFF-API-008).
      catalogos: {
        areas,
        categoriasPrevencion: verPrevVisitas ? categorias : [],
        nivelesRiesgo: verPrevVisitas ? niveles : [],
        tiposHallazgo: verTecVisitas ? tipos : [],
      },
      formulariosTecnicos,
      registrosPrevencion,
      registrosTecnicos,
      visitas: { TECNICA: visitasTec, PREVENCION: visitasPrev },
      recortado: fpIds.length >= MAX_REGISTROS_PAQUETE || borradorIds.length >= MAX_REGISTROS_PAQUETE,
    }
  },
}

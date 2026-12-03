import type { AreaProgramacion, EstadoObra, NivelAcceso } from '@prisma/client'
import type { AlcanceObras } from '../../../shared/obra-alcance.js'
import { dashboardRepository, type EstadoRegistro } from './dashboard.repository.js'
import { ForbiddenError, NotFoundError } from '../../../shared/errors.js'
import type { EstadoRegistroLote, FormularioLoteDTO, LoteFilaDTO, LotesObraDTO, RegistrosMensualesDTO } from './dashboard.types.js'
import type {
  AgendaItemDTO,
  AreaResumenDTO,
  CategoriaConteoDTO,
  DashboardDTO,
  EstadosRegistroDTO,
  ObraResumenDTO,
} from './dashboard.types.js'

const TZ_OBRA = 'America/Santiago'
const fmtDia = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_OBRA, year: 'numeric', month: '2-digit', day: '2-digit' })

/** Fecha @db.Date (UTC medianoche) → 'YYYY-MM-DD'. */
const dia = (d: Date) => d.toISOString().slice(0, 10)

function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return dia(d)
}

export interface ContextoDashboard {
  alcance: AlcanceObras
  permisos: Record<string, NivelAcceso>
}

/** ≥ LECTURA en alguna de las funciones (esAdmin siempre). */
function puede(ctx: ContextoDashboard, codigos: string[]): boolean {
  if (ctx.alcance.esAdmin) return true
  return codigos.some((c) => (ctx.permisos[c] ?? 'SIN_ACCESO') !== 'SIN_ACCESO')
}

type Catalogo = Array<{ id: number; codigo: string; nombre: string; activo: boolean }>

/**
 * Arma el conteo por categoría de catálogo. Incluye las activas aunque estén en 0
 * y las inactivas solo si tienen hallazgos (histórico).
 */
function porCategoria(catalogo: Catalogo, conteo: Map<number | null, number>, sinTipo = false): CategoriaConteoDTO[] {
  const out: CategoriaConteoDTO[] = catalogo
    .filter((c) => c.activo || (conteo.get(c.id) ?? 0) > 0)
    .map((c) => ({ id: c.id, codigo: c.codigo, nombre: c.nombre, n: conteo.get(c.id) ?? 0 }))
  const nulos = conteo.get(null) ?? 0
  if (sinTipo && nulos > 0) out.push({ id: null, codigo: 'SIN_TIPO', nombre: 'Sin tipo', n: nulos })
  return out
}

const vacios = (): EstadosRegistroDTO => ({ completados: 0, objetados: 0, enProceso: 0, vencidos: 0, noIniciados: 0, total: 0 })

function sumar(e: EstadosRegistroDTO, estado: EstadoRegistro, n = 1) {
  if (estado === 'COMPLETADO') e.completados += n
  else if (estado === 'OBJETADO') e.objetados += n
  else if (estado === 'EN_PROCESO') e.enProceso += n
  else if (estado === 'VENCIDO') e.vencidos += n
  else e.noIniciados += n
  e.total += n
}

type ProgramadoTec = Awaited<ReturnType<typeof dashboardRepository.programadosTecnica>>[number]
type RegistroTec = Awaited<ReturnType<typeof dashboardRepository.registrosTecnica>>[number]

/** Estado de un registro técnico: cerrado con No cumple = OBJETADO. */
const estadoCerrado = (r: { respuestas: unknown[] }): EstadoRegistro => (r.respuestas.length ? 'OBJETADO' : 'COMPLETADO')
const fmtMes = (d: Date) => fmtDia.format(d).slice(0, 7)

/** Unidad de conteo de Técnica: un formulario agendado o un registro directo sin agendamiento. */
interface ItemTecnica {
  obraId: number
  estado: EstadoRegistro
  /** Mes 'YYYY-MM': el del registro si tiene; si no, el del término del plazo. */
  mes: string
}

/**
 * Estado de los registros técnicos. El registro técnico es de aplicación directa (no
 * queda enlazado al agendamiento), así que se cruza por obra + formulario: a cada
 * formulario agendado le toca el primer registro libre hecho dentro de su ventana
 * (día de Santiago); si no hay, el primero hecho después del término (cumplido con
 * atraso). Los registros que no calzan con ningún agendamiento cuentan por sí solos
 * (CERRADO = completado u objetado, BORRADOR = en proceso).
 */
function itemsTecnica(programados: ProgramadoTec[], registros: RegistroTec[], hoy: string): ItemTecnica[] {
  const grupos = new Map<string, { progs: Array<{ obraId: number; ini: string; fin: string }>; regs: Array<RegistroTec & { dia: string; usado: boolean }> }>()
  const grupo = (obraId: number, formularioId: number) => {
    const k = `${obraId}:${formularioId}`
    let g = grupos.get(k)
    if (!g) grupos.set(k, (g = { progs: [], regs: [] }))
    return g
  }
  for (const p of programados) {
    const ini = dia(p.fechaInicio ?? p.programacion.fecha)
    const fin = dia(p.fechaTermino ?? p.fechaInicio ?? p.programacion.fecha)
    grupo(p.programacion.obraId, p.formulario.familiaId ?? p.formularioId).progs.push({ obraId: p.programacion.obraId, ini, fin })
  }
  for (const r of registros) grupo(r.obraId, r.formulario.familiaId ?? r.formularioId).regs.push({ ...r, dia: fmtDia.format(r.fechaHora), usado: false })

  const items: ItemTecnica[] = []
  for (const g of grupos.values()) {
    g.progs.sort((a, b) => a.ini.localeCompare(b.ini) || a.fin.localeCompare(b.fin))
    g.regs.sort((a, b) => a.fechaHora.getTime() - b.fechaHora.getTime() || a.id - b.id)
    const asignado = new Array<RegistroTec | undefined>(g.progs.length)
    // 1ª pasada: dentro de la ventana. 2ª: después del término (atrasado).
    g.progs.forEach((p, i) => {
      const r = g.regs.find((x) => !x.usado && x.dia >= p.ini && x.dia <= p.fin)
      if (r) {
        r.usado = true
        asignado[i] = r
      }
    })
    g.progs.forEach((p, i) => {
      if (asignado[i]) return
      const r = g.regs.find((x) => !x.usado && x.dia > p.fin)
      if (r) {
        r.usado = true
        asignado[i] = r
      }
    })
    g.progs.forEach((p, i) => {
      const r = asignado[i]
      const estado: EstadoRegistro =
        r?.estado === 'CERRADO' ? estadoCerrado(r) : p.fin < hoy ? 'VENCIDO' : r ? 'EN_PROCESO' : 'NO_INICIADO'
      items.push({ obraId: p.obraId, estado, mes: r ? fmtMes(r.fechaHora) : p.fin.slice(0, 7) })
    })
    for (const r of g.regs) {
      if (!r.usado) items.push({ obraId: r.obraId, estado: r.estado === 'CERRADO' ? estadoCerrado(r) : 'EN_PROCESO', mes: fmtMes(r.fechaHora) })
    }
  }
  return items
}

/** Estados de Técnica por obra. */
function estadosTecnica(programados: ProgramadoTec[], registros: RegistroTec[], hoy: string) {
  const porObra = new Map<number, EstadosRegistroDTO>()
  for (const it of itemsTecnica(programados, registros, hoy)) {
    let e = porObra.get(it.obraId)
    if (!e) porObra.set(it.obraId, (e = vacios()))
    sumar(e, it.estado)
  }
  return porObra
}

/** Orden de peor a mejor del detalle por lote (§5.3): objetados, vencidos, no iniciados. */
function compararLotes(a: LoteFilaDTO & { orden: number }, b: LoteFilaDTO & { orden: number }) {
  if (!a.unidad !== !b.unidad) return a.unidad ? -1 : 1 // "Sin lote" al final
  return b.objetados - a.objetados || b.vencidos - a.vencidos || b.noIniciados - a.noIniciados || a.orden - b.orden
}

/** Total sumando las obras. */
function totalDe(porObra: Map<number, EstadosRegistroDTO>): EstadosRegistroDTO {
  const t = vacios()
  for (const e of porObra.values()) {
    t.completados += e.completados
    t.objetados += e.objetados
    t.enProceso += e.enProceso
    t.vencidos += e.vencidos
    t.noIniciados += e.noIniciados
    t.total += e.total
  }
  return t
}

/** Dashboard (Panel de obras y resumen): visibilidad por obra (acceso) y por área (perfil). */
export const dashboardService = {
  async obtener(ctx: ContextoDashboard, dias: number): Promise<DashboardDTO> {
    const verTecnica = puede(ctx, ['TEC_INSPECCION'])
    const verPrevencion = puede(ctx, ['PREV_INSPECCION'])
    const areasAgenda: AreaProgramacion[] = []
    if (puede(ctx, ['PREV_REGISTROS', 'PREV_PROGRAMACION'])) areasAgenda.push('PREVENCION')
    if (puede(ctx, ['TEC_REGISTROS', 'TEC_PROGRAMACION'])) areasAgenda.push('TECNICA')
    const registrar: AreaProgramacion[] = []
    if (puede(ctx, ['PREV_REGISTROS'])) registrar.push('PREVENCION')
    if (puede(ctx, ['TEC_REGISTROS'])) registrar.push('TECNICA')
    const regPrev = puede(ctx, ['PREV_REGISTROS', 'PREV_PROGRAMACION'])
    const regTec = puede(ctx, ['TEC_REGISTROS', 'TEC_PROGRAMACION'])

    const hoy = fmtDia.format(new Date())
    const limite = sumarDias(hoy, dias)

    const obras = await dashboardRepository.obrasVisibles(ctx.alcance)
    const ids = obras.map((o) => o.id)

    const [visTec, visPrev, hallTec, hallPrev, tipos, niveles, agendaRows, regPrevRows, progTec, regsTec] = await Promise.all([
      verTecnica ? dashboardRepository.visitasTecnicasPorObra(ids) : [],
      verPrevencion ? dashboardRepository.visitasPrevencionPorObra(ids) : [],
      verTecnica ? dashboardRepository.hallazgosTecnicosPorObraTipo(ids) : [],
      verPrevencion ? dashboardRepository.hallazgosPrevencionPorObraNivel(ids) : [],
      verTecnica ? dashboardRepository.tiposHallazgo() : [],
      verPrevencion ? dashboardRepository.nivelesRiesgo() : [],
      dashboardRepository.agendaDelUsuario(ctx.alcance.usuarioId, ids, areasAgenda, new Date(`${limite}T00:00:00Z`)),
      regPrev ? dashboardRepository.registrosPrevencionPorObraEstado(ids, hoy) : [],
      regTec ? dashboardRepository.programadosTecnica(ids) : [],
      regTec ? dashboardRepository.registrosTecnica(ids) : [],
    ])

    // ─── Registros por estado ───────────────────────────────────────────────
    const regPrevObra = new Map<number, EstadosRegistroDTO>()
    for (const r of regPrevRows) {
      const e = regPrevObra.get(r.obraId) ?? vacios()
      sumar(e, r.estado, r.n)
      regPrevObra.set(r.obraId, e)
    }
    const regTecObra = regTec ? estadosTecnica(progTec, regsTec, hoy) : new Map<number, EstadosRegistroDTO>()

    // ─── Conteos por obra ───────────────────────────────────────────────────
    const visTecObra = new Map(visTec.map((r) => [r.obraId, r._count._all]))
    const visPrevObra = new Map(visPrev.map((r) => [r.obraId, r._count._all]))
    const hallTecObra = new Map<number, Map<number | null, number>>()
    const hallTecTotal = new Map<number | null, number>()
    for (const r of hallTec) {
      const m = hallTecObra.get(r.obraId) ?? new Map<number | null, number>()
      m.set(r.tipoId, (m.get(r.tipoId) ?? 0) + r.n)
      hallTecObra.set(r.obraId, m)
      hallTecTotal.set(r.tipoId, (hallTecTotal.get(r.tipoId) ?? 0) + r.n)
    }
    const hallPrevObra = new Map<number, Map<number | null, number>>()
    const hallPrevTotal = new Map<number | null, number>()
    for (const r of hallPrev) {
      const m = hallPrevObra.get(r.obraId) ?? new Map<number | null, number>()
      m.set(r.nivelId, (m.get(r.nivelId) ?? 0) + r.n)
      hallPrevObra.set(r.obraId, m)
      hallPrevTotal.set(r.nivelId, (hallPrevTotal.get(r.nivelId) ?? 0) + r.n)
    }

    const resumenTec = (visitas: number, conteo: Map<number | null, number>): AreaResumenDTO => ({
      visitas,
      hallazgos: porCategoria(tipos, conteo, true),
    })
    const resumenPrev = (visitas: number, conteo: Map<number | null, number>): AreaResumenDTO => ({
      visitas,
      hallazgos: porCategoria(niveles, conteo),
    })

    const porEstado: Record<EstadoObra, number> = { SIN_INICIAR: 0, EN_EJECUCION: 0, SUSPENDIDA: 0, TERMINADA: 0 }
    for (const o of obras) porEstado[o.estado]++

    const porObra: ObraResumenDTO[] = obras.map((o) => ({
      id: o.id,
      codigo: o.codigo,
      nombre: o.nombre,
      estado: o.estado,
      tecnica: verTecnica ? resumenTec(visTecObra.get(o.id) ?? 0, hallTecObra.get(o.id) ?? new Map()) : null,
      prevencion: verPrevencion ? resumenPrev(visPrevObra.get(o.id) ?? 0, hallPrevObra.get(o.id) ?? new Map()) : null,
      registros: {
        tecnica: regTec ? (regTecObra.get(o.id) ?? vacios()) : null,
        prevencion: regPrev ? (regPrevObra.get(o.id) ?? vacios()) : null,
      },
    }))

    // ─── Agenda ─────────────────────────────────────────────────────────────
    // Prevención: vence el mismo día agendado y se cumple al CERRAR su registro.
    // Técnica: ventana inicio–término; su cumplimiento aún no se registra contra la
    // programación (programacion-prevencion.md v0.2 — diferido), así que no se
    // marca como atrasada: sale mientras la ventana siga vigente.
    const atrasadas: AgendaItemDTO[] = []
    const proximas: AgendaItemDTO[] = []
    for (const r of agendaRows) {
      const tec = r.programacion.area === 'TECNICA'
      const fecha = tec && r.fechaInicio ? dia(r.fechaInicio) : dia(r.programacion.fecha)
      const vence = tec && r.fechaTermino ? dia(r.fechaTermino) : dia(r.programacion.fecha)
      const item: AgendaItemDTO = {
        id: r.id,
        area: r.programacion.area,
        fecha,
        vence,
        enBorrador: r.respuesta?.estado === 'BORRADOR',
        obra: r.programacion.obra,
        formulario: r.formulario,
      }
      if (vence < hoy) {
        if (!tec) atrasadas.push(item)
      } else if (fecha <= limite) {
        proximas.push(item)
      }
    }
    const porFecha = (a: AgendaItemDTO, b: AgendaItemDTO) => a.fecha.localeCompare(b.fecha) || a.id - b.id
    atrasadas.sort(porFecha)
    proximas.sort(porFecha)

    return {
      hoy,
      permisos: {
        tecnica: verTecnica,
        prevencion: verPrevencion,
        agenda: areasAgenda,
        registrar,
        registros: [...(regPrev ? (['PREVENCION'] as const) : []), ...(regTec ? (['TECNICA'] as const) : [])],
      },
      obras: { total: obras.length, porEstado },
      tecnica: verTecnica
        ? resumenTec(
            visTec.reduce((s, r) => s + r._count._all, 0),
            hallTecTotal
          )
        : null,
      prevencion: verPrevencion
        ? resumenPrev(
            visPrev.reduce((s, r) => s + r._count._all, 0),
            hallPrevTotal
          )
        : null,
      registros: {
        tecnica: regTec ? totalDe(regTecObra) : null,
        prevencion: regPrev ? totalDe(regPrevObra) : null,
      },
      porObra,
      agenda: { dias, atrasadas, proximas },
    }
  },

  /**
   * Registros por mes (Docs/objetados-y-lotes.md §5.2), con la misma unidad que la dona:
   * Técnica total/completados/objetados/vencidos; Prevención total/vencidos. Filtrable
   * por una obra visible (si no, 404).
   */
  async registrosMensuales(ctx: ContextoDashboard, meses: number, obraId?: number): Promise<RegistrosMensualesDTO> {
    const visibles = (await dashboardRepository.obrasVisibles(ctx.alcance)).map((o) => o.id)
    if (obraId !== undefined && !visibles.includes(obraId)) throw new NotFoundError('Obra', String(obraId))
    const ids = obraId !== undefined ? [obraId] : visibles

    const hoy = fmtDia.format(new Date())
    const [anio, mes] = hoy.split('-').map(Number)
    const lista: string[] = []
    for (let i = meses - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(anio, mes - 1 - i, 1))
      lista.push(d.toISOString().slice(0, 7))
    }
    const desde = new Date(`${lista[0]}-01T00:00:00Z`)
    const idx = new Map(lista.map((m, i) => [m, i]))
    const ceros = () => lista.map(() => 0)

    const regTec = puede(ctx, ['TEC_REGISTROS', 'TEC_PROGRAMACION'])
    const regPrev = puede(ctx, ['PREV_REGISTROS', 'PREV_PROGRAMACION'])
    const [progTec, regsTec, prevRows] = await Promise.all([
      regTec ? dashboardRepository.programadosTecnica(ids) : [],
      regTec ? dashboardRepository.registrosTecnica(ids) : [],
      regPrev ? dashboardRepository.registrosPrevencionPorMesEstado(ids, hoy, desde) : [],
    ])

    let tecnica: RegistrosMensualesDTO['tecnica'] = null
    if (regTec) {
      tecnica = { total: ceros(), completados: ceros(), objetados: ceros(), vencidos: ceros() }
      for (const it of itemsTecnica(progTec, regsTec, hoy)) {
        const i = idx.get(it.mes)
        if (i === undefined) continue
        tecnica.total[i]++
        if (it.estado === 'COMPLETADO') tecnica.completados[i]++
        else if (it.estado === 'OBJETADO') tecnica.objetados[i]++
        else if (it.estado === 'VENCIDO') tecnica.vencidos[i]++
      }
    }
    let prevencion: RegistrosMensualesDTO['prevencion'] = null
    if (regPrev) {
      prevencion = { total: ceros(), vencidos: ceros() }
      for (const r of prevRows) {
        const i = idx.get(r.mes)
        if (i === undefined) continue
        prevencion.total[i] += r.n
        if (r.estado === 'VENCIDO') prevencion.vencidos[i] += r.n
      }
    }
    return { obraId: obraId ?? null, meses: lista, tecnica, prevencion }
  },

  /**
   * Detalle por lote de una obra visible (Docs/objetados-y-lotes.md §5.3). Unidad de
   * conteo: formulario × unidad de lote. Requiere ver los registros técnicos.
   */
  async lotesDeObra(ctx: ContextoDashboard, obraId: number): Promise<LotesObraDTO> {
    if (!puede(ctx, ['TEC_REGISTROS', 'TEC_PROGRAMACION'])) throw new ForbiddenError('No tienes acceso a los registros técnicos.')
    const visibles = (await dashboardRepository.obrasVisibles(ctx.alcance)).map((o) => o.id)
    const obra = visibles.includes(obraId) ? await dashboardRepository.obra(obraId) : null
    if (!obra) throw new NotFoundError('Obra', String(obraId))
    const hoy = fmtDia.format(new Date())

    const [unidades, programados, registros] = await Promise.all([
      dashboardRepository.unidadesDeObra(obraId),
      dashboardRepository.programadosTecnica([obraId]),
      dashboardRepository.registrosTecnicosConLote(obraId),
    ])
    const aplicables = await dashboardRepository.formulariosPorTipoLote([...new Set(unidades.map((u) => u.tipoLoteId))])

    type Form = { id: number; codigo: string; nombre: string; familiaId: number | null }
    // Familia de versiones (formularios-dinamicos.md §15): un registro de una versión
    // anterior cuenta para el formulario aunque hoy esté vigente otra.
    const fam = (f: { id: number; familiaId: number | null }) => f.familiaId ?? f.id
    const formsPorTipo = new Map<number, Map<number, Form>>()
    for (const t of aplicables) {
      const m = formsPorTipo.get(t.tipoLoteId) ?? new Map<number, Form>()
      for (const pf of t.procedimiento.formularios) m.set(fam(pf.formulario), pf.formulario)
      formsPorTipo.set(t.tipoLoteId, m)
    }
    // Plazo vencido de un formulario en la obra: estaba agendado y todas sus ventanas terminaron.
    const finPorForm = new Map<number, string>()
    for (const p of programados) {
      const fin = dia(p.fechaTermino ?? p.fechaInicio ?? p.programacion.fecha)
      const k = p.formulario.familiaId ?? p.formularioId
      if ((finPorForm.get(k) ?? '') < fin) finPorForm.set(k, fin)
    }
    const vencido = (formularioId: number) => {
      const fin = finPorForm.get(formularioId)
      return fin !== undefined && fin < hoy
    }

    // Registro más reciente por unidad × formulario (los registros vienen en orden de fecha).
    type Reg = (typeof registros)[number]
    const porUnidad = new Map<number | null, Map<number, Reg>>()
    for (const r of registros) {
      const unidadId = r.respuestas.find((x) => x.valorLoteUnidadId !== null)?.valorLoteUnidadId ?? null
      const m = porUnidad.get(unidadId) ?? new Map<number, Reg>()
      m.set(fam(r.formulario), r)
      porUnidad.set(unidadId, m)
    }
    const estadoRegistro = (r: Reg): EstadoRegistroLote =>
      r.estado === 'CERRADO'
        ? r.respuestas.some((x) => x.valorCheckbox === 'NO_CUMPLE') ? 'OBJETADO' : 'COMPLETADO'
        : vencido(fam(r.formulario)) ? 'VENCIDO' : 'EN_PROCESO'

    const fila = (unidad: LoteFilaDTO['unidad'], forms: Map<number, Form>, regs: Map<number, Reg>, orden: number) => {
      const todos = new Map(forms)
      // La versión vigente (procedimientos) se muestra salvo que el registro sea de otra.
      for (const [k, r] of regs) todos.set(k, r.formulario)
      const formularios: FormularioLoteDTO[] = [...todos.values()]
        .sort((a, b) => a.codigo.localeCompare(b.codigo))
        .map((f) => {
          const r = regs.get(fam(f))
          return {
            formulario: { id: f.id, codigo: f.codigo, nombre: f.nombre },
            estado: r ? estadoRegistro(r) : vencido(fam(f)) ? 'VENCIDO' : 'NO_INICIADO',
            registroId: r?.id ?? null,
            fecha: r ? fmtDia.format(r.fechaHora) : null,
            cerrado: r?.estado === 'CERRADO',
          }
        })
      const n = (e: EstadoRegistroLote) => formularios.filter((f) => f.estado === e).length
      return {
        unidad,
        completados: n('COMPLETADO'),
        objetados: n('OBJETADO'),
        enProceso: n('EN_PROCESO'),
        vencidos: n('VENCIDO'),
        noIniciados: n('NO_INICIADO'),
        formularios,
        orden,
      }
    }

    const filas = unidades.map((u, i) =>
      fila(
        { id: u.id, descripcion: u.descripcion, tipoLote: u.tipoLote.nombre },
        formsPorTipo.get(u.tipoLoteId) ?? new Map(),
        porUnidad.get(u.id) ?? new Map(),
        i
      )
    )
    // Registros sin unidad (o de unidades ya eliminadas): fila "Sin lote". Sin unidad no se
    // sabe si dos registros del mismo formulario son la misma aplicación: cuenta cada uno.
    const vivas = new Set(unidades.map((u) => u.id))
    const sueltos = registros.filter((r) => {
      const u = r.respuestas.find((x) => x.valorLoteUnidadId !== null)?.valorLoteUnidadId ?? null
      return u === null || !vivas.has(u)
    })
    if (sueltos.length) {
      const formularios: FormularioLoteDTO[] = sueltos
        .map((r) => ({ formulario: { id: r.formulario.id, codigo: r.formulario.codigo, nombre: r.formulario.nombre }, estado: estadoRegistro(r), registroId: r.id, fecha: fmtDia.format(r.fechaHora), cerrado: r.estado === 'CERRADO' }))
        .sort((a, b) => a.formulario.codigo.localeCompare(b.formulario.codigo) || b.registroId - a.registroId)
      const n = (e: EstadoRegistroLote) => formularios.filter((f) => f.estado === e).length
      filas.push({
        unidad: null,
        completados: n('COMPLETADO'),
        objetados: n('OBJETADO'),
        enProceso: n('EN_PROCESO'),
        vencidos: n('VENCIDO'),
        noIniciados: 0,
        formularios,
        orden: filas.length,
      })
    }

    filas.sort(compararLotes)
    return { obra, hoy, lotes: filas.map(({ orden: _orden, ...f }) => f) }
  },
}

import type { AreaProgramacion, FuncionArea, NivelAcceso, PlataformaPush } from '@prisma/client'
import { logger } from '../../../lib/logger.js'
import { BusinessError } from '../../../shared/errors.js'
import { enviarExpo, TOKEN_EXPO_RE, type MensajePush } from './push.expo.js'
import { pushRepository } from './push.repository.js'

/**
 * Notificaciones push de la app móvil (Docs/app-movil.md §7 / §10):
 *  (a) recordatorio diario de agenda: formularios agendados a tu nombre para hoy y mañana;
 *  (b) en el mismo recordatorio, los registros de Prevención atrasados;
 *  (c) a los titulares de la obra al finalizar una visita o cerrar un registro
 *      (mismo criterio que las alertas por correo), excepto a quien la cerró.
 */

const TZ_OBRA = 'America/Santiago'
const fmtDia = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_OBRA, year: 'numeric', month: '2-digit', day: '2-digit' })
const dia = (d: Date) => d.toISOString().slice(0, 10)
function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return dia(d)
}

const AREA_TXT: Record<AreaProgramacion, string> = { TECNICA: 'técnica', PREVENCION: 'de prevención' }
// Funciones que habilitan la agenda de cada área (igual que el Dashboard).
const FUNCIONES_AGENDA: Record<AreaProgramacion, string[]> = {
  PREVENCION: ['PREV_REGISTROS', 'PREV_PROGRAMACION'],
  TECNICA: ['TEC_REGISTROS', 'TEC_PROGRAMACION'],
}

type Perfil = {
  areaPrevencion: boolean
  areaTecnica: boolean
  permisos: Array<{ nivel: NivelAcceso; funcion: { codigo: string; area: FuncionArea } }>
} | null

function verAgenda(esAdmin: boolean, perfil: Perfil, area: AreaProgramacion): boolean {
  if (esAdmin) return true
  if (!perfil) return false
  if (area === 'PREVENCION' && !perfil.areaPrevencion) return false
  if (area === 'TECNICA' && !perfil.areaTecnica) return false
  return perfil.permisos.some((p) => FUNCIONES_AGENDA[area].includes(p.funcion.codigo) && p.nivel !== 'SIN_ACCESO')
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

async function enviarAUsuarios(usuarioIds: string[], contenido: Omit<MensajePush, 'to'>) {
  const tokens = await pushRepository.tokensDe(usuarioIds)
  if (!tokens.length) return { enviados: 0 }
  const r = await enviarExpo(tokens.map((t) => ({ ...contenido, to: t.token })))
  await pushRepository.desactivarTokens(r.tokensInvalidos)
  if (r.errores) logger.warn({ errores: r.errores, invalidos: r.tokensInvalidos.length }, 'push: tickets con error')
  return { enviados: r.enviados }
}

export const pushService = {
  async registrarDispositivo(usuarioId: string, token: string, plataforma: PlataformaPush) {
    if (!TOKEN_EXPO_RE.test(token)) {
      throw new BusinessError('TOKEN_PUSH_INVALIDO', 'El token de notificaciones no es válido.', 422)
    }
    return pushRepository.registrar(usuarioId, token, plataforma)
  },

  async quitarDispositivo(usuarioId: string, token: string) {
    await pushRepository.quitar(usuarioId, token)
  },

  /** (c) Visita finalizada → titulares de la obra. */
  async avisarVisitaFinalizada(area: AreaProgramacion, visitaId: number, actorId: string) {
    const v = await pushRepository.visitaParaAviso(area, visitaId)
    if (!v) return
    const destinatarios = (await pushRepository.titularesDeObra(v.obra.id)).filter((id) => id !== actorId)
    if (!destinatarios.length) return
    await enviarAUsuarios(destinatarios, {
      title: `Visita ${AREA_TXT[area]} finalizada`,
      body: `${v.obra.nombre} · ${v.usuario.nombre} · ${plural(v._count.hallazgos, 'registro', 'registros')}`,
      data: { url: `/visita/${area}/${v.id}` },
    })
  },

  /** (c) Registro de formulario cerrado → titulares de la obra. */
  async avisarRegistroCerrado(
    area: AreaProgramacion,
    ref: { respuestaId: number } | { formularioProgramadoId: number },
    actorId: string
  ) {
    const r = await pushRepository.respuestaParaAviso(
      'respuestaId' in ref ? { id: ref.respuestaId } : { formularioProgramadoId: ref.formularioProgramadoId }
    )
    if (!r) return
    const destinatarios = (await pushRepository.titularesDeObra(r.obra.id)).filter((id) => id !== actorId)
    if (!destinatarios.length) return
    const actor = (await pushRepository.nombreUsuario(actorId)) ?? 'Un usuario'
    // En la app, Prevención abre el registro por el formulario agendado; Técnica por la respuesta.
    const idRuta = area === 'PREVENCION' ? r.formularioProgramadoId : r.id
    await enviarAUsuarios(destinatarios, {
      title: `Registro ${AREA_TXT[area]} cerrado`,
      body: `${r.formulario.codigo} ${r.formulario.nombre} · ${r.obra.nombre} · ${actor}`,
      data: idRuta ? { url: `/registro/${area}/${idRuta}` } : {},
    })
  },

  /**
   * (a)+(b) Recordatorio diario: un solo aviso por usuario con lo de hoy, mañana y
   * lo atrasado. Mismo criterio que "Mi agenda": Prevención vence el día agendado;
   * Técnica es una ventana inicio–término y no se marca atrasada (aviso al iniciar y
   * el día que vence).
   */
  async recordatorioAgenda(ahora = new Date()) {
    const hoy = fmtDia.format(ahora)
    const manana = sumarDias(hoy, 1)
    const filas = await pushRepository.agendaPendiente(new Date(`${manana}T00:00:00Z`))

    const usuarios = await pushRepository.usuariosParaAgenda([
      ...new Set(filas.map((f) => f.programacion.usuarioId).filter((x): x is string => !!x)),
    ])
    const porId = new Map(usuarios.map((u) => [u.id, u]))

    type Resumen = { hoy: string[]; manana: string[]; atrasados: number }
    const resumen = new Map<string, Resumen>()
    for (const f of filas) {
      const u = f.programacion.usuarioId ? porId.get(f.programacion.usuarioId) : undefined
      if (!u) continue
      const area = f.programacion.area
      if (!u.esAdmin && !u.obras.some((o) => o.obraId === f.programacion.obra.id)) continue
      if (!verAgenda(u.esAdmin, u.perfil, area)) continue

      const tec = area === 'TECNICA'
      const inicio = tec && f.fechaInicio ? dia(f.fechaInicio) : dia(f.programacion.fecha)
      const vence = tec && f.fechaTermino ? dia(f.fechaTermino) : dia(f.programacion.fecha)
      const item = `${f.formulario.codigo} en ${f.programacion.obra.nombre}`
      const r = resumen.get(u.id) ?? { hoy: [], manana: [], atrasados: 0 }
      if (inicio === hoy || (tec && vence === hoy && inicio < hoy)) r.hoy.push(item)
      else if (inicio === manana) r.manana.push(item)
      else if (!tec && vence < hoy) r.atrasados++
      else continue
      resumen.set(u.id, r)
    }

    let enviados = 0
    for (const [usuarioId, r] of resumen) {
      const partes: string[] = []
      if (r.hoy.length) partes.push(r.hoy.length === 1 ? `Hoy: ${r.hoy[0]}` : `Hoy: ${plural(r.hoy.length, 'formulario', 'formularios')}`)
      if (r.manana.length) {
        partes.push(r.manana.length === 1 ? `Mañana: ${r.manana[0]}` : `Mañana: ${plural(r.manana.length, 'formulario', 'formularios')}`)
      }
      if (r.atrasados) partes.push(`Atrasados: ${r.atrasados}`)
      try {
        const res = await enviarAUsuarios([usuarioId], {
          title: r.hoy.length ? 'Tienes formularios agendados hoy' : r.atrasados ? 'Tienes registros atrasados' : 'Agenda de mañana',
          body: partes.join(' · '),
          data: { url: '/' },
        })
        enviados += res.enviados
      } catch (err) {
        logger.error({ err, usuarioId }, 'push: falló el recordatorio de agenda')
      }
    }
    return { usuarios: resumen.size, enviados }
  },
}

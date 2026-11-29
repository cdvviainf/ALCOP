import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test', PUSH_ENABLED: false } }))
vi.mock('../src/lib/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../src/modules/alertas/push/push.expo.js', () => ({
  TOKEN_EXPO_RE: /^Expo(nent)?PushToken\[[^\]]+\]$/,
  enviarExpo: vi.fn(async (m: unknown[]) => ({ enviados: m.length, errores: 0, tokensInvalidos: [] })),
}))
vi.mock('../src/modules/alertas/push/push.repository.js', () => ({
  pushRepository: {
    agendaPendiente: vi.fn(),
    usuariosParaAgenda: vi.fn(),
    tokensDe: vi.fn(async (ids: string[]) => ids.map((u) => ({ usuarioId: u, token: `ExponentPushToken[${u}]` }))),
    desactivarTokens: vi.fn(),
    titularesDeObra: vi.fn(),
    visitaParaAviso: vi.fn(),
    nombreUsuario: vi.fn(),
  },
}))

const { pushService } = await import('../src/modules/alertas/push/push.service.js')
const { pushRepository } = await import('../src/modules/alertas/push/push.repository.js')
const { enviarExpo } = await import('../src/modules/alertas/push/push.expo.js')
const repo = vi.mocked(pushRepository)

const D = (s: string) => new Date(`${s}T00:00:00Z`)
const fila = (id: number, area: 'PREVENCION' | 'TECNICA', fecha: string, usuarioId = 'u1', ini?: string, fin?: string) => ({
  id,
  fechaInicio: ini ? D(ini) : null,
  fechaTermino: fin ? D(fin) : null,
  formulario: { codigo: `F${id}`, nombre: `Form ${id}` },
  programacion: { area, fecha: D(fecha), usuarioId, obra: { id: 10, nombre: 'Obra A' } },
})
const perfilPrev = {
  areaPrevencion: true,
  areaTecnica: false,
  permisos: [{ nivel: 'TOTAL', funcion: { codigo: 'PREV_REGISTROS', area: 'PREVENCION' } }],
}
// 28-11-2026 12:00 UTC = 09:00 en Santiago
const AHORA = new Date('2026-11-28T12:00:00Z')

beforeEach(() => vi.clearAllMocks())

describe('recordatorioAgenda', () => {
  it('agrupa hoy, mañana y atrasados en un solo aviso por usuario', async () => {
    repo.agendaPendiente.mockResolvedValue([
      fila(1, 'PREVENCION', '2026-11-28'),
      fila(2, 'PREVENCION', '2026-11-29'),
      fila(3, 'PREVENCION', '2026-11-20'),
      fila(4, 'PREVENCION', '2026-11-25'),
    ] as never)
    repo.usuariosParaAgenda.mockResolvedValue([{ id: 'u1', esAdmin: false, obras: [{ obraId: 10 }], perfil: perfilPrev }] as never)

    const r = await pushService.recordatorioAgenda(AHORA)

    expect(r).toEqual({ usuarios: 1, enviados: 1 })
    const [msgs] = vi.mocked(enviarExpo).mock.calls[0]
    expect(msgs).toHaveLength(1)
    expect(msgs[0].title).toBe('Tienes formularios agendados hoy')
    expect(msgs[0].body).toBe('Hoy: F1 en Obra A · Mañana: F2 en Obra A · Atrasados: 2')
  })

  it('omite obras sin acceso y áreas sin permiso', async () => {
    repo.agendaPendiente.mockResolvedValue([fila(1, 'PREVENCION', '2026-11-28'), fila(2, 'TECNICA', '2026-11-28')] as never)
    repo.usuariosParaAgenda.mockResolvedValue([{ id: 'u1', esAdmin: false, obras: [], perfil: perfilPrev }] as never)
    expect(await pushService.recordatorioAgenda(AHORA)).toEqual({ usuarios: 0, enviados: 0 })
    expect(enviarExpo).not.toHaveBeenCalled()
  })

  it('Técnica: avisa al iniciar y el día que vence, nunca como atrasada', async () => {
    repo.agendaPendiente.mockResolvedValue([
      fila(1, 'TECNICA', '2026-11-20', 'u1', '2026-11-20', '2026-11-28'), // vence hoy
      fila(2, 'TECNICA', '2026-11-20', 'u1', '2026-11-20', '2026-11-27'), // venció: no se avisa
      fila(3, 'TECNICA', '2026-11-25', 'u1', '2026-11-25', '2026-12-05'), // en curso: no se avisa
    ] as never)
    repo.usuariosParaAgenda.mockResolvedValue([{ id: 'u1', esAdmin: true, obras: [], perfil: null }] as never)
    await pushService.recordatorioAgenda(AHORA)
    const [msgs] = vi.mocked(enviarExpo).mock.calls[0]
    expect(msgs[0].body).toBe('Hoy: F1 en Obra A')
  })
})

describe('avisarVisitaFinalizada', () => {
  it('notifica a los titulares de la obra excepto a quien finalizó', async () => {
    repo.visitaParaAviso.mockResolvedValue({
      id: 7,
      obra: { id: 10, nombre: 'Obra A' },
      usuario: { nombre: 'Ana' },
      _count: { hallazgos: 3 },
    } as never)
    repo.titularesDeObra.mockResolvedValue(['ana', 'jefe', 'prev'])
    await pushService.avisarVisitaFinalizada('TECNICA', 7, 'ana')
    expect(repo.tokensDe).toHaveBeenCalledWith(['jefe', 'prev'])
    const [msgs] = vi.mocked(enviarExpo).mock.calls[0]
    expect(msgs[0]).toMatchObject({
      title: 'Visita técnica finalizada',
      body: 'Obra A · Ana · 3 registros',
      data: { url: '/visita/TECNICA/7' },
    })
  })
})

describe('registrarDispositivo', () => {
  it('rechaza tokens que no son de Expo', async () => {
    await expect(pushService.registrarDispositivo('u1', 'abc', 'ANDROID')).rejects.toMatchObject({ code: 'TOKEN_PUSH_INVALIDO' })
  })
})

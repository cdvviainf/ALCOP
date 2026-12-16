import { beforeEach, describe, expect, it, vi } from 'vitest'

// Visitas de Prevención: todo hallazgo debe solucionarse (observación + foto opcional).
// Finalizar con pendientes deja la visita NO_CONFORME; al solucionar el último pasa a
// FINALIZADA (Docs/prevencion.md §11).

vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test', IMAGEN_MAX_MB: 1 } }))
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})) },
}))
vi.mock('../src/modules/alertas/push/push.queue.js', () => ({ encolarPush: vi.fn() }))
vi.mock('../src/shared/pdf.js', () => ({ htmlToPdf: vi.fn() }))
vi.mock('../src/shared/imagen.js', () => ({ esImagenValida: vi.fn(), optimizarImagen: vi.fn() }))
vi.mock('../src/modules/nucleo/configuracion/configuracion.service.js', () => ({
  configuracionService: { obtenerCalidadImagen: vi.fn() },
}))
vi.mock('../src/modules/nucleo/obras/obras.service.js', () => ({
  obrasService: { asegurarAcceso: vi.fn() },
}))
vi.mock('../src/modules/prevencion/visitas/visitas.repository.js', () => ({
  visitasRepository: {
    buscarPorId: vi.fn(),
    lock: vi.fn(),
    contarHallazgos: vi.fn(),
    contarHallazgosSinFoto: vi.fn(),
    contarPendientes: vi.fn(),
    finalizar: vi.fn(),
    hallazgoConSolucion: vi.fn(),
    crearSolucion: vi.fn(),
    marcarFinalizada: vi.fn(),
    buscarFotoSolucion: vi.fn(),
  },
}))
vi.mock('../src/shared/operacion-cliente.repository.js', () => ({
  operacionClienteRepository: { fotoEliminada: vi.fn(), registrarFotoEliminada: vi.fn() },
}))

const { visitasService } = await import('../src/modules/prevencion/visitas/visitas.service.js')
const { visitasRepository } = await import('../src/modules/prevencion/visitas/visitas.repository.js')
const { obrasService } = await import('../src/modules/nucleo/obras/obras.service.js')
const { esImagenValida, optimizarImagen } = await import('../src/shared/imagen.js')
const repo = vi.mocked(visitasRepository)
const obras = vi.mocked(obrasService)

const actor = { usuarioId: 'u1', esAdmin: false }
type Estado = 'EN_CURSO' | 'NO_CONFORME' | 'FINALIZADA'

const lockFila = (estado: Estado, actualizadoPor: string | null = 'u1') => ({
  obraId: 7,
  estado,
  horaInicio: '10:00',
  horaTermino: null,
  actualizadoPor,
})

function filaVisita(estado: Estado) {
  return {
    id: 1,
    fecha: new Date('2026-12-01T00:00:00Z'),
    horaInicio: '10:00',
    horaTermino: null,
    estado,
    resumenFinal: null,
    creadoEn: new Date('2026-12-01T21:00:00Z'),
    capturadoEn: null,
    origen: 'WEB' as const,
    obra: { id: 7, codigo: 'OB-7', nombre: 'Obra 7' },
    usuario: { id: 'u1', nombre: 'Ana' },
    hallazgos: [],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  obras.asegurarAcceso.mockResolvedValue(undefined as never)
  repo.buscarPorId.mockResolvedValue(filaVisita('NO_CONFORME') as never)
})

describe('finalizar visita de prevención', () => {
  beforeEach(() => {
    repo.contarHallazgos.mockResolvedValue(2)
    repo.contarHallazgosSinFoto.mockResolvedValue(0)
  })

  it('con hallazgos sin solución queda NO_CONFORME', async () => {
    repo.lock.mockResolvedValue(lockFila('EN_CURSO'))
    repo.contarPendientes.mockResolvedValue(2)
    repo.finalizar.mockResolvedValue(filaVisita('NO_CONFORME') as never)

    await visitasService.finalizar(1, { resumenFinal: null }, actor)

    expect(repo.finalizar).toHaveBeenCalledWith(1, 'NO_CONFORME', null, 'u1', expect.anything(), undefined)
  })

  it('reintentar la finalización de una visita NO_CONFORME de su autor es idempotente', async () => {
    repo.lock.mockResolvedValue(lockFila('NO_CONFORME', 'u1'))

    const v = await visitasService.finalizar(1, { resumenFinal: null }, actor)

    expect(v.estado).toBe('NO_CONFORME')
    expect(repo.finalizar).not.toHaveBeenCalled()
  })
})

describe('solucionar hallazgo', () => {
  const input = { observacion: 'Se instaló baranda y se verificó en terreno' }

  it('no se puede en una visita en curso', async () => {
    repo.lock.mockResolvedValue(lockFila('EN_CURSO'))
    await expect(visitasService.solucionarHallazgo(1, 10, input, null, null, actor)).rejects.toMatchObject({ statusCode: 409 })
    expect(repo.crearSolucion).not.toHaveBeenCalled()
  })

  it('no se puede en una visita ya finalizada', async () => {
    repo.lock.mockResolvedValue(lockFila('FINALIZADA'))
    await expect(visitasService.solucionarHallazgo(1, 10, input, null, null, actor)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('un hallazgo ya solucionado no se vuelve a solucionar', async () => {
    repo.lock.mockResolvedValue(lockFila('NO_CONFORME'))
    repo.hallazgoConSolucion.mockResolvedValue({ id: 10, visitaId: 1, solucion: { id: 3 } } as never)
    await expect(visitasService.solucionarHallazgo(1, 10, input, null, null, actor)).rejects.toMatchObject({ statusCode: 409 })
    expect(repo.crearSolucion).not.toHaveBeenCalled()
  })

  it('un hallazgo de otra visita es 404', async () => {
    repo.lock.mockResolvedValue(lockFila('NO_CONFORME'))
    repo.hallazgoConSolucion.mockResolvedValue({ id: 10, visitaId: 99, solucion: null } as never)
    await expect(visitasService.solucionarHallazgo(1, 10, input, null, null, actor)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('sin acceso a la obra es 403', async () => {
    repo.lock.mockResolvedValue(lockFila('NO_CONFORME'))
    obras.asegurarAcceso.mockRejectedValue(Object.assign(new Error('Sin acceso'), { statusCode: 403 }))
    await expect(visitasService.solucionarHallazgo(1, 10, input, null, null, actor)).rejects.toMatchObject({ statusCode: 403 })
  })

  it('si quedan pendientes, la visita sigue NO_CONFORME', async () => {
    repo.lock.mockResolvedValue(lockFila('NO_CONFORME'))
    repo.hallazgoConSolucion.mockResolvedValue({ id: 10, visitaId: 1, solucion: null } as never)
    repo.contarPendientes.mockResolvedValue(1)

    await visitasService.solucionarHallazgo(1, 10, input, null, null, actor)

    expect(repo.crearSolucion).toHaveBeenCalledWith(expect.anything(), { hallazgoId: 10, observacion: input.observacion, usuarioId: 'u1' }, null)
    expect(repo.marcarFinalizada).not.toHaveBeenCalled()
  })

  it('al solucionar el último, la visita pasa a FINALIZADA', async () => {
    repo.lock.mockResolvedValue(lockFila('NO_CONFORME'))
    repo.hallazgoConSolucion.mockResolvedValue({ id: 10, visitaId: 1, solucion: null } as never)
    repo.contarPendientes.mockResolvedValue(0)

    await visitasService.solucionarHallazgo(1, 10, input, null, null, actor)

    expect(repo.marcarFinalizada).toHaveBeenCalledWith(1, expect.anything())
  })

  it('guarda la foto de verificación optimizada', async () => {
    repo.lock.mockResolvedValue(lockFila('NO_CONFORME'))
    repo.hallazgoConSolucion.mockResolvedValue({ id: 10, visitaId: 1, solucion: null } as never)
    repo.contarPendientes.mockResolvedValue(0)
    vi.mocked(esImagenValida).mockResolvedValue(true)
    vi.mocked(optimizarImagen).mockResolvedValue({ buffer: Buffer.from('x'), mimetype: 'image/jpeg', tamano: 1, ancho: 10, alto: 10 } as never)

    await visitasService.solucionarHallazgo(1, 10, input, { buffer: Buffer.from('img') }, 'MEDIA', actor)

    expect(repo.crearSolucion).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ mimetype: 'image/jpeg', calidad: 'MEDIA' })
    )
  })

  it('rechaza una foto sobre el límite (413) antes de tocar la BD', async () => {
    const grande = Buffer.alloc(1024 * 1024 + 1)
    await expect(visitasService.solucionarHallazgo(1, 10, input, { buffer: grande }, null, actor)).rejects.toMatchObject({ statusCode: 413 })
    expect(repo.lock).not.toHaveBeenCalled()
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

// "Aplicar formulario técnico" idempotente aunque retome un borrador compartido
// que luego se cierra (Docs/app-movil-offline.md §4.3-2, QA-OFF-API-006).

vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test', IMAGEN_MAX_MB: 25 } }))
vi.mock('../src/lib/prisma.js', () => ({ prisma: { $transaction: vi.fn() } }))
vi.mock('../src/modules/alertas/push/push.queue.js', () => ({ encolarPush: vi.fn() }))
vi.mock('../src/shared/pdf.js', () => ({ htmlToPdf: vi.fn() }))
vi.mock('../src/shared/imagen.js', () => ({ esImagenValida: vi.fn(), optimizarImagen: vi.fn() }))
vi.mock('../src/modules/nucleo/configuracion/configuracion.service.js', () => ({
  configuracionService: { obtenerCalidadImagen: vi.fn() },
}))
vi.mock('../src/modules/nucleo/obras/obras.service.js', () => ({ obrasService: { asegurarAcceso: vi.fn() } }))
vi.mock('../src/modules/tecnica/registros/registros.repository.js', () => ({
  registrosTecnicaRepository: {
    buscarPorClienteId: vi.fn(),
    buscarOperacion: vi.fn(),
    registrarOperacion: vi.fn(),
    obraDeRegistro: vi.fn(),
    obraViva: vi.fn(),
    formularioAplicable: vi.fn(),
    borradorAbierto: vi.fn(),
    crear: vi.fn(),
  },
}))

const { registrosTecnicaService: service } = await import('../src/modules/tecnica/registros/registros.service.js')
const { registrosTecnicaRepository } = await import('../src/modules/tecnica/registros/registros.repository.js')
const { obrasService } = await import('../src/modules/nucleo/obras/obras.service.js')
const repo = vi.mocked(registrosTecnicaRepository)

const UUID = '6b1d0a3e-2c4f-4e8a-9d7b-1f2e3a4b5c6d'
const actor = { usuarioId: 'u1', esAdmin: false }
const input = { obraId: 7, formularioId: 3, clienteId: UUID }
const op = (usuarioId = 'u1') => ({ clienteId: UUID, tipo: 'APLICAR_FORMULARIO_TECNICO', usuarioId, entidadId: 50, creadoEn: new Date() })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(obrasService.asegurarAcceso).mockResolvedValue(undefined)
  repo.obraViva.mockResolvedValue(true as never)
  repo.formularioAplicable.mockResolvedValue({ id: 3 } as never)
  repo.buscarPorClienteId.mockResolvedValue(null)
})

describe('aplicar que retoma un borrador compartido', () => {
  it('recuerda el clienteId al retomar', async () => {
    repo.buscarOperacion.mockResolvedValue(null)
    repo.borradorAbierto.mockResolvedValue({ id: 50 })
    repo.registrarOperacion.mockResolvedValue(op())

    expect(await service.aplicar(input, actor)).toEqual({ id: 50, reanudado: true })
    expect(repo.registrarOperacion).toHaveBeenCalledWith({
      clienteId: UUID,
      tipo: 'APLICAR_FORMULARIO_TECNICO',
      usuarioId: 'u1',
      entidadId: 50,
    })
  })

  it('el reintento devuelve el mismo registro aunque otra persona ya lo cerró (no crea otro)', async () => {
    repo.buscarOperacion.mockResolvedValue(op())
    repo.obraDeRegistro.mockResolvedValue({ obraId: 7 })
    repo.borradorAbierto.mockResolvedValue(null) // ya no hay borrador abierto

    expect(await service.aplicar(input, actor)).toEqual({ id: 50, reanudado: true })
    expect(repo.crear).not.toHaveBeenCalled()
    expect(obrasService.asegurarAcceso).toHaveBeenCalledWith(actor, 7)
  })

  it('el clienteId de otro usuario es conflicto', async () => {
    repo.buscarOperacion.mockResolvedValue(op('otro'))
    await expect(service.aplicar(input, actor)).rejects.toMatchObject({ statusCode: 409 })
    expect(repo.crear).not.toHaveBeenCalled()
  })

  it('sin clienteId (web) retoma como siempre, sin registrar nada', async () => {
    repo.borradorAbierto.mockResolvedValue({ id: 50 })
    expect(await service.aplicar({ obraId: 7, formularioId: 3 }, actor)).toEqual({ id: 50, reanudado: true })
    expect(repo.registrarOperacion).not.toHaveBeenCalled()
  })
})

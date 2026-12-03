import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Visitas Técnicas en modo sin conexión: creación idempotente por clienteId,
// finalización idempotente y acceso por obra (Docs/app-movil-offline.md §4.3).

vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test', IMAGEN_MAX_MB: 25 } }))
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
vi.mock('../src/modules/tecnica/visitas/visitas.repository.js', () => ({
  visitasRepository: {
    buscarPorClienteId: vi.fn(),
    buscarPorId: vi.fn(),
    lockObraViva: vi.fn(),
    crear: vi.fn(),
    lock: vi.fn(),
    contarHallazgos: vi.fn(),
    contarSinComentario: vi.fn(),
    contarHallazgosSinFoto: vi.fn(),
    finalizar: vi.fn(),
    buscarHallazgoPorClienteId: vi.fn(),
    buscarHallazgoDetalle: vi.fn(),
    buscarFotoPorClienteId: vi.fn(),
    reporteData: vi.fn(),
    inspectores: vi.fn(),
  },
}))
vi.mock('../src/shared/operacion-cliente.repository.js', () => ({
  operacionClienteRepository: { fotoEliminada: vi.fn(), registrarFotoEliminada: vi.fn() },
}))

const { visitasService } = await import('../src/modules/tecnica/visitas/visitas.service.js')
const { visitasRepository } = await import('../src/modules/tecnica/visitas/visitas.repository.js')
const { obrasService } = await import('../src/modules/nucleo/obras/obras.service.js')
const { encolarPush } = await import('../src/modules/alertas/push/push.queue.js')
const repo = vi.mocked(visitasRepository)
const obras = vi.mocked(obrasService)
const { operacionClienteRepository } = await import('../src/shared/operacion-cliente.repository.js')
const ops = vi.mocked(operacionClienteRepository)

const UUID = '3f1c2b9e-8a4d-4c1e-9b7a-2d5e6f708192'
const actor = { usuarioId: 'u1', esAdmin: false }

function filaVisita(id: number, estado: 'EN_CURSO' | 'FINALIZADA' = 'EN_CURSO') {
  return {
    id,
    fecha: new Date('2026-12-01T00:00:00Z'),
    horaInicio: '10:00',
    horaTermino: null,
    estado,
    resumenFinal: null,
    creadoEn: new Date('2026-12-01T21:00:00Z'),
    capturadoEn: new Date('2026-12-01T13:00:00Z'),
    origen: 'APP_OFFLINE' as const,
    obra: { id: 7, codigo: 'OB-7', nombre: 'Obra 7' },
    usuario: { id: 'u1', nombre: 'Ana' },
    hallazgos: [],
  }
}

const input = {
  obraId: 7,
  fecha: new Date('2026-12-01T00:00:00Z'),
  horaInicio: '10:00',
  clienteId: UUID,
  capturadoEn: new Date('2026-12-01T13:00:00Z'),
  origen: 'APP_OFFLINE' as const,
}

beforeEach(() => {
  vi.clearAllMocks()
  obras.asegurarAcceso.mockResolvedValue(undefined)
})

describe('crear visita con clienteId', () => {
  it('la primera vez la crea con origen y hora de captura (nuevo=true)', async () => {
    repo.buscarPorClienteId.mockResolvedValue(null)
    repo.lockObraViva.mockResolvedValue(true)
    repo.crear.mockResolvedValue(filaVisita(1) as never)

    const r = await visitasService.crear(input, actor)

    expect(r.nuevo).toBe(true)
    expect(r.data.origen).toBe('APP_OFFLINE')
    expect(r.data.capturadoEn).toBe('2026-12-01T13:00:00.000Z')
    expect(repo.crear.mock.calls[0][1]).toEqual({ clienteId: UUID, capturadoEn: input.capturadoEn, origen: 'APP_OFFLINE' })
    expect(obras.asegurarAcceso).toHaveBeenCalledWith(actor, 7, {})
  })

  it('un reintento devuelve la ya creada sin duplicar (nuevo=false)', async () => {
    repo.buscarPorClienteId.mockResolvedValue({ id: 1, usuarioId: 'u1', eliminadoEn: null })
    repo.buscarPorId.mockResolvedValue(filaVisita(1) as never)

    const r = await visitasService.crear(input, actor)

    expect(r.nuevo).toBe(false)
    expect(r.data.id).toBe(1)
    expect(repo.crear).not.toHaveBeenCalled()
  })

  it('rechaza un clienteId usado por otro usuario', async () => {
    repo.buscarPorClienteId.mockResolvedValue({ id: 1, usuarioId: 'otro', eliminadoEn: null })
    await expect(visitasService.crear(input, actor)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('si la visita ya creada fue eliminada en la web, responde 404 (no la recrea)', async () => {
    repo.buscarPorClienteId.mockResolvedValue({ id: 1, usuarioId: 'u1', eliminadoEn: new Date() })
    await expect(visitasService.crear(input, actor)).rejects.toMatchObject({ statusCode: 404 })
    expect(repo.crear).not.toHaveBeenCalled()
  })

  it('dos reintentos simultáneos: el que choca con el único devuelve la del otro', async () => {
    repo.buscarPorClienteId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 1, usuarioId: 'u1', eliminadoEn: null })
    repo.lockObraViva.mockResolvedValue(true)
    repo.crear.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x', meta: { target: ['clienteId'] } })
    )
    repo.buscarPorId.mockResolvedValue(filaVisita(1) as never)

    const r = await visitasService.crear(input, actor)
    expect(r).toMatchObject({ nuevo: false, data: { id: 1 } })
  })

  it('sin acceso a la obra no crea', async () => {
    repo.buscarPorClienteId.mockResolvedValue(null)
    repo.lockObraViva.mockResolvedValue(true)
    obras.asegurarAcceso.mockRejectedValue(Object.assign(new Error('No tienes acceso a esta obra.'), { statusCode: 403 }))
    await expect(visitasService.crear(input, actor)).rejects.toMatchObject({ statusCode: 403 })
    expect(repo.crear).not.toHaveBeenCalled()
  })
})

describe('finalizar visita', () => {
  const lockFila = (estado: 'EN_CURSO' | 'FINALIZADA', actualizadoPor: string | null) => ({
    obraId: 7,
    estado,
    horaInicio: '10:00',
    horaTermino: null,
    actualizadoPor,
  })

  it('repetir la finalización de quien la finalizó devuelve la visita sin nuevo aviso', async () => {
    repo.lock.mockResolvedValue(lockFila('FINALIZADA', 'u1'))
    repo.buscarPorId.mockResolvedValue(filaVisita(1, 'FINALIZADA') as never)

    const v = await visitasService.finalizar(1, { resumenFinal: null }, actor)

    expect(v.estado).toBe('FINALIZADA')
    expect(repo.finalizar).not.toHaveBeenCalled()
    expect(encolarPush).not.toHaveBeenCalled()
  })

  it('si la finalizó otra persona, es conflicto', async () => {
    repo.lock.mockResolvedValue(lockFila('FINALIZADA', 'otro'))
    await expect(visitasService.finalizar(1, { resumenFinal: null }, actor)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('la primera finalización avisa a los titulares', async () => {
    repo.lock.mockResolvedValue(lockFila('EN_CURSO', 'u1'))
    repo.contarHallazgos.mockResolvedValue(1)
    repo.contarSinComentario.mockResolvedValue(0)
    repo.contarHallazgosSinFoto.mockResolvedValue(0)
    repo.finalizar.mockResolvedValue(filaVisita(1, 'FINALIZADA') as never)

    await visitasService.finalizar(1, { resumenFinal: null }, actor)

    expect(encolarPush).toHaveBeenCalledOnce()
  })
})

describe('finalizar con hora de término (QA-OFF-APP-002)', () => {
  const lock = { obraId: 7, estado: 'EN_CURSO' as const, horaInicio: '10:00', horaTermino: null, actualizadoPor: 'u1' }

  it('guarda la hora de término en la misma operación', async () => {
    repo.lock.mockResolvedValue(lock)
    repo.contarHallazgos.mockResolvedValue(1)
    repo.contarSinComentario.mockResolvedValue(0)
    repo.contarHallazgosSinFoto.mockResolvedValue(0)
    repo.finalizar.mockResolvedValue(filaVisita(1, 'FINALIZADA') as never)

    await visitasService.finalizar(1, { resumenFinal: null, horaTermino: '12:30' }, actor)

    expect(repo.finalizar).toHaveBeenCalledWith(1, null, 'u1', {}, '12:30')
  })

  it('rechaza una hora de término anterior al inicio sin finalizar', async () => {
    repo.lock.mockResolvedValue(lock)
    repo.contarHallazgos.mockResolvedValue(1)
    repo.contarSinComentario.mockResolvedValue(0)
    repo.contarHallazgosSinFoto.mockResolvedValue(0)

    await expect(visitasService.finalizar(1, { resumenFinal: null, horaTermino: '09:00' }, actor)).rejects.toMatchObject({ statusCode: 422 })
    expect(repo.finalizar).not.toHaveBeenCalled()
  })
})

describe('lecturas con acceso por obra (QA-OL-001)', () => {
  it('el detalle de una visita de otra obra es 403', async () => {
    repo.buscarPorId.mockResolvedValue(filaVisita(1) as never)
    obras.asegurarAcceso.mockRejectedValue(Object.assign(new Error('No tienes acceso a esta obra.'), { statusCode: 403 }))
    await expect(visitasService.obtener(1, actor)).rejects.toMatchObject({ statusCode: 403 })
    expect(obras.asegurarAcceso).toHaveBeenCalledWith(actor, 7)
  })

  it('el PDF de una visita de otra obra es 403', async () => {
    repo.reporteData.mockResolvedValue({ estado: 'FINALIZADA', obra: { id: 7, codigo: 'OB-7', nombre: 'Obra 7' } } as never)
    obras.asegurarAcceso.mockRejectedValue(Object.assign(new Error('No tienes acceso a esta obra.'), { statusCode: 403 }))
    await expect(visitasService.generarReportePdf(1, actor)).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe('foto borrada no resucita (QA-OFF-API-009/003)', () => {
  const borrada = (usuarioId: string, hallazgoId: number) => ({ usuarioId, contexto: { obraId: 7, hallazgoId } })

  it('reintento del mismo autor, mismo hallazgo y con acceso responde 404', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(null)
    ops.fotoEliminada.mockResolvedValue(borrada('u1', 3))
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).rejects.toMatchObject({ statusCode: 404 })
    expect(obras.asegurarAcceso).toHaveBeenCalledWith(actor, 7)
  })

  it('otro usuario con el mismo clienteId recibe 409', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(null)
    ops.fotoEliminada.mockResolvedValue(borrada('otro', 3))
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('el mismo clienteId en otro hallazgo recibe 409', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(null)
    ops.fotoEliminada.mockResolvedValue(borrada('u1', 99))
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('sin acceso a la obra (revocado) recibe 403', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(null)
    ops.fotoEliminada.mockResolvedValue(borrada('u1', 3))
    obras.asegurarAcceso.mockRejectedValue(Object.assign(new Error('No tienes acceso a esta obra.'), { statusCode: 403 }))
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).rejects.toMatchObject({ statusCode: 403 })
  })

  const viva = (hallazgoEliminado: Date | null, visitaEliminada: Date | null = null) => ({
    id: 5,
    hallazgoId: 3,
    mimetype: 'image/jpeg',
    calidad: 'MEDIA',
    tamano: 10,
    ancho: 1,
    alto: 1,
    orden: 0,
    creadoPor: 'u1',
    hallazgo: { eliminadoEn: hallazgoEliminado, visita: { obraId: 7, eliminadoEn: visitaEliminada, obra: { eliminadoEn: null } } },
  })

  it('si el hallazgo de la foto se eliminó, el reintento responde 404', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(viva(new Date()) as never)
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('si la visita se eliminó, el reintento responde 404', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(viva(null, new Date()) as never)
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('con hallazgo vivo devuelve la foto ya subida', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(viva(null) as never)
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).resolves.toMatchObject({ id: 5 })
  })

  it('si nunca existió, sigue el alta normal (null)', async () => {
    repo.buscarFotoPorClienteId.mockResolvedValue(null)
    ops.fotoEliminada.mockResolvedValue(null)
    await expect(visitasService.fotoPorClienteId(UUID, 3, actor)).resolves.toBeNull()
  })
})

describe('inspectores por obra visible (QA-OL-002)', () => {
  it('filtra con el alcance del actor', async () => {
    repo.inspectores.mockResolvedValue([])
    await visitasService.listarInspectores(actor)
    expect(repo.inspectores).toHaveBeenCalledWith(actor)
  })
})

describe('reintento de un hallazgo (QA-OFF-API-003)', () => {
  const hallazgo = { loteUnidadId: 1, tipoRegistro: 'NOTA_TECNICA' as const, comentario: 'x' }
  const previo = (creadoPor: string) => ({
    id: 9,
    visitaId: 1,
    eliminadoEn: null,
    creadoPor,
    visita: { obraId: 7 },
  })

  it('devuelve el hallazgo propio ya creado, verificando el acceso a la obra', async () => {
    repo.buscarHallazgoPorClienteId.mockResolvedValue(previo('u1'))
    repo.buscarHallazgoDetalle.mockResolvedValue({
      id: 9,
      comentario: 'x',
      orden: 0,
      tipoRegistro: 'NOTA_TECNICA',
      loteUnidad: { id: 1, descripcion: 'Casa 001' },
      tipoHallazgo: null,
      fotos: [],
      origen: 'APP_OFFLINE',
      capturadoEn: null,
      creadoEn: new Date(),
    } as never)

    const r = await visitasService.agregarHallazgo(1, hallazgo, { clienteId: UUID }, [], null, actor)

    expect(r).toMatchObject({ nuevo: false, data: { id: 9 } })
    expect(obras.asegurarAcceso).toHaveBeenCalledWith(actor, 7)
  })

  it('un clienteId de otro autor es conflicto (no devuelve datos ajenos)', async () => {
    repo.buscarHallazgoPorClienteId.mockResolvedValue(previo('otro'))
    await expect(visitasService.agregarHallazgo(1, hallazgo, { clienteId: UUID }, [], null, actor)).rejects.toMatchObject({
      statusCode: 409,
    })
    expect(repo.buscarHallazgoDetalle).not.toHaveBeenCalled()
  })

  it('si se revocó el acceso a la obra, el reintento da 403', async () => {
    repo.buscarHallazgoPorClienteId.mockResolvedValue(previo('u1'))
    obras.asegurarAcceso.mockRejectedValue(Object.assign(new Error('No tienes acceso a esta obra.'), { statusCode: 403 }))
    await expect(visitasService.agregarHallazgo(1, hallazgo, { clienteId: UUID }, [], null, actor)).rejects.toMatchObject({
      statusCode: 403,
    })
  })
})

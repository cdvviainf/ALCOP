import { beforeEach, describe, expect, it, vi } from 'vitest'

// Versiones de formulario y bloqueo por registros vigentes (Docs/formularios-dinamicos.md §15).

vi.mock('../src/modules/nucleo/formularios/formularios.repository.js', () => ({
  formulariosRepository: {
    buscarPorId: vi.fn(),
    buscarBasico: vi.fn(),
    existeCodigo: vi.fn(),
    contarRegistrosVigentes: vi.fn(),
    versionesDeFamilia: vi.fn(),
    actualizar: vi.fn(),
    softDelete: vi.fn(),
    crearVersion: vi.fn(),
  },
}))

const { formulariosService } = await import('../src/modules/nucleo/formularios/formularios.service.js')
const { formulariosRepository } = await import('../src/modules/nucleo/formularios/formularios.repository.js')
const repo = vi.mocked(formulariosRepository)
const admin = { esAdmin: true }

function fila(over: Partial<{ vigente: boolean; familiaId: number | null }> = {}) {
  return {
    id: 10,
    codigo: 'LCH-AT-02',
    nombre: 'Impermeabilizaciones',
    areaId: 2,
    categoriaId: 3,
    requiereObra: true,
    activo: true,
    creadoEn: new Date('2026-11-02T00:00:00Z'),
    version: 1,
    vigente: true,
    familiaId: null,
    area: { codigo: 'TECNICA', nombre: 'Técnica' },
    categoria: { nombre: 'Checklist' },
    preguntas: [{ id: 1, orden: 1, texto: 'Ubicación', tipoRespuesta: 'LOTE_UNIDAD' as const, obligatoria: true, permiteFoto: false, fotoObligatoria: false, opciones: [] }],
    ...over,
  }
}
const pregunta = { texto: 'Nueva', tipoRespuesta: 'TEXTO' as const, obligatoria: false, permiteFoto: false, fotoObligatoria: false, opciones: [] }

beforeEach(() => {
  vi.clearAllMocks()
  repo.existeCodigo.mockResolvedValue(false)
  repo.versionesDeFamilia.mockResolvedValue([])
  repo.actualizar.mockResolvedValue(fila() as never)
})

describe('formulario con registros vigentes (§15.1)', () => {
  it('no permite agregar preguntas', async () => {
    repo.buscarPorId.mockResolvedValue(fila() as never)
    repo.contarRegistrosVigentes.mockResolvedValue(3)
    await expect(formulariosService.actualizar(10, { preguntasNuevas: [pregunta] }, admin)).rejects.toMatchObject({ statusCode: 409 })
    expect(repo.actualizar).not.toHaveBeenCalled()
  })

  it('no permite reemplazar (quitar o cambiar tipo de) preguntas', async () => {
    repo.buscarPorId.mockResolvedValue(fila() as never)
    repo.contarRegistrosVigentes.mockResolvedValue(1)
    await expect(formulariosService.actualizar(10, { preguntas: [pregunta] }, admin)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('sí permite editar el texto de una pregunta', async () => {
    repo.buscarPorId.mockResolvedValue(fila() as never)
    repo.contarRegistrosVigentes.mockResolvedValue(3)
    await formulariosService.actualizar(10, { textos: [{ id: 1, texto: 'Ubicación (lote)' }] }, admin)
    expect(repo.actualizar).toHaveBeenCalled()
  })

  it('no se puede eliminar', async () => {
    repo.buscarBasico.mockResolvedValue({ id: 10, areaId: 2, vigente: true, area: { codigo: 'TECNICA' } })
    repo.contarRegistrosVigentes.mockResolvedValue(2)
    await expect(formulariosService.eliminar(10, admin)).rejects.toMatchObject({ statusCode: 409 })
    expect(repo.softDelete).not.toHaveBeenCalled()
  })
})

describe('versiones (§15.2)', () => {
  it('una versión anterior solo admite texto y orden', async () => {
    repo.buscarPorId.mockResolvedValue(fila({ vigente: false }) as never)
    await expect(formulariosService.actualizar(10, { nombre: 'Otro' }, admin)).rejects.toMatchObject({ statusCode: 409 })
    repo.contarRegistrosVigentes.mockResolvedValue(0)
    await formulariosService.actualizar(10, { orden: [{ id: 1 }] }, admin)
    expect(repo.actualizar).toHaveBeenCalled()
  })

  it('crear una versión devuelve el detalle de la nueva', async () => {
    repo.buscarBasico.mockResolvedValue({ id: 10, areaId: 2, vigente: true, area: { codigo: 'TECNICA' } })
    repo.crearVersion.mockResolvedValue(11)
    repo.buscarPorId.mockResolvedValue({ ...fila({ familiaId: 10 }), id: 11, version: 2 } as never)
    repo.contarRegistrosVigentes.mockResolvedValue(0)
    const d = await formulariosService.nuevaVersion(10, admin, 'u1')
    expect(d).toMatchObject({ id: 11, version: 2, familiaId: 10, tieneRespuestas: false })
  })

  it('sin permiso TOTAL en el área no se crea la versión', async () => {
    repo.buscarBasico.mockResolvedValue({ id: 10, areaId: 2, vigente: true, area: { codigo: 'TECNICA' } })
    await expect(formulariosService.nuevaVersion(10, { permisos: { TEC_FORMULARIOS: 'LECTURA' } }, 'u1')).rejects.toMatchObject({ statusCode: 403 })
    expect(repo.crearVersion).not.toHaveBeenCalled()
  })
})

describe('correcciones QA versiones (QA-VF-001/002)', () => {
  it('solo se elimina la versión vigente', async () => {
    repo.buscarBasico.mockResolvedValue({ id: 10, areaId: 2, vigente: false, area: { codigo: 'TECNICA' } })
    repo.contarRegistrosVigentes.mockResolvedValue(0)
    await expect(formulariosService.eliminar(10, admin)).rejects.toMatchObject({ statusCode: 409 })
    expect(repo.softDelete).not.toHaveBeenCalled()
  })

  it('cambios más allá de texto/orden piden revalidar vigencia dentro del lock', async () => {
    repo.buscarPorId.mockResolvedValue(fila() as never)
    await formulariosService.actualizar(10, { nombre: 'Otro' }, admin)
    expect(repo.actualizar.mock.calls[0][7]).toBe(true)
    repo.actualizar.mockClear()
    await formulariosService.actualizar(10, { textos: [{ id: 1, texto: 'X' }] }, admin)
    expect(repo.actualizar.mock.calls[0][7]).toBe(false)
  })
})

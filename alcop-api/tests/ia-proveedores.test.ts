import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Maestro de proveedores de IA (Docs/ia-proveedores.md): cifrado de keys, adaptadores
// por proveedor (formato de la llamada HTTP) y reglas del servicio (R-1..R-5, §7).

const SECRET = Buffer.alloc(32, 7).toString('base64')
const envMock = { NODE_ENV: 'test', IA_SECRET_KEY: SECRET as string | undefined }
vi.mock('../src/config/env.js', () => ({ env: envMock }))
vi.mock('../src/lib/prisma.js', () => ({ prisma: {} }))
vi.mock('../src/modules/nucleo/ia/ia.repository.js', () => ({
  iaRepository: {
    listar: vi.fn(),
    buscarPorId: vi.fn(),
    existeNombre: vi.fn(),
    crear: vi.fn(),
    actualizar: vi.fn(),
    eliminar: vi.fn(),
    registrarPrueba: vi.fn(),
    listarAsignaciones: vi.fn(),
    buscarAsignacion: vi.fn(),
    asignar: vi.fn(),
    quitarAsignacion: vi.fn(),
  },
}))

const { cifrarSecreto, descifrarSecreto } = await import('../src/shared/ai/cifrado.js')
const { crearAdaptadorIA } = await import('../src/shared/ai/analisis-ia.adapter.js')
const { iaService } = await import('../src/modules/nucleo/ia/ia.service.js')
const { iaRepository } = await import('../src/modules/nucleo/ia/ia.repository.js')
const repo = vi.mocked(iaRepository)

function fila(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    nombre: 'Gemini principal',
    proveedor: 'GEMINI',
    modelo: 'gemini-2.5-flash',
    apiKeyCifrada: cifrarSecreto('AIza-secreta-1234'),
    apiKeyFinal: '1234',
    baseUrl: null,
    temperatura: null,
    maxTokens: null,
    activo: true,
    notas: null,
    ultimaPruebaEn: null,
    ultimaPruebaOk: null,
    ultimaPruebaMsg: null,
    asignaciones: [] as Array<{ uso: string }>,
    creadoEn: new Date('2026-12-16T00:00:00Z'),
    creadoPor: 'u1',
    actualizadoEn: null,
    actualizadoPor: null,
    eliminadoEn: null,
    eliminadoPor: null,
    ...over,
  } as never
}

const fetchMock = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  envMock.IA_SECRET_KEY = SECRET
  vi.stubGlobal('fetch', fetchMock)
  repo.existeNombre.mockResolvedValue(0 as never)
})
afterEach(() => vi.unstubAllGlobals())

const okJson = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

describe('cifrado de API keys', () => {
  it('cifra y descifra; el texto cifrado no contiene la key', () => {
    const c = cifrarSecreto('sk-mi-key-super-secreta')
    expect(c).not.toContain('sk-mi-key')
    expect(c.startsWith('v1:')).toBe(true)
    expect(descifrarSecreto(c)).toBe('sk-mi-key-super-secreta')
  })

  it('con otra IA_SECRET_KEY no se puede descifrar', () => {
    const c = cifrarSecreto('sk-1234567890')
    envMock.IA_SECRET_KEY = Buffer.alloc(32, 9).toString('base64')
    expect(() => descifrarSecreto(c)).toThrow(/IA_SECRET_KEY/)
  })

  it('sin IA_SECRET_KEY no se puede cifrar', () => {
    envMock.IA_SECRET_KEY = undefined
    expect(() => cifrarSecreto('sk-1234567890')).toThrow(/IA_SECRET_KEY/)
  })
})

describe('adaptadores', () => {
  const img = { mime: 'image/jpeg', datos: Buffer.from('foto') }
  const solicitud = { sistema: 'sys', mensajes: [{ rol: 'usuario' as const, texto: 'hola', imagenes: [img] }] }

  it('Gemini: endpoint, header de key, imagen inline y texto de respuesta', async () => {
    fetchMock.mockResolvedValue(
      okJson({ candidates: [{ content: { parts: [{ text: 'Hola ' }, { text: 'mundo' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } })
    )
    const r = await crearAdaptadorIA({ proveedor: 'GEMINI', modelo: 'gemini-2.5-flash', apiKey: 'K1' }).generar(solicitud)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent')
    expect(init.headers['x-goog-api-key']).toBe('K1')
    const body = JSON.parse(init.body)
    expect(body.systemInstruction.parts[0].text).toBe('sys')
    expect(body.contents[0].parts[0].inline_data).toEqual({ mime_type: 'image/jpeg', data: img.datos.toString('base64') })
    expect(r).toEqual({ texto: 'Hola mundo', tokensEntrada: 5, tokensSalida: 2 })
  })

  it('OpenAI: bearer, system + image_url data URI, baseUrl propia', async () => {
    fetchMock.mockResolvedValue(okJson({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }))
    const r = await crearAdaptadorIA({ proveedor: 'OPENAI', modelo: 'gpt-4o', apiKey: 'K2', baseUrl: 'https://proxy.ejemplo.cl/v1/' }).generar(solicitud)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://proxy.ejemplo.cl/v1/chat/completions')
    expect(init.headers.authorization).toBe('Bearer K2')
    const body = JSON.parse(init.body)
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' })
    expect(body.messages[1].content[0].image_url.url).toMatch(/^data:image\/jpeg;base64,/)
    expect(body.temperature).toBeUndefined()
    expect(r.texto).toBe('ok')
  })

  it('Anthropic: x-api-key, versión, max_tokens obligatorio e imagen base64', async () => {
    fetchMock.mockResolvedValue(okJson({ content: [{ type: 'text', text: 'listo' }], usage: { input_tokens: 9, output_tokens: 1 } }))
    const r = await crearAdaptadorIA({ proveedor: 'ANTHROPIC', modelo: 'claude-sonnet-5-5', apiKey: 'K3', temperatura: 0.2 }).generar(solicitud)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(init.headers['x-api-key']).toBe('K3')
    expect(init.headers['anthropic-version']).toBe('2023-06-01')
    const body = JSON.parse(init.body)
    expect(body.max_tokens).toBe(2048)
    expect(body.temperature).toBe(0.2)
    expect(body.messages[0].content[0].source.type).toBe('base64')
    expect(r).toEqual({ texto: 'listo', tokensEntrada: 9, tokensSalida: 1 })
  })

  it('error HTTP del proveedor → IA_ERROR_PROVEEDOR con el mensaje del proveedor, sin la key', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }))
    const p = crearAdaptadorIA({ proveedor: 'GEMINI', modelo: 'm', apiKey: 'CLAVE-SECRETA' }).generar(solicitud)
    await expect(p).rejects.toMatchObject({ code: 'IA_ERROR_PROVEEDOR', statusCode: 502 })
    await expect(p).rejects.not.toThrow(/CLAVE-SECRETA/)
  })

  it('MOCK no llama a la red', async () => {
    const r = await crearAdaptadorIA({ proveedor: 'MOCK', modelo: 'demo' }).generar(solicitud)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(r.texto).toContain('MOCK')
  })
})

describe('servicio de proveedores', () => {
  it('crear: guarda la key cifrada y la respuesta nunca la expone (R-1)', async () => {
    repo.crear.mockImplementation(async (d: any) => fila({ ...d, id: 2 }))
    const dto = await iaService.crear({ nombre: 'OpenAI', proveedor: 'OPENAI', modelo: 'gpt-4o', apiKey: 'sk-abcdefgh9876' }, 'u1')
    const data = repo.crear.mock.calls[0][0] as any
    expect(data.apiKeyCifrada).not.toContain('sk-abcdefgh')
    expect(descifrarSecreto(data.apiKeyCifrada)).toBe('sk-abcdefgh9876')
    expect(dto).toMatchObject({ tieneApiKey: true, apiKeyFinal: '9876' })
    expect(JSON.stringify(dto)).not.toContain('sk-abcdefgh')
  })

  it('crear con nombre repetido → conflicto (R-7)', async () => {
    repo.existeNombre.mockResolvedValue(1 as never)
    await expect(iaService.crear({ nombre: 'X', proveedor: 'MOCK', modelo: 'm' }, 'u1')).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('actualizar sin key conserva la guardada', async () => {
    repo.buscarPorId.mockResolvedValue(fila())
    repo.actualizar.mockImplementation(async (_id: number, d: any) => fila(d))
    await iaService.actualizar(1, { modelo: 'gemini-2.5-pro', apiKey: '' }, 'u1')
    const data = repo.actualizar.mock.calls[0][1] as any
    expect(data.apiKeyCifrada).toBeUndefined()
    expect(data.ultimaPruebaOk).toBeNull() // cambió la conexión → prueba ya no vale
  })

  it('cambiar de proveedor real sin key nueva → error (§7)', async () => {
    repo.buscarPorId.mockResolvedValue(fila())
    await expect(iaService.actualizar(1, { proveedor: 'OPENAI' }, 'u1')).rejects.toMatchObject({ code: 'IA_API_KEY_REQUERIDA' })
  })

  it('no se puede desactivar ni eliminar si está asignada a un uso (R-4)', async () => {
    repo.buscarPorId.mockResolvedValue(fila({ asignaciones: [{ uso: 'ASISTENTE_VISITAS' }] }))
    await expect(iaService.actualizar(1, { activo: false }, 'u1')).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(iaService.eliminar(1, 'u1')).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(repo.eliminar).not.toHaveBeenCalled()
  })

  it('solo se asigna una configuración activa (R-3)', async () => {
    repo.buscarPorId.mockResolvedValue(fila({ activo: false }))
    await expect(iaService.asignarUso('ASISTENTE_VISITAS', 1, 'u1')).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(repo.asignar).not.toHaveBeenCalled()
  })

  it('probar: registra el resultado; con error del proveedor queda ok=false', async () => {
    repo.buscarPorId.mockResolvedValue(fila())
    fetchMock.mockResolvedValue(new Response('{"error":{"message":"quota"}}', { status: 429 }))
    const r = await iaService.probar(1)
    expect(r.ok).toBe(false)
    expect(r.mensaje).toContain('429')
    expect(repo.registrarPrueba).toHaveBeenCalledWith(1, false, expect.stringContaining('quota'))
  })

  it('adaptadorParaUso: sin asignación → IA_NO_DISPONIBLE (R-5); con asignación usa la key descifrada', async () => {
    repo.buscarAsignacion.mockResolvedValue(null as never)
    await expect(iaService.adaptadorParaUso('ASISTENTE_VISITAS')).rejects.toMatchObject({ code: 'IA_NO_DISPONIBLE' })

    repo.buscarAsignacion.mockResolvedValue({ uso: 'ASISTENTE_VISITAS', proveedorIA: fila() } as never)
    fetchMock.mockResolvedValue(okJson({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }))
    const { adaptador } = await iaService.adaptadorParaUso('ASISTENTE_VISITAS')
    await adaptador.generar({ mensajes: [{ rol: 'usuario', texto: 'x' }] })
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('AIza-secreta-1234')
  })
})

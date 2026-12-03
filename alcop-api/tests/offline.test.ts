import { Prisma } from '@prisma/client'
import { describe, expect, it } from 'vitest'
import {
  camposOfflineDeMultipart,
  camposOfflineSchema,
  datosOffline,
  esClienteIdDuplicado,
  textoSincronizacion,
} from '../src/shared/offline.js'

const UUID = '3f1c2b9e-8a4d-4c1e-9b7a-2d5e6f708192'

describe('campos del modo sin conexión', () => {
  it('acepta clienteId UUID y capturadoEn pasado', () => {
    const c = camposOfflineSchema.parse({ clienteId: UUID, capturadoEn: '2026-12-01T13:05:00.000Z', origen: 'APP_OFFLINE' })
    expect(c.clienteId).toBe(UUID)
    expect(c.capturadoEn).toBeInstanceOf(Date)
  })

  it('rechaza un clienteId que no es UUID', () => {
    expect(() => camposOfflineSchema.parse({ clienteId: 'abc' })).toThrow()
  })

  it('rechaza una hora de captura futura (más de 5 min)', () => {
    const futuro = new Date(Date.now() + 10 * 60_000).toISOString()
    expect(() => camposOfflineSchema.parse({ capturadoEn: futuro })).toThrow()
  })

  it('tolera un reloj adelantado hasta 5 minutos', () => {
    const casi = new Date(Date.now() + 2 * 60_000).toISOString()
    expect(() => camposOfflineSchema.parse({ capturadoEn: casi })).not.toThrow()
  })

  it('en multipart, los campos vacíos cuentan como ausentes', () => {
    expect(camposOfflineDeMultipart({ clienteId: '', capturadoEn: '', origen: '' })).toEqual({})
  })
})

describe('datosOffline', () => {
  it('sin clienteId ni origen → WEB', () => {
    expect(datosOffline({})).toEqual({ clienteId: null, capturadoEn: null, origen: 'WEB' })
  })
  it('con clienteId y sin origen → APP', () => {
    expect(datosOffline({ clienteId: UUID }).origen).toBe('APP')
  })
  it('respeta el origen enviado', () => {
    expect(datosOffline({ clienteId: UUID, origen: 'APP_OFFLINE' }).origen).toBe('APP_OFFLINE')
  })
})

describe('esClienteIdDuplicado', () => {
  const p2002 = (target: unknown) =>
    new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x', meta: { target } })

  it('detecta la violación del único de clienteId', () => {
    expect(esClienteIdDuplicado(p2002(['clienteId']))).toBe(true)
    expect(esClienteIdDuplicado(p2002('VisitaTecnica_clienteId_key'))).toBe(true)
  })
  it('no confunde otros únicos', () => {
    expect(esClienteIdDuplicado(p2002(['obraId', 'formularioId']))).toBe(false)
    expect(esClienteIdDuplicado(new Error('x'))).toBe(false)
  })
})

describe('textoSincronizacion', () => {
  const sync = new Date('2026-11-27T21:40:00.000Z') // 18:40 Chile (UTC-3)

  it('null si no hay hora de captura', () => {
    expect(textoSincronizacion(null, sync)).toBeNull()
  })
  it('null si la diferencia es menor a 5 minutos', () => {
    expect(textoSincronizacion(new Date('2026-11-27T21:37:00.000Z'), sync)).toBeNull()
  })
  it('muestra ambas horas en hora de Chile cuando difieren', () => {
    expect(textoSincronizacion(new Date('2026-11-27T13:05:00.000Z'), sync)).toBe(
      'Realizado el 27-11-2026 10:05 · sincronizado el 27-11-2026 18:40'
    )
  })
})

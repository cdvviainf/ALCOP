import { describe, expect, it } from 'vitest'
import { mapValores, tieneValor } from '../src/shared/respuestas-formulario.js'

const fila = (over: Partial<Parameters<typeof tieneValor>[1] & object> = {}) => ({
  valorTexto: null,
  valorNumero: null,
  valorCheckbox: null,
  valorSeleccionMultiple: [],
  valorLoteUnidadId: null,
  ...over,
})

describe('LOTE_UNIDAD con opción "Otro"', () => {
  it('una unidad manda sobre el texto', () => {
    const v = mapValores('LOTE_UNIDAD', { preguntaId: 1, valorLoteUnidadId: 7, valorTexto: 'algo' }, [])
    expect(v.valorLoteUnidadId).toBe(7)
    expect(v.valorTexto).toBeNull()
  })

  it('sin unidad guarda el texto "Otro" recortado', () => {
    const v = mapValores('LOTE_UNIDAD', { preguntaId: 1, valorLoteUnidadId: null, valorTexto: '  Bodega central ' }, [])
    expect(v.valorLoteUnidadId).toBeNull()
    expect(v.valorTexto).toBe('Bodega central')
  })

  it('rechaza un texto "Otro" de más de 100 caracteres', () => {
    expect(() => mapValores('LOTE_UNIDAD', { preguntaId: 1, valorTexto: 'x'.repeat(101) }, [])).toThrow(/100/)
  })

  it('obligatoria: vale con unidad o con texto, no vacía', () => {
    expect(tieneValor('LOTE_UNIDAD', fila({ valorLoteUnidadId: 3 }))).toBe(true)
    expect(tieneValor('LOTE_UNIDAD', fila({ valorTexto: 'Bodega' }))).toBe(true)
    expect(tieneValor('LOTE_UNIDAD', fila({ valorTexto: '   ' }))).toBe(false)
    expect(tieneValor('LOTE_UNIDAD', fila())).toBe(false)
  })
})

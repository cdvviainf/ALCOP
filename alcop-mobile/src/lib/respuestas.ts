import type { Pregunta, RegistroDetalle } from './tipos'

/** Valor editable de una respuesta en pantalla (y en la base local). */
export interface Valor {
  texto: string
  numero: string
  checkbox: string
  seleccion: string[]
  unidadId: number | null
}
export const VACIO: Valor = { texto: '', numero: '', checkbox: '', seleccion: [], unidadId: null }

/** Valor del selector de unidad para la opción "Otro" (texto corto). */
export const UNIDAD_OTRO = -1

/** Valores iniciales desde la copia del servidor. */
export function semilla(reg: RegistroDetalle): Map<number, Valor> {
  const porId = new Map(reg.respuestas.map((r) => [r.preguntaId, r]))
  const m = new Map<number, Valor>()
  for (const p of reg.preguntas) {
    const r = porId.get(p.id)
    m.set(p.id, {
      texto: r?.valorTexto ?? '',
      numero: r?.valorNumero != null ? String(r.valorNumero) : '',
      checkbox: r?.valorCheckbox ?? '',
      seleccion: r?.valorSeleccionMultiple ?? [],
      // Sin unidad pero con texto = "Otro" (o texto previo a la conversión de "Ubicación").
      unidadId: r?.valorLoteUnidadId ?? (r?.valorTexto ? UNIDAD_OTRO : null),
    })
  }
  return m
}

/** Respuesta en el formato de `PUT /registros/:id/respuestas` (sin preguntaId). */
export function aItem(p: Pregunta, v: Valor) {
  const num = v.numero.trim().replace(',', '.')
  if (p.tipoRespuesta === 'LOTE_UNIDAD') {
    // Unidad de la obra, u "Otro" con texto corto (formularios-dinamicos.md §11.1).
    const otro = v.unidadId === UNIDAD_OTRO
    return { valorLoteUnidadId: otro ? null : v.unidadId, valorTexto: otro ? v.texto.trim() || null : null }
  }
  return {
    valorTexto: v.texto.trim() || null,
    valorNumero: num && !Number.isNaN(Number(num)) ? Number(num) : null,
    valorCheckbox: v.checkbox || null,
    valorSeleccionMultiple: v.seleccion,
    valorLoteUnidadId: v.unidadId,
  }
}

/** ¿La respuesta cuenta para una pregunta obligatoria? (mismas reglas que la API). */
export function tieneValor(p: Pregunta, v: Valor | undefined): boolean {
  if (!v) return false
  switch (p.tipoRespuesta) {
    case 'CHECKBOX':
      return !!v.checkbox
    case 'SELECCION_MULTIPLE':
      return v.seleccion.length > 0
    case 'NUMERO': {
      const n = v.numero.trim().replace(',', '.')
      return !!n && !Number.isNaN(Number(n))
    }
    case 'LOTE_UNIDAD':
      return (v.unidadId !== null && v.unidadId > 0) || (v.unidadId === UNIDAD_OTRO && !!v.texto.trim())
    default:
      return !!v.texto.trim()
  }
}

export function mismoValor(a: Valor, b: Valor): boolean {
  return (
    a.texto === b.texto &&
    a.numero === b.numero &&
    a.checkbox === b.checkbox &&
    a.unidadId === b.unidadId &&
    a.seleccion.length === b.seleccion.length &&
    a.seleccion.every((x, i) => x === b.seleccion[i])
  )
}

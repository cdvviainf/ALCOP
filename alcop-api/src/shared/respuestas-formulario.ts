import type { Prisma, TipoRespuesta } from '@prisma/client'
import { z } from 'zod'
import { BusinessError } from './errors.js'
import { capturadoEnSchema, origenSchema } from './offline.js'

/** Reglas de respuesta comunes a Registro Prevención y Registro Técnico. */

// Una respuesta cargada. Todos los valores son opcionales: el guardado es parcial.
// El service toma solo el campo que corresponde al tipo de la pregunta.
const respuestaItemSchema = z.object({
  preguntaId: z.coerce.number().int().positive(),
  valorTexto: z.string().trim().max(5000).nullable().optional(),
  valorNumero: z.coerce.number().nullable().optional(),
  valorCheckbox: z.string().trim().max(500).nullable().optional(),
  valorSeleccionMultiple: z.array(z.string().trim().min(1)).optional(),
  valorLoteUnidadId: z.coerce.number().int().positive().nullable().optional(),
  // Modo sin conexión: cuándo se respondió en el teléfono (Docs/app-movil-offline.md §4.3).
  respondidoEn: capturadoEnSchema.optional(),
})

// Guardado PARCIAL: solo se escriben las preguntas enviadas; las demás no se tocan
// (así dos personas en el mismo registro no se pisan — app-movil-offline.md R-4/R-5).
// `capturadoEn`/`origen` aplican solo si este guardado crea el registro.
export const guardarRespuestasSchema = z.object({
  respuestas: z.array(respuestaItemSchema).default([]),
  capturadoEn: capturadoEnSchema.optional(),
  origen: origenSchema.optional(),
})

export type GuardarRespuestasInput = z.infer<typeof guardarRespuestasSchema>
export type RespuestaItemInput = z.infer<typeof respuestaItemSchema>

// Largo máximo del texto "Otro" de una pregunta LOTE_UNIDAD (texto corto).
export const LOTE_UNIDAD_OTRO_MAX = 100

// Valores canónicos del tipo CHECKBOX (formularios-dinamicos.md §4).
const CHECKBOX_VALIDOS = ['CUMPLE', 'NO_CUMPLE', 'N_A']

type ValorRow = {
  valorTexto: string | null
  valorNumero: Prisma.Decimal | null
  valorCheckbox: string | null
  valorSeleccionMultiple: string[]
  valorLoteUnidadId: number | null
}

/** Valores a persistir de una respuesta (uno solo no vacío, según el tipo). */
export interface ValoresRespuesta {
  valorTexto: string | null
  valorNumero: number | null
  valorCheckbox: string | null
  valorSeleccionMultiple: string[]
  valorLoteUnidadId: number | null
}

/** ¿La respuesta satisface una pregunta obligatoria, según su tipo? */
export function tieneValor(tipo: TipoRespuesta, r: ValorRow | undefined): boolean {
  if (!r) return false
  switch (tipo) {
    case 'CHECKBOX':
      return !!r.valorCheckbox && r.valorCheckbox.trim().length > 0
    case 'SELECCION_MULTIPLE':
      return r.valorSeleccionMultiple.length > 0
    case 'NUMERO':
      return r.valorNumero !== null
    case 'TEXTO':
    case 'TEXTO_LARGO':
      return !!r.valorTexto && r.valorTexto.trim().length > 0
    case 'LOTE_UNIDAD':
      // Unidad de la obra, o "Otro" con texto libre (§11.1).
      return r.valorLoteUnidadId !== null || (!!r.valorTexto && r.valorTexto.trim().length > 0)
  }
}

/**
 * Mapea el input al único campo de valor que corresponde al tipo de la pregunta.
 * LOTE_UNIDAD solo se mapea aquí: que la unidad pertenezca a la obra del registro lo
 * valida el service con `validarUnidadesDeObra` (requiere BD).
 */
export function mapValores(tipo: TipoRespuesta, input: RespuestaItemInput, opciones: string[]): ValoresRespuesta {
  const base: ValoresRespuesta = {
    valorTexto: null,
    valorNumero: null,
    valorCheckbox: null,
    valorSeleccionMultiple: [],
    valorLoteUnidadId: null,
  }
  switch (tipo) {
    case 'TEXTO':
    case 'TEXTO_LARGO':
      return { ...base, valorTexto: input.valorTexto?.trim() || null }
    case 'NUMERO':
      return { ...base, valorNumero: input.valorNumero ?? null }
    case 'CHECKBOX': {
      // CHECKBOX = Cumple / No cumple / N.A. (formularios-dinamicos.md §4/§6), NO booleano.
      const val = input.valorCheckbox?.trim() || null
      if (val !== null && !CHECKBOX_VALIDOS.includes(val)) {
        throw new BusinessError('VALOR_INVALIDO', 'El valor del checkbox debe ser CUMPLE, NO_CUMPLE o N_A.', 422)
      }
      return { ...base, valorCheckbox: val }
    }
    case 'SELECCION_MULTIPLE': {
      const sel = input.valorSeleccionMultiple ?? []
      const invalida = sel.find((v) => !opciones.includes(v))
      if (invalida !== undefined) {
        throw new BusinessError('OPCION_INVALIDA', `La opción "${invalida}" no pertenece a la pregunta.`, 422)
      }
      return { ...base, valorSeleccionMultiple: sel }
    }
    case 'LOTE_UNIDAD': {
      // Una unidad de la obra, o "Otro" = texto corto en valorTexto (§11.1). Si
      // vienen ambos manda la unidad.
      if (input.valorLoteUnidadId) return { ...base, valorLoteUnidadId: input.valorLoteUnidadId }
      const otro = input.valorTexto?.trim() || null
      if (otro && otro.length > LOTE_UNIDAD_OTRO_MAX) {
        throw new BusinessError('VALOR_INVALIDO', `"Otro" admite hasta ${LOTE_UNIDAD_OTRO_MAX} caracteres.`, 422)
      }
      return { ...base, valorTexto: otro }
    }
  }
}

/**
 * Valida que las unidades elegidas en preguntas LOTE_UNIDAD sean unidades vivas de
 * la obra del registro. `vivas` = ids de LoteUnidad vivos de esa obra entre los pedidos.
 */
export function validarUnidadesDeObra(pedidas: Array<number | null>, vivas: Set<number>): void {
  const invalida = pedidas.find((id) => id !== null && !vivas.has(id))
  if (invalida !== undefined) {
    throw new BusinessError('UNIDAD_INVALIDA', `La unidad ${invalida} no pertenece a la obra del registro.`, 422)
  }
}

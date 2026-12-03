import { z } from 'zod'
import { paginationQuerySchema } from '../../../shared/pagination.js'

export const tipoRespuestaSchema = z.enum([
  'CHECKBOX',
  'SELECCION_MULTIPLE',
  'NUMERO',
  'TEXTO',
  'TEXTO_LARGO',
  'LOTE_UNIDAD',
])

/** Query del maestro: paginación + búsqueda + filtros por área/categoría. */
export const listarFormulariosQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).optional(),
  areaId: z.coerce.number().int().positive().optional(),
  categoriaId: z.coerce.number().int().positive().optional(),
  // Por defecto solo la versión vigente de cada formulario (§15).
  versiones: z.enum(['vigentes', 'todas']).default('vigentes'),
})

/** Query del picker de opciones (solo búsqueda). */
export const opcionesQuerySchema = z.object({
  q: z.string().trim().min(1).optional(),
})

export const formularioIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})

// Una pregunta de la plantilla. SELECCION_MULTIPLE exige ≥2 opciones
// (formularios-dinamicos.md §7).
export const preguntaSchema = z
  .object({
    texto: z.string().trim().min(1, 'El texto de la pregunta es obligatorio'),
    tipoRespuesta: tipoRespuestaSchema,
    obligatoria: z.boolean().optional().default(true),
    permiteFoto: z.boolean().optional().default(false),
    // Solo tiene efecto si permiteFoto (el service la fuerza a false si no).
    fotoObligatoria: z.boolean().optional().default(false),
    opciones: z.array(z.string().trim().min(1)).optional().default([]),
  })
  .refine((p) => p.tipoRespuesta !== 'SELECCION_MULTIPLE' || p.opciones.length >= 2, {
    message: 'Una pregunta de selección múltiple requiere al menos 2 opciones.',
    path: ['opciones'],
  })

// `activo` y `requiereObra` NO se aceptan en el alta: la plantilla nace activa
// (§5.1) y, en Etapa 1, toda respuesta va ligada a una obra → requiereObra=true
// siempre (§6, QA-FD-006/007). El service los fija.
export const crearFormularioSchema = z.object({
  codigo: z.string().trim().min(1, 'El código es obligatorio'),
  nombre: z.string().trim().min(1, 'El nombre es obligatorio'),
  areaId: z.coerce.number().int().positive(),
  categoriaId: z.coerce.number().int().positive(),
  preguntas: z.array(preguntaSchema).min(1, 'Agrega al menos una pregunta'),
})

// El área NO se cambia en la edición (igual que Categorías). `requiereObra`
// tampoco es editable (siempre true en Etapa 1). `preguntas`, si viene, reemplaza
// por completo el set (sincronización) — solo si el formulario aún no tiene
// respuestas (se valida en el service).
export const actualizarFormularioSchema = z
  .object({
    codigo: z.string().trim().min(1).optional(),
    nombre: z.string().trim().min(1).optional(),
    categoriaId: z.coerce.number().int().positive().optional(),
    activo: z.boolean().optional(),
    preguntas: z.array(preguntaSchema).min(1, 'Agrega al menos una pregunta').optional(),
    // Preguntas a AGREGAR, sin tocar las existentes. Solo sin registros vigentes
    // (§15 supersede el §12): con registros se crea una versión nueva.
    preguntasNuevas: z.array(preguntaSchema).min(1, 'Agrega al menos una pregunta').optional(),
    // Nuevo orden de las preguntas, válido aunque el formulario tenga respuestas
    // (las respuestas apuntan a la pregunta por id, no por posición). Debe incluir
    // TODAS las preguntas existentes ({ id }) y, si vienen `preguntasNuevas`, cada
    // una por su índice ({ nueva }) — así una nueva puede quedar entre existentes.
    // Editar solo el TEXTO de preguntas existentes: único cambio de preguntas permitido
    // con registros vigentes (§15.1).
    textos: z
      .array(z.object({ id: z.number().int().positive(), texto: z.string().trim().min(1, 'El texto de la pregunta es obligatorio') }).strict())
      .min(1)
      .optional(),
    orden: z
      .array(
        z.union([
          z.object({ id: z.number().int().positive() }).strict(),
          z.object({ nueva: z.number().int().min(0) }).strict(),
        ])
      )
      .min(1)
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe enviar al menos un campo a actualizar',
  })
  .refine((data) => !(data.preguntas && data.preguntasNuevas), {
    message: 'Envía `preguntas` (reemplazo completo) o `preguntasNuevas` (agregar al final), no ambas.',
    path: ['preguntasNuevas'],
  })
  .refine((data) => !(data.preguntas && data.orden), {
    message: 'Con `preguntas` (reemplazo completo) el orden es el de la lista; no envíes `orden`.',
    path: ['orden'],
  })

export type OrdenPreguntaInput = NonNullable<ActualizarFormularioInput['orden']>[number]
export type PreguntaInput = z.infer<typeof preguntaSchema>
export type CrearFormularioInput = z.infer<typeof crearFormularioSchema>
export type ActualizarFormularioInput = z.infer<typeof actualizarFormularioSchema>

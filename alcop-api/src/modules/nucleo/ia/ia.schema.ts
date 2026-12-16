import { z } from 'zod'

// Docs/ia-proveedores.md §7.
export const tipoProveedorSchema = z.enum(['MOCK', 'GEMINI', 'OPENAI', 'ANTHROPIC'])
export const usoIASchema = z.enum(['ASISTENTE_VISITAS'])

export const proveedorIdParamSchema = z.object({ id: z.coerce.number().int().positive() })
export const usoParamSchema = z.object({ uso: usoIASchema })

const apiKey = z
  .string()
  .trim()
  .min(8, 'La API key es demasiado corta')
  .max(500)
  .regex(/^\S+$/, 'La API key no puede tener espacios')
const baseUrl = z
  .string()
  .trim()
  .url('URL inválida')
  .refine((u) => u.startsWith('https://'), 'La URL debe ser https')
const textoOpcional = (max: number) => z.string().trim().max(max)
// Presupuesto (§11): USD por 1M tokens y tope mensual USD.
const precio = z.number().min(0).max(1000)
const presupuesto = z.number().min(0.01).max(100000)
const alerta = z.number().int().min(1).max(100)

export const crearProveedorSchema = z
  .object({
    nombre: z.string().trim().min(1, 'El nombre es obligatorio').max(80),
    proveedor: tipoProveedorSchema,
    modelo: z.string().trim().min(1, 'El modelo es obligatorio').max(120),
    apiKey: apiKey.optional(),
    baseUrl: baseUrl.nullish(),
    temperatura: z.number().min(0).max(2).nullish(),
    maxTokens: z.number().int().min(1).max(32000).nullish(),
    activo: z.boolean().optional(),
    notas: textoOpcional(1000).nullish(),
    precioEntradaUsd: precio.nullish(),
    precioSalidaUsd: precio.nullish(),
    presupuestoMensualUsd: presupuesto.nullish(),
    alertaPorcentaje: alerta.optional(),
  })
  .refine((d) => d.proveedor === 'MOCK' || !!d.apiKey, {
    message: 'La API key es obligatoria para este proveedor',
    path: ['apiKey'],
  })

export const actualizarProveedorSchema = z
  .object({
    nombre: z.string().trim().min(1).max(80).optional(),
    proveedor: tipoProveedorSchema.optional(),
    modelo: z.string().trim().min(1).max(120).optional(),
    // Ausente o vacía = se conserva la key guardada (§5.5).
    apiKey: z.union([apiKey, z.literal('')]).optional(),
    baseUrl: baseUrl.nullish(),
    temperatura: z.number().min(0).max(2).nullish(),
    maxTokens: z.number().int().min(1).max(32000).nullish(),
    activo: z.boolean().optional(),
    notas: textoOpcional(1000).nullish(),
    precioEntradaUsd: precio.nullish(),
    precioSalidaUsd: precio.nullish(),
    presupuestoMensualUsd: presupuesto.nullish(),
    alertaPorcentaje: alerta.optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Debe enviar al menos un campo a actualizar' })

export const asignarUsoSchema = z.object({ proveedorIAId: z.number().int().positive() })

export type CrearProveedorInput = z.infer<typeof crearProveedorSchema>
export type ActualizarProveedorInput = z.infer<typeof actualizarProveedorSchema>
export type UsoIAInput = z.infer<typeof usoIASchema>

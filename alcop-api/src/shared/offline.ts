import { Prisma, type OrigenRegistro } from '@prisma/client'
import { z } from 'zod'
import { ConflictError } from './errors.js'

/**
 * Campos del modo sin conexión de la app móvil (Docs/app-movil-offline.md §4.3).
 * - `clienteId`: UUID generado por el teléfono; hace idempotente la creación.
 * - `capturadoEn`: cuándo se hizo en el teléfono (creadoEn = llegada al servidor).
 * - `origen`: WEB | APP | APP_OFFLINE. Si no viene: APP si trae clienteId, si no WEB.
 */

// Tolerancia al reloj del teléfono adelantado.
const TOLERANCIA_FUTURO_MS = 5 * 60_000

export const clienteIdSchema = z.string().uuid('clienteId debe ser un UUID')

export const capturadoEnSchema = z.coerce
  .date()
  .refine((d) => d.getTime() <= Date.now() + TOLERANCIA_FUTURO_MS, 'La hora de captura no puede ser futura.')

export const origenSchema = z.enum(['WEB', 'APP', 'APP_OFFLINE'])

/** Campos opcionales que aceptan las creaciones (body JSON o campos multipart). */
export const camposOfflineSchema = z.object({
  clienteId: clienteIdSchema.optional(),
  capturadoEn: capturadoEnSchema.optional(),
  origen: origenSchema.optional(),
})

export type CamposOffline = z.infer<typeof camposOfflineSchema>

/** Lee los campos offline de un multipart (strings vacíos = ausentes). */
export function camposOfflineDeMultipart(campos: Record<string, string>): CamposOffline {
  return camposOfflineSchema.parse({
    clienteId: campos.clienteId || undefined,
    capturadoEn: campos.capturadoEn || undefined,
    origen: campos.origen || undefined,
  })
}

/** Datos a persistir en entidades con origen (visitas, hallazgos, registros). */
export function datosOffline(c: CamposOffline): {
  clienteId: string | null
  capturadoEn: Date | null
  origen: OrigenRegistro
} {
  return {
    clienteId: c.clienteId ?? null,
    capturadoEn: c.capturadoEn ?? null,
    origen: c.origen ?? (c.clienteId ? 'APP' : 'WEB'),
  }
}

/** Datos a persistir en fotos (mismo criterio de origen que las demás entidades). */
export function datosOfflineFoto(c: CamposOffline): { clienteId: string | null; capturadoEn: Date | null; origen: OrigenRegistro } {
  return datosOffline(c)
}

/**
 * Un reintento solo reutiliza lo que creó el mismo usuario: un clienteId ajeno es
 * conflicto (Docs/app-movil-offline.md §4.3-2).
 */
export function asegurarMismoAutor(creadoPor: string | null, usuarioId: string, entidad: string): void {
  if (creadoPor !== usuarioId) throw new ConflictError(`El identificador ${entidad} ya está en uso.`)
}

/** ¿El error es la violación del índice único de `clienteId` (carrera de reintentos)? */
export function esClienteIdDuplicado(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false
  const target = (err.meta as { target?: string[] | string } | undefined)?.target
  return Array.isArray(target) ? target.includes('clienteId') : String(target ?? '').includes('clienteId')
}

/** Resultado de una creación idempotente: `nuevo=false` si se devolvió lo ya creado. */
export interface Creado<T> {
  data: T
  nuevo: boolean
}

// Diferencia mínima entre captura y llegada para mostrar las dos horas (§4.3-5).
const UMBRAL_DESFASE_MS = 5 * 60_000

const fechaHoraCl = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** "27-11-2026 10:05" en hora de Chile. */
export function fechaHoraChile(d: Date): string {
  return fechaHoraCl.format(d).replace(/\//g, '-').replace(',', '')
}

/**
 * Texto para reportes cuando algo se hizo sin conexión y llegó después:
 * "Realizado el 27-11-2026 10:05 · sincronizado el 27-11-2026 18:40".
 * null si no hay hora de captura o si la diferencia es menor a 5 minutos.
 */
export function textoSincronizacion(capturadoEn: Date | null | undefined, sincronizadoEn: Date): string | null {
  if (!capturadoEn) return null
  if (sincronizadoEn.getTime() - capturadoEn.getTime() < UMBRAL_DESFASE_MS) return null
  return `Realizado el ${fechaHoraChile(capturadoEn)} · sincronizado el ${fechaHoraChile(sincronizadoEn)}`
}

/** Trazabilidad de un registro de formulario para su DTO (Docs/app-movil-offline.md §4.3-5). */
export function sincronizacionRegistro(r: {
  estado: 'BORRADOR' | 'CERRADO'
  origen: OrigenRegistro
  capturadoEn: Date | null
  creadoEn: Date
  cerradoCapturadoEn: Date | null
  actualizadoEn: Date | null
}) {
  const iso = (d: Date | null) => (d ? d.toISOString() : null)
  return {
    origen: r.origen,
    capturadoEn: iso(r.capturadoEn),
    creadoEn: r.creadoEn.toISOString(),
    cerradoCapturadoEn: iso(r.cerradoCapturadoEn),
    cerradoEn: r.estado === 'CERRADO' ? iso(r.actualizadoEn) : null,
  }
}

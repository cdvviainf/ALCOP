import type { TipoProveedorIA, UsoIA } from '@prisma/client'

/** Configuración de IA tal como sale por la API: sin la key (R-1). */
export interface ProveedorIADTO {
  id: number
  nombre: string
  proveedor: TipoProveedorIA
  modelo: string
  tieneApiKey: boolean
  apiKeyFinal: string | null
  baseUrl: string | null
  temperatura: number | null
  maxTokens: number | null
  activo: boolean
  notas: string | null
  ultimaPrueba: { en: string; ok: boolean; mensaje: string | null } | null
  usos: UsoIA[]
  creadoEn: string
  actualizadoEn: string | null
}

export interface UsoIADTO {
  uso: UsoIA
  descripcion: string
  proveedor: { id: number; nombre: string; proveedor: TipoProveedorIA; modelo: string } | null
  actualizadoEn: string | null
}

export interface ResultadoPruebaDTO {
  ok: boolean
  mensaje: string
  latenciaMs: number
  respuesta: string | null
  en: string
}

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
  precioEntradaUsd: number | null
  precioSalidaUsd: number | null
  presupuestoMensualUsd: number | null
  alertaPorcentaje: number
  consumoMes: ConsumoMesDTO
  usos: UsoIA[]
  creadoEn: string
  actualizadoEn: string | null
}

/** Gasto del mes calendario en curso (hora de Chile), §11 P-8. */
export interface ConsumoMesDTO {
  costoUsd: number
  llamadas: number
  tokensEntrada: number
  tokensSalida: number
  porcentaje: number | null // del presupuesto; null si no hay presupuesto
  estado: 'SIN_PRESUPUESTO' | 'OK' | 'ALERTA' | 'AGOTADO'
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

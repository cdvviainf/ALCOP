import type { CalidadImagen, EstadoVisita, OrigenRegistro, TipoRegistroHallazgo } from '@prisma/client'

export interface FotoDTO {
  id: number
  mimetype: string
  calidad: CalidadImagen
  tamano: number
  ancho: number | null
  alto: number | null
  orden: number
  /** Ruta de descarga del binario en la API (no la ruta en disco/BD). */
  url: string
}

export interface HallazgoDTO {
  id: number
  loteUnidad: { id: number; descripcion: string }
  tipoRegistro: TipoRegistroHallazgo
  /** Solo presente en HALLAZGO; null en NOTA_TECNICA. */
  tipoHallazgo: { id: number; nombre: string } | null
  comentario: string | null
  orden: number
  fotos: FotoDTO[]
  /** Modo sin conexión: origen, hora de captura en el teléfono y llegada al servidor. */
  origen: OrigenRegistro
  capturadoEn: string | null
  creadoEn: string
}

export interface VisitaDTO {
  id: number
  obra: { id: number; codigo: string; nombre: string }
  usuario: { id: string; nombre: string }
  fecha: string
  horaInicio: string | null
  horaTermino: string | null
  estado: EstadoVisita
  hallazgos: number
  /** Llegada al servidor (= sincronización si vino de la app sin conexión). */
  creadoEn: string
  /** Hora de captura en el teléfono (null si se creó en línea). */
  capturadoEn: string | null
  origen: OrigenRegistro
}

export interface VisitaDetalleDTO extends Omit<VisitaDTO, 'hallazgos'> {
  resumenFinal: string | null
  hallazgos: HallazgoDTO[]
}

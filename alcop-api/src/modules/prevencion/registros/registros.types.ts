import type { OrigenRegistro, TipoRespuesta } from '@prisma/client'

/** Estado derivado de un registro (formulario agendado) respecto a hoy. */
export type EstadoRegistro = 'POR_APLICAR' | 'VIGENTE' | 'ATRASADO' | 'COMPLETADO'

export interface ObraMini {
  id: number
  codigo: string
  nombre: string
}
export interface FormularioMini {
  id: number
  codigo: string
  nombre: string
}

/** Fila del listado de registros (un formulario agendado en una fecha). */
export interface RegistroListaDTO {
  /** Id del FormularioProgramado (= el registro). */
  id: number
  fecha: string // YYYY-MM-DD (fecha programada)
  obra: ObraMini
  formulario: FormularioMini
  estado: EstadoRegistro
  /** Hay borrador con al menos una respuesta cargada. */
  enProgreso: boolean
  fechaRevision: string | null
}

export interface FotoRespuestaDTO {
  id: number
  mimetype: string
  orden: number
  /** Ruta de descarga del binario en la API. */
  url: string
}

export interface CorreccionDTO {
  id: number
  valorAnterior: string
  valorNuevo: string
  observacion: string
  /** ISO 8601. */
  fecha: string
  usuario: string
  /** Ruta de descarga de la foto, o null si no tiene. */
  fotoUrl: string | null
}

export interface RespuestaPreguntaDTO {
  preguntaId: number
  valorTexto: string | null
  valorNumero: number | null
  valorCheckbox: string | null
  valorSeleccionMultiple: string[]
  valorLoteUnidadId: number | null
  /** Unidad elegida (aunque luego se haya quitado de la obra, para mostrarla). */
  valorLoteUnidad: UnidadOpcionDTO | null
  fotos: FotoRespuestaDTO[]
  /** Cuándo se respondió en el teléfono (sin conexión); null si se guardó en línea. */
  respondidoEn: string | null
  /** Correcciones No cumple → Cumple (solo registros técnicos; Docs/objetados-y-lotes.md). */
  correcciones?: CorreccionDTO[]
}

/** Opción de una pregunta LOTE_UNIDAD: una unidad de lote de la obra. */
export interface UnidadOpcionDTO {
  id: number
  descripcion: string
}

export interface PreguntaRegistroDTO {
  id: number
  orden: number
  texto: string
  tipoRespuesta: TipoRespuesta
  obligatoria: boolean
  permiteFoto: boolean
  fotoObligatoria: boolean
  opciones: string[]
}

/**
 * Trazabilidad del modo sin conexión (Docs/app-movil-offline.md §4.3-5): por dónde
 * se creó, cuándo se hizo en el teléfono y cuándo llegó al servidor (creación y cierre).
 */
export interface SincronizacionRegistroDTO {
  origen: OrigenRegistro
  capturadoEn: string | null
  creadoEn: string
  cerradoCapturadoEn: string | null
  /** Llegada del cierre al servidor (null si sigue abierto). */
  cerradoEn: string | null
}

/** Detalle de un registro para llenar/ver. */
export interface RegistroDetalleDTO {
  id: number
  fecha: string
  obra: ObraMini
  formulario: FormularioMini
  estado: EstadoRegistro
  cerrado: boolean
  fechaRevision: string | null
  preguntas: PreguntaRegistroDTO[]
  respuestas: RespuestaPreguntaDTO[]
  /** Unidades vivas de la obra; solo se cargan si el formulario tiene preguntas LOTE_UNIDAD. */
  unidades: UnidadOpcionDTO[]
  /** null mientras nadie ha guardado respuestas. */
  sincronizacion: SincronizacionRegistroDTO | null
}

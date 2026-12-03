import type { TipoRespuesta } from '@prisma/client'

/** Pregunta de una plantilla de formulario. */
export interface PreguntaDTO {
  id: number
  orden: number
  texto: string
  tipoRespuesta: TipoRespuesta
  obligatoria: boolean
  permiteFoto: boolean
  fotoObligatoria: boolean
  opciones: string[]
}

/** Representación pública de un Formulario (sin preguntas). */
export interface FormularioDTO {
  id: number
  codigo: string
  nombre: string
  areaId: number
  areaCodigo: string
  areaNombre: string
  categoriaId: number
  categoriaNombre: string
  requiereObra: boolean
  activo: boolean
  preguntas: number
  creadoEn: string
  /** Versiones (§15): número, si es la vigente y la familia (id de la v1). */
  version: number
  vigente: boolean
  familiaId: number
}

/** Detalle de un Formulario: incluye sus preguntas ordenadas. */
export interface FormularioDetalleDTO extends Omit<FormularioDTO, 'preguntas'> {
  preguntas: PreguntaDTO[]
  // Con registros vigentes solo se edita el texto de las preguntas (§15.1).
  tieneRespuestas: boolean
  /** Versiones de la familia, de la más nueva a la más antigua. */
  versiones: Array<{ id: number; version: number; vigente: boolean; creadoEn: string }>
}

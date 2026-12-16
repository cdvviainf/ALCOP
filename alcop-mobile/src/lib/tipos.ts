// Tipos de la API que consume la app (mismos DTOs que la web — alcop-api/src/modules/*/*.types.ts).

export type AreaCodigo = 'TECNICA' | 'PREVENCION'

export interface Opcion {
  id: number
  codigo?: string
  nombre: string
}

export interface ObraMini {
  id: number
  codigo: string
  nombre: string
}

export interface Paginado<T> {
  data: T[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

// ─── Visitas ──────────────────────────────────────────────────────────────────
// NO_CONFORME (solo Prevención): finalizada con hallazgos aún sin solución (prevencion.md §11).
export type EstadoVisita = 'EN_CURSO' | 'NO_CONFORME' | 'FINALIZADA'

export const ESTADO_VISITA: Record<EstadoVisita, { texto: string; tono: 'alerta' | 'error' | 'ok' }> = {
  EN_CURSO: { texto: 'En curso', tono: 'alerta' },
  NO_CONFORME: { texto: 'No conforme', tono: 'error' },
  FINALIZADA: { texto: 'Finalizada', tono: 'ok' },
}

export interface FotoVisita {
  id: number
  mimetype: string
  orden: number
  /** Ruta de descarga en la API (`/api/...`). */
  url: string
}

export interface VisitaLista {
  id: number
  obra: ObraMini
  usuario: { id: string; nombre: string }
  fecha: string
  horaInicio: string | null
  horaTermino: string | null
  estado: EstadoVisita
  hallazgos: number
}

export interface HallazgoTecnico {
  id: number
  loteUnidad: { id: number; descripcion: string }
  tipoRegistro: 'HALLAZGO' | 'NOTA_TECNICA'
  tipoHallazgo: { id: number; nombre: string } | null
  comentario: string | null
  fotos: FotoVisita[]
}

export interface HallazgoPrevencion {
  id: number
  categoria: { id: number; nombre: string }
  subcategoria: { id: number; nombre: string }
  nivelRiesgo: { id: number; nombre: string }
  plazoValor: number
  plazoUnidad: 'DIAS' | 'HORAS'
  comentario: string
  fotos: FotoVisita[]
  /** Solución registrada en la web (null/ausente = pendiente) — prevencion.md §11. */
  solucion?: { observacion: string; usuario: { nombre: string }; creadoEn: string } | null
}

export interface VisitaDetalle<H> extends Omit<VisitaLista, 'hallazgos'> {
  resumenFinal: string | null
  hallazgos: H[]
}

// ─── Registros (formularios) ─────────────────────────────────────────────────
export type TipoRespuesta = 'CHECKBOX' | 'SELECCION_MULTIPLE' | 'NUMERO' | 'TEXTO' | 'TEXTO_LARGO' | 'LOTE_UNIDAD'

export interface Pregunta {
  id: number
  orden: number
  texto: string
  tipoRespuesta: TipoRespuesta
  obligatoria: boolean
  permiteFoto: boolean
  fotoObligatoria: boolean
  opciones: string[]
}

export interface RespuestaPregunta {
  preguntaId: number
  valorTexto: string | null
  valorNumero: number | null
  valorCheckbox: string | null
  valorSeleccionMultiple: string[]
  valorLoteUnidadId: number | null
  valorLoteUnidad: { id: number; descripcion: string } | null
  fotos: FotoVisita[]
}

export interface RegistroDetalle {
  id: number
  fecha: string
  obra: ObraMini
  formulario: { id: number; codigo: string; nombre: string }
  estado: string
  cerrado: boolean
  fechaRevision: string | null
  preguntas: Pregunta[]
  respuestas: RespuestaPregunta[]
  unidades: { id: number; descripcion: string }[]
}

export interface RegistroLista {
  id: number
  fecha: string
  obra: ObraMini
  formulario: { id: number; codigo: string; nombre: string }
  /** Prevención: POR_APLICAR | VIGENTE | ATRASADO | COMPLETADO. Técnica: EN_PROGRESO | COMPLETADO | OBJETADO. */
  estado: string
  enProgreso?: boolean
  responsable?: string
  fechaRevision: string | null
}

/** Prefijo de API y permisos por área (mismas funciones que la web). */
export const AREA = {
  TECNICA: {
    nombre: 'Técnica',
    visitas: 'tecnica/visitas',
    fotosVisita: 'tecnica',
    registros: 'tecnica/registros',
    fnVisitas: 'TEC_INSPECCION',
    fnRegistros: 'TEC_REGISTROS',
  },
  PREVENCION: {
    nombre: 'Prevención',
    visitas: 'prevencion/visitas',
    fotosVisita: 'prevencion',
    registros: 'prevencion/registros',
    fnVisitas: 'PREV_INSPECCION',
    fnRegistros: 'PREV_REGISTROS',
  },
} as const

export function esArea(v: unknown): v is AreaCodigo {
  return v === 'TECNICA' || v === 'PREVENCION'
}

// ─── Paquete offline (GET /api/movil/paquete — Docs/app-movil-offline.md §5.1) ─
export interface ObraPaquete extends ObraMini {
  estado: string
  unidades: { id: number; descripcion: string }[]
}

export interface Paquete {
  version: number
  generadoEn: string
  ventana: { desde: string; hasta: string }
  me: import('./me').Me
  obras: ObraPaquete[]
  catalogos: {
    areas: Opcion[]
    categoriasPrevencion: (Opcion & { subcategorias: Opcion[] })[]
    nivelesRiesgo: Opcion[]
    tiposHallazgo: Opcion[]
  }
  formulariosTecnicos: { id: number; codigo: string; nombre: string; preguntas: Pregunta[] }[]
  registrosPrevencion: RegistroDetalle[]
  registrosTecnicos: RegistroDetalle[]
  visitas: { TECNICA: VisitaDetalle<HallazgoTecnico>[]; PREVENCION: VisitaDetalle<HallazgoPrevencion>[] }
  recortado: boolean
}

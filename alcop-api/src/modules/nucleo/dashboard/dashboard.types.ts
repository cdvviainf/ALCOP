import type { AreaProgramacion, EstadoObra } from '@prisma/client'

export interface CategoriaConteoDTO {
  id: number | null // null = hallazgos técnicos sin tipo asignado
  codigo: string
  nombre: string
  n: number
}

export interface AreaResumenDTO {
  visitas: number
  hallazgos: CategoriaConteoDTO[]
}

/**
 * Registros (formularios) por estado. Unidad: el formulario agendado en el calendario
 * (+ en Técnica, los registros directos que no calzan con ningún agendamiento).
 * - completados: registro CERRADO (en Técnica, sin respuestas No cumple).
 * - objetados: (solo Técnica) registro CERRADO con alguna respuesta No cumple.
 * - vencidos: sin cerrar y su plazo ya pasó (Prevención: el día; Técnica: término de la ventana).
 * - enProceso: registro en BORRADOR dentro del plazo.
 * - noIniciados: sin registro y dentro del plazo.
 */
export interface EstadosRegistroDTO {
  completados: number
  objetados: number
  enProceso: number
  vencidos: number
  noIniciados: number
  total: number
}

export interface RegistrosAreasDTO {
  /** null = el perfil no ve los registros de esa área. */
  tecnica: EstadosRegistroDTO | null
  prevencion: EstadosRegistroDTO | null
}

export interface ObraResumenDTO {
  id: number
  codigo: string
  nombre: string
  estado: EstadoObra
  /** Solo si el usuario puede ver Técnica. */
  tecnica: AreaResumenDTO | null
  /** Solo si el usuario puede ver Prevención. */
  prevencion: AreaResumenDTO | null
  registros: RegistrosAreasDTO
}

export interface AgendaItemDTO {
  id: number // FormularioProgramado.id (= id del registro de Prevención)
  area: AreaProgramacion
  /** Día agendado (Prevención) o inicio de la ventana (Técnica). YYYY-MM-DD */
  fecha: string
  /** Fecha límite: el mismo día (Prevención) o término de la ventana (Técnica). */
  vence: string
  enBorrador: boolean
  obra: { id: number; codigo: string; nombre: string }
  formulario: { id: number; codigo: string; nombre: string }
}

export interface DashboardDTO {
  hoy: string
  permisos: {
    tecnica: boolean
    prevencion: boolean
    agenda: AreaProgramacion[]
    /** Puede abrir el registro (llenado) desde la agenda: PREV_REGISTROS / TEC_REGISTROS. */
    registrar: AreaProgramacion[]
    /** Ve el estado de los registros del área: *_REGISTROS o *_PROGRAMACION. */
    registros: AreaProgramacion[]
  }
  obras: { total: number; porEstado: Record<EstadoObra, number> }
  tecnica: AreaResumenDTO | null
  prevencion: AreaResumenDTO | null
  /** Registros por estado, sumando todas las obras visibles. */
  registros: RegistrosAreasDTO
  porObra: ObraResumenDTO[]
  agenda: { dias: number; atrasadas: AgendaItemDTO[]; proximas: AgendaItemDTO[] }
}

/** Registros por mes (Docs/objetados-y-lotes.md §5.2). */
export interface RegistrosMensualesDTO {
  obraId: number | null
  /** Meses consecutivos 'YYYY-MM', el último es el mes actual. */
  meses: string[]
  /** null = el perfil no ve los registros del área. */
  tecnica: { total: number[]; completados: number[]; objetados: number[]; vencidos: number[] } | null
  prevencion: { total: number[]; vencidos: number[] } | null
}

export type EstadoRegistroLote = 'COMPLETADO' | 'OBJETADO' | 'EN_PROCESO' | 'VENCIDO' | 'NO_INICIADO'

export interface FormularioLoteDTO {
  formulario: { id: number; codigo: string; nombre: string }
  estado: EstadoRegistroLote
  /** Registro técnico de la unidad (null si no se ha aplicado). */
  registroId: number | null
  /** Día de aplicación del registro (YYYY-MM-DD, Santiago); null sin registro. */
  fecha: string | null
  cerrado: boolean
}

export interface LoteFilaDTO {
  /** null = registros sin unidad de lote ("Sin lote"). */
  unidad: { id: number; descripcion: string; tipoLote: string } | null
  completados: number
  objetados: number
  enProceso: number
  vencidos: number
  noIniciados: number
  formularios: FormularioLoteDTO[]
}

/** Detalle por lote de una obra (Docs/objetados-y-lotes.md §5.3). */
export interface LotesObraDTO {
  obra: { id: number; codigo: string; nombre: string }
  hoy: string
  lotes: LoteFilaDTO[]
}

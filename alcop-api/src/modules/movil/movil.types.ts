import type { NivelAcceso, TipoRespuesta } from '@prisma/client'
import type { RegistroDetalleDTO } from '../prevencion/registros/registros.types.js'
import type { VisitaDetalleDTO as VisitaPrevencionDTO } from '../prevencion/visitas/visitas.types.js'
import type { RegistroTecnicoDetalleDTO } from '../tecnica/registros/registros.types.js'
import type { VisitaDetalleDTO as VisitaTecnicaDTO } from '../tecnica/visitas/visitas.types.js'

/** Versión del formato del paquete: la app descarta un paquete de otra versión. */
export const VERSION_PAQUETE = 1

interface Opcion {
  id: number
  codigo?: string
  nombre: string
}

export interface PreguntaPaqueteDTO {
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
 * Paquete offline de la app móvil (Docs/app-movil-offline.md §5.1): todo lo que el
 * usuario necesita para trabajar sin conexión, ya acotado a sus permisos y obras.
 * Los detalles usan los MISMOS DTO que los endpoints de detalle, para que la app los
 * guarde tal cual en su caché.
 */
export interface PaqueteDTO {
  version: number
  generadoEn: string
  /** Ventana de la agenda de Prevención incluida (días YYYY-MM-DD, zona de la obra). */
  ventana: { desde: string; hasta: string }
  me: {
    id: string
    nombre: string
    email: string
    esAdmin: boolean
    perfil: { id: number; nombre: string } | null
    permisos: Record<string, NivelAcceso>
  }
  obras: Array<{
    id: number
    codigo: string
    nombre: string
    estado: string
    unidades: Array<{ id: number; descripcion: string }>
  }>
  catalogos: {
    areas: Opcion[]
    categoriasPrevencion: Array<Opcion & { subcategorias: Opcion[] }>
    nivelesRiesgo: Opcion[]
    tiposHallazgo: Opcion[]
  }
  /** Formularios técnicos que se pueden aplicar, con sus preguntas. */
  formulariosTecnicos: Array<{ id: number; codigo: string; nombre: string; preguntas: PreguntaPaqueteDTO[] }>
  /** Registros agendados de Prevención de la ventana (abiertos y cerrados). */
  registrosPrevencion: RegistroDetalleDTO[]
  /** Registros técnicos abiertos (borradores) de las obras del usuario. */
  registrosTecnicos: RegistroTecnicoDetalleDTO[]
  /** Visitas EN_CURSO del usuario. */
  visitas: { TECNICA: VisitaTecnicaDTO[]; PREVENCION: VisitaPrevencionDTO[] }
  /** true si algún listado llegó al tope y se recortó. */
  recortado: boolean
}

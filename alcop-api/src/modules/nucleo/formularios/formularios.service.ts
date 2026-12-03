import { Prisma, type NivelAcceso, type TipoRespuesta } from '@prisma/client'
import { BusinessError, ConflictError, ForbiddenError, NotFoundError } from '../../../shared/errors.js'
import { paginate } from '../../../shared/pagination.js'
import type { Paginated, PaginationQuery } from '../../../shared/pagination.js'
import { formulariosRepository } from './formularios.repository.js'
import {
  MSJ_CON_REGISTROS_ELIMINAR,
  MSJ_CON_REGISTROS_ESTRUCTURA,
  MSJ_ELIMINAR_ANTERIOR,
  MSJ_VERSION_ANTERIOR,
} from './formularios.mensajes.js'
import type { ActualizarFormularioInput, CrearFormularioInput } from './formularios.schema.js'
import type { FormularioDetalleDTO, FormularioDTO, PreguntaDTO } from './formularios.types.js'

/** Acceso del solicitante: admin (bypass) o mapa de permisos efectivos por función. */
export type Acceso = { esAdmin?: boolean; permisos?: Record<string, NivelAcceso> }

const FORM_FUNCION: Record<string, string> = {
  PREVENCION: 'PREV_FORMULARIOS',
  TECNICA: 'TEC_FORMULARIOS',
}

/** Nivel efectivo del solicitante sobre la función Formularios del área dada. */
function nivelFormulariosDeArea(acceso: Acceso, areaCodigo: string): NivelAcceso {
  if (acceso.esAdmin) return 'TOTAL'
  const codigo = FORM_FUNCION[areaCodigo]
  return (codigo ? acceso.permisos?.[codigo] : undefined) ?? 'SIN_ACCESO'
}

/**
 * Autorización dinámica (formularios-dinamicos.md §6): administrar la PLANTILLA
 * (crear/editar/eliminar formulario y preguntas) exige nivel TOTAL en la función
 * Formularios del Área del formulario. El área sale del dato.
 */
function exigirTotalEnArea(acceso: Acceso, areaCodigo: string) {
  if (nivelFormulariosDeArea(acceso, areaCodigo) !== 'TOTAL') {
    throw new ForbiddenError(
      `Se requiere acceso total en el área ${areaCodigo} para administrar sus formularios.`
    )
  }
}

type PreguntaRow = {
  id: number
  orden: number
  texto: string
  tipoRespuesta: TipoRespuesta
  obligatoria: boolean
  permiteFoto: boolean
  fotoObligatoria: boolean
  opciones: string[]
}
type FormularioRow = {
  id: number
  codigo: string
  nombre: string
  areaId: number
  categoriaId: number
  requiereObra: boolean
  activo: boolean
  creadoEn: Date
  version: number
  vigente: boolean
  familiaId: number | null
  area: { codigo: string; nombre: string }
  categoria: { nombre: string }
}

function preguntaToDTO(p: PreguntaRow): PreguntaDTO {
  return {
    id: p.id,
    orden: p.orden,
    texto: p.texto,
    tipoRespuesta: p.tipoRespuesta,
    obligatoria: p.obligatoria,
    permiteFoto: p.permiteFoto,
    fotoObligatoria: p.fotoObligatoria,
    opciones: p.opciones,
  }
}

function toDTO(row: FormularioRow, preguntasCount: number): FormularioDTO {
  return {
    id: row.id,
    codigo: row.codigo,
    nombre: row.nombre,
    areaId: row.areaId,
    areaCodigo: row.area.codigo,
    areaNombre: row.area.nombre,
    categoriaId: row.categoriaId,
    categoriaNombre: row.categoria.nombre,
    requiereObra: row.requiereObra,
    activo: row.activo,
    preguntas: preguntasCount,
    creadoEn: row.creadoEn.toISOString(),
    version: row.version,
    vigente: row.vigente,
    familiaId: row.familiaId ?? row.id,
  }
}

/** Detalle con la cuenta de registros vigentes (§15.1) y las versiones de su familia. */
async function detalleToDTO(row: FormularioRow & { preguntas: PreguntaRow[] }): Promise<FormularioDetalleDTO> {
  const [registros, versiones] = await Promise.all([
    formulariosRepository.contarRegistrosVigentes(row.id),
    formulariosRepository.versionesDeFamilia(row.familiaId ?? row.id),
  ])
  return {
    ...toDTO(row, row.preguntas.length),
    preguntas: row.preguntas.map(preguntaToDTO),
    tieneRespuestas: registros > 0,
    versiones: versiones.map((v) => ({ id: v.id, version: v.version, vigente: v.vigente, creadoEn: v.creadoEn.toISOString() })),
  }
}

function esConflictoUnico(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

/** Valida que la categoría exista y pertenezca al área del formulario. */
async function validarCategoria(categoriaId: number, areaId: number) {
  const categoria = await formulariosRepository.buscarCategoria(categoriaId)
  if (!categoria) throw new NotFoundError('Categoría de formulario', String(categoriaId))
  if (categoria.areaId !== areaId) {
    throw new ConflictError('La categoría no pertenece al área del formulario.')
  }
}

export const formulariosService = {
  async listar(
    pagination: PaginationQuery,
    acceso: Acceso,
    q?: string,
    areaId?: number,
    categoriaId?: number,
    soloVigentes = true
  ): Promise<Paginated<FormularioDTO>> {
    // Solo las áreas donde el solicitante tiene ≥ LECTURA (usuarios-perfiles.md §6).
    const codigosArea = (['PREVENCION', 'TECNICA'] as const).filter(
      (c) => nivelFormulariosDeArea(acceso, c) !== 'SIN_ACCESO'
    )
    const { rows, total } = await formulariosRepository.listar(pagination, q, areaId, categoriaId, codigosArea, soloVigentes)
    return paginate(
      rows.map((r) => toDTO(r, r._count.preguntas)),
      total,
      pagination
    )
  },

  async obtener(id: number, acceso: Acceso): Promise<FormularioDetalleDTO> {
    const row = await formulariosRepository.buscarPorId(id)
    if (!row) throw new NotFoundError('Formulario', String(id))
    // Visibilidad por área: sin acceso al área, 404 (no se revela su existencia).
    if (nivelFormulariosDeArea(acceso, row.area.codigo) === 'SIN_ACCESO') {
      throw new NotFoundError('Formulario', String(id))
    }
    return await detalleToDTO(row)
  },

  async crear(data: CrearFormularioInput, acceso: Acceso, usuarioId: string): Promise<FormularioDetalleDTO> {
    const area = await formulariosRepository.buscarArea(data.areaId)
    if (!area) throw new NotFoundError('Área', String(data.areaId))
    exigirTotalEnArea(acceso, area.codigo)
    await validarCategoria(data.categoriaId, data.areaId)

    if (await formulariosRepository.existeCodigo(data.codigo)) {
      throw new ConflictError(`Ya existe un formulario con el código ${data.codigo}.`)
    }
    try {
      const row = await formulariosRepository.crear(
        {
          codigo: data.codigo,
          nombre: data.nombre,
          areaId: data.areaId,
          categoriaId: data.categoriaId,
          // §5.1 / §6 (QA-FD-006/007): nace activa y ligada a obra.
          requiereObra: true,
          activo: true,
          creadoPor: usuarioId,
        },
        data.preguntas
      )
      return await detalleToDTO(row)
    } catch (err) {
      if (esConflictoUnico(err)) throw new ConflictError(`Ya existe un formulario con el código ${data.codigo}.`)
      throw err
    }
  },

  async actualizar(
    id: number,
    data: ActualizarFormularioInput,
    acceso: Acceso
  ): Promise<FormularioDetalleDTO> {
    const existente = await formulariosRepository.buscarPorId(id)
    if (!existente) throw new NotFoundError('Formulario', String(id))
    exigirTotalEnArea(acceso, existente.area.codigo)

    // Categoría nueva (si viene) debe pertenecer al área del formulario (inmutable).
    if (data.categoriaId !== undefined && data.categoriaId !== existente.categoriaId) {
      await validarCategoria(data.categoriaId, existente.areaId)
    }

    const familiaId = existente.familiaId ?? existente.id
    if (data.codigo && (await formulariosRepository.existeCodigo(data.codigo, familiaId))) {
      throw new ConflictError(`Ya existe un formulario con el código ${data.codigo}.`)
    }

    // Una versión anterior queda congelada: solo el texto y el orden de sus preguntas (§15.3).
    if (!existente.vigente) {
      const otros = Object.keys(data).filter((k) => k !== 'textos' && k !== 'orden')
      if (otros.length) throw new ConflictError(MSJ_VERSION_ANTERIOR)
    }

    // Con registros vigentes (en cualquier estado) no se agregan ni quitan preguntas ni
    // se cambia su tipo: solo su texto (§15.1). Para lo demás, una versión nueva.
    if (data.preguntas || data.preguntasNuevas) {
      const registros = await formulariosRepository.contarRegistrosVigentes(id)
      if (registros > 0) throw new ConflictError(MSJ_CON_REGISTROS_ESTRUCTURA(registros))
    }
    if (data.textos) {
      const ids = new Set(existente.preguntas.map((p) => p.id))
      if (data.textos.some((t) => !ids.has(t.id))) throw new NotFoundError('Pregunta', 'del formulario')
    }

    // Reordenar (formularios-dinamicos.md §14): `orden` cubre cada pregunta existente por id y cada nueva por
    // índice, una sola vez. Se admite con respuestas: estas apuntan a la pregunta por id.
    if (data.orden) {
      const existentes = new Set(existente.preguntas.map((p) => p.id))
      const nNuevas = data.preguntasNuevas?.length ?? 0
      const ids = data.orden.flatMap((o) => ('id' in o ? [o.id] : []))
      const nuevas = data.orden.flatMap((o) => ('nueva' in o ? [o.nueva] : []))
      const completo =
        ids.length === existentes.size &&
        new Set(ids).size === ids.length &&
        ids.every((pid) => existentes.has(pid)) &&
        nuevas.length === nNuevas &&
        new Set(nuevas).size === nuevas.length &&
        nuevas.every((n) => n < nNuevas)
      if (!completo) {
        throw new BusinessError(
          'ORDEN_INVALIDO',
          'El orden debe incluir cada pregunta del formulario (y cada pregunta nueva) exactamente una vez.',
          422
        )
      }
    }

    try {
      const row = await formulariosRepository.actualizar(
        id,
        {
          codigo: data.codigo,
          nombre: data.nombre,
          categoriaId: data.categoriaId,
          activo: data.activo,
        },
        data.preguntas,
        data.preguntasNuevas,
        data.orden,
        data.textos,
        familiaId,
        // Si se cambia algo más que texto/orden, dentro del lock se exige que siga vigente.
        Object.keys(data).some((k) => k !== 'textos' && k !== 'orden')
      )
      return await detalleToDTO(row)
    } catch (err) {
      if (esConflictoUnico(err)) throw new ConflictError('Ya existe un formulario con ese código.')
      throw err
    }
  },

  async eliminar(id: number, acceso: Acceso): Promise<void> {
    const existente = await formulariosRepository.buscarBasico(id)
    if (!existente) throw new NotFoundError('Formulario', String(id))
    exigirTotalEnArea(acceso, existente.area.codigo)
    // Solo la versión vigente (QA-VF-002); las anteriores conservan su historia.
    if (!existente.vigente) throw new ConflictError(MSJ_ELIMINAR_ANTERIOR)
    // Con registros vigentes (cualquier estado, salvo de agendamientos eliminados) no
    // se elimina — solo se desactiva (§15.1). El repositorio lo revalida dentro del lock.
    const registros = await formulariosRepository.contarRegistrosVigentes(id)
    if (registros > 0) throw new ConflictError(MSJ_CON_REGISTROS_ELIMINAR(registros))
    await formulariosRepository.softDelete(id)
  },

  /** Crea la versión siguiente desde la vigente (§15.2) y devuelve su detalle. */
  async nuevaVersion(id: number, acceso: Acceso, usuarioId: string): Promise<FormularioDetalleDTO> {
    const existente = await formulariosRepository.buscarBasico(id)
    if (!existente) throw new NotFoundError('Formulario', String(id))
    exigirTotalEnArea(acceso, existente.area.codigo)
    const nuevoId = await formulariosRepository.crearVersion(id, usuarioId)
    if (!nuevoId) throw new NotFoundError('Formulario', String(id))
    const row = await formulariosRepository.buscarPorId(nuevoId)
    return detalleToDTO(row!)
  },

  async listarOpciones(q?: string): Promise<Array<{ id: number; codigo: string; nombre: string }>> {
    return formulariosRepository.listarOpciones(q)
  },
}

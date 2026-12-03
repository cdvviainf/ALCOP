import type { Prisma } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import type { PaginationQuery } from '../../../shared/pagination.js'
import { toPrismaRange } from '../../../shared/pagination.js'
import { ConflictError, NotFoundError } from '../../../shared/errors.js'
import {
  MSJ_CON_REGISTROS_ELIMINAR,
  MSJ_CON_REGISTROS_ESTRUCTURA,
  MSJ_ELIMINAR_ANTERIOR,
  MSJ_VERSION_ANTERIOR,
} from './formularios.mensajes.js'
import type { OrdenPreguntaInput, PreguntaInput } from './formularios.schema.js'

const detalleInclude = {
  area: { select: { codigo: true, nombre: true } },
  categoria: { select: { nombre: true } },
  preguntas: { orderBy: { orden: 'asc' } },
  _count: { select: { respuestas: true } },
} as const

/** Mapea preguntas de entrada a filas Prisma (orden = posición; opciones solo si aplica). */
function preguntasCreate(preguntas: PreguntaInput[], ordenInicial = 1) {
  return preguntas.map((p, i) => ({
    orden: ordenInicial + i,
    texto: p.texto,
    tipoRespuesta: p.tipoRespuesta,
    obligatoria: p.obligatoria,
    permiteFoto: p.permiteFoto,
    // Foto obligatoria solo si además permite foto.
    fotoObligatoria: p.permiteFoto ? p.fotoObligatoria : false,
    opciones: p.tipoRespuesta === 'SELECCION_MULTIPLE' ? p.opciones : [],
  }))
}

type DbClient = Prisma.TransactionClient | typeof prisma

/**
 * Traslada a la versión `destinoId` el uso de su familia (§15.2): agendamientos vivos
 * sin registro, vínculos con procedimientos y permisos por usuario.
 */
async function trasladarUso(tx: Prisma.TransactionClient, familiaId: number, destinoId: number) {
  const familia = (await tx.formulario.findMany({ where: { OR: [{ id: familiaId }, { familiaId }] }, select: { id: true } })).map((f) => f.id)
  const otras = familia.filter((x) => x !== destinoId)
  if (!otras.length) return
  await tx.formularioProgramado.updateMany({
    where: { formularioId: { in: otras }, eliminadoEn: null, respuesta: { is: null } },
    data: { formularioId: destinoId },
  })
  const vinculos = await tx.procedimientoFormulario.findMany({ where: { formularioId: { in: otras } }, select: { id: true, procedimientoId: true } })
  for (const v of vinculos) {
    const ya = await tx.procedimientoFormulario.findFirst({ where: { procedimientoId: v.procedimientoId, formularioId: destinoId }, select: { id: true } })
    if (ya) await tx.procedimientoFormulario.delete({ where: { id: v.id } })
    else await tx.procedimientoFormulario.update({ where: { id: v.id }, data: { formularioId: destinoId } })
  }
  // Los permisos se mueven (no se copian): quedan solo en la versión vigente (QA-VF-003).
  const permisos = await tx.formularioPermiso.findMany({ where: { formularioId: { in: otras } } })
  for (const p of permisos) {
    await tx.formularioPermiso.upsert({
      where: { formularioId_usuarioId: { formularioId: destinoId, usuarioId: p.usuarioId } },
      update: {},
      create: { formularioId: destinoId, usuarioId: p.usuarioId, puedeVer: p.puedeVer, puedeEditar: p.puedeEditar },
    })
  }
  await tx.formularioPermiso.deleteMany({ where: { formularioId: { in: otras } } })
}

/** Bloquea la fila del formulario (serializa ediciones, versiones y creación de registros). */
async function lockFormulario(tx: Prisma.TransactionClient, id: number) {
  await tx.$queryRaw`SELECT id FROM "Formulario" WHERE id = ${id} FOR UPDATE`
}

/** Registros vigentes dentro del lock (QA-VF-001): con alguno, no se toca la estructura. */
async function exigirSinRegistros(tx: Prisma.TransactionClient, id: number, mensaje: (n: number) => string) {
  const n = await formulariosRepository.contarRegistrosVigentes(id, tx)
  if (n > 0) throw new ConflictError(mensaje(n))
}


/** Acceso a datos de Formulario y sus preguntas (CLAUDE.md §12.2). */
export const formulariosRepository = {
  async listar(
    pagination: PaginationQuery,
    q?: string,
    areaId?: number,
    categoriaId?: number,
    codigosArea?: string[],
    soloVigentes = true
  ) {
    const where: Prisma.FormularioWhereInput = {
      eliminadoEn: null,
      ...(soloVigentes ? { vigente: true } : {}),
      ...(q
        ? {
            OR: [
              { nombre: { contains: q, mode: 'insensitive' } },
              { codigo: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(areaId ? { areaId } : {}),
      ...(categoriaId ? { categoriaId } : {}),
      // Restringe a las áreas accesibles del solicitante (visibilidad §6).
      ...(codigosArea ? { area: { codigo: { in: codigosArea } } } : {}),
    }
    const { skip, take } = toPrismaRange(pagination)
    const [rows, total] = await prisma.$transaction([
      prisma.formulario.findMany({
        where,
        skip,
        take,
        orderBy: { id: 'desc' },
        include: {
          area: { select: { codigo: true, nombre: true } },
          categoria: { select: { nombre: true } },
          _count: { select: { preguntas: true } },
        },
      }),
      prisma.formulario.count({ where }),
    ])
    return { rows, total }
  },

  async buscarPorId(id: number) {
    return prisma.formulario.findFirst({ where: { id, eliminadoEn: null }, include: detalleInclude })
  },

  /** Fila con el código de área, sin preguntas (para chequeos de autorización/estado). */
  async buscarBasico(id: number) {
    return prisma.formulario.findFirst({
      where: { id, eliminadoEn: null },
      select: { id: true, areaId: true, vigente: true, area: { select: { codigo: true } } },
    })
  },

  async buscarArea(areaId: number) {
    return prisma.area.findUnique({ where: { id: areaId }, select: { id: true, codigo: true, nombre: true } })
  },

  async buscarCategoria(categoriaId: number) {
    return prisma.categoriaFormulario.findFirst({
      where: { id: categoriaId, eliminadoEn: null },
      select: { id: true, areaId: true },
    })
  },

  /** ¿Otro formulario (de otra familia) usa el código? Las versiones de una familia lo comparten. */
  async existeCodigo(codigo: string, exceptoFamiliaId?: number) {
    const existe = await prisma.formulario.findFirst({
      where: {
        codigo,
        eliminadoEn: null,
        ...(exceptoFamiliaId ? { NOT: { OR: [{ id: exceptoFamiliaId }, { familiaId: exceptoFamiliaId }] } } : {}),
      },
      select: { id: true },
    })
    return existe !== null
  },

  async contarRespuestas(formularioId: number) {
    return prisma.respuestaFormulario.count({ where: { formularioId } })
  },

  /**
   * Registros vigentes del formulario (§15.1): en cualquier estado, salvo los de un
   * agendamiento eliminado.
   */
  async contarRegistrosVigentes(formularioId: number, db: DbClient = prisma) {
    return db.respuestaFormulario.count({
      where: { formularioId, OR: [{ formularioProgramadoId: null }, { formularioProgramado: { eliminadoEn: null } }] },
    })
  },

  /** Versiones vivas de una familia, de la más nueva a la más antigua. */
  async versionesDeFamilia(familiaId: number) {
    return prisma.formulario.findMany({
      where: { eliminadoEn: null, OR: [{ id: familiaId }, { familiaId }] },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, vigente: true, creadoEn: true },
    })
  },

  /**
   * Crea la versión siguiente de la vigente `id` (§15.2): clona formulario y preguntas,
   * deja la anterior no vigente y le traslada los agendamientos sin registro, los
   * vínculos con procedimientos y los permisos por usuario.
   */
  async crearVersion(id: number, creadoPor: string) {
    return prisma.$transaction(async (tx) => {
      await lockFormulario(tx, id)
      const actual = await tx.formulario.findFirst({ where: { id, eliminadoEn: null }, include: { preguntas: { orderBy: { orden: 'asc' } } } })
      if (!actual) return null
      if (!actual.vigente) throw new ConflictError('Solo se puede crear una versión nueva desde la versión vigente.')
      const familiaId = actual.familiaId ?? actual.id
      const max = await tx.formulario.aggregate({ where: { OR: [{ id: familiaId }, { familiaId }] }, _max: { version: true } })
      const nueva = await tx.formulario.create({
        data: {
          codigo: actual.codigo,
          nombre: actual.nombre,
          areaId: actual.areaId,
          categoriaId: actual.categoriaId,
          requiereObra: actual.requiereObra,
          activo: actual.activo,
          creadoPor,
          version: (max._max.version ?? actual.version) + 1,
          familiaId,
          vigente: true,
          preguntas: {
            create: actual.preguntas.map((p) => ({
              orden: p.orden,
              texto: p.texto,
              tipoRespuesta: p.tipoRespuesta,
              obligatoria: p.obligatoria,
              permiteFoto: p.permiteFoto,
              fotoObligatoria: p.fotoObligatoria,
              opciones: p.opciones,
            })),
          },
        },
        select: { id: true },
      })
      await tx.formulario.update({ where: { id: actual.id }, data: { vigente: false } })
      await trasladarUso(tx, familiaId, nueva.id)
      return nueva.id
    })
  },

  async crear(
    data: {
      codigo: string
      nombre: string
      areaId: number
      categoriaId: number
      requiereObra: boolean
      activo: boolean
      creadoPor: string
    },
    preguntas: PreguntaInput[]
  ) {
    return prisma.formulario.create({
      data: { ...data, preguntas: { create: preguntasCreate(preguntas) } },
      include: detalleInclude,
    })
  },

  async actualizar(
    id: number,
    data: {
      codigo?: string
      nombre?: string
      categoriaId?: number
      requiereObra?: boolean
      activo?: boolean
    },
    preguntas?: PreguntaInput[],
    preguntasNuevas?: PreguntaInput[],
    orden?: OrdenPreguntaInput[],
    textos?: Array<{ id: number; texto: string }>,
    familiaId?: number,
    exigirVigente = false
  ) {
    // Si vienen preguntas, se reemplaza el set completo (borra + recrea) en una
    // transacción. El service ya garantizó que el formulario no tiene respuestas.
    // `preguntasNuevas` en cambio se agregan conservando las existentes; con `orden`
    // se reasigna la posición de todas (existentes por id, nuevas por índice).
    return prisma.$transaction(async (tx) => {
      // Lock primero y revalidación dentro (QA-VF-001): una creación de registro o de
      // versión en curso termina antes, y lo que valida el service sigue siendo cierto.
      await lockFormulario(tx, id)
      if (exigirVigente) {
        const f = await tx.formulario.findUnique({ where: { id }, select: { vigente: true } })
        if (!f?.vigente) throw new ConflictError(MSJ_VERSION_ANTERIOR)
      }
      if (preguntas || preguntasNuevas?.length) await exigirSinRegistros(tx, id, MSJ_CON_REGISTROS_ESTRUCTURA)
      if (preguntas) await tx.pregunta.deleteMany({ where: { formularioId: id } })
      // Solo el texto (permitido aunque haya registros — §15.1).
      for (const t of textos ?? []) {
        const r = await tx.pregunta.updateMany({ where: { id: t.id, formularioId: id }, data: { texto: t.texto } })
        if (r.count === 0) throw new ConflictError('Una de las preguntas ya no pertenece al formulario. Recarga e intenta de nuevo.')
      }
      if (data.codigo !== undefined && familiaId !== undefined) await this.actualizarCodigoFamilia(tx, familiaId, data.codigo)
      // Ids actuales DENTRO del lock: `orden` debe cubrirlos exactamente.
      if (orden) {
        const actuales = await tx.pregunta.findMany({ where: { formularioId: id }, select: { id: true } })
        const pedidos = orden.flatMap((o) => ('id' in o ? [o.id] : []))
        const set = new Set(actuales.map((p) => p.id))
        if (pedidos.length !== set.size || pedidos.some((pid) => !set.has(pid))) {
          throw new ConflictError('Las preguntas del formulario cambiaron mientras editabas. Recarga e intenta de nuevo.')
        }
      }

      const max = preguntasNuevas?.length
        ? (await tx.pregunta.aggregate({ where: { formularioId: id }, _max: { orden: true } }))._max.orden ?? 0
        : 0
      const nuevasIds: number[] = []
      for (const fila of preguntasCreate(preguntasNuevas ?? [], max + 1)) {
        const creada = await tx.pregunta.create({ data: { ...fila, formularioId: id }, select: { id: true } })
        nuevasIds.push(creada.id)
      }

      if (orden) {
        // `orden` es la posición 1..N en la lista final (el service ya validó que
        // cubre todas las existentes y cada nueva exactamente una vez).
        for (const [i, o] of orden.entries()) {
          const preguntaId = 'id' in o ? o.id : nuevasIds[o.nueva]
          await tx.pregunta.update({ where: { id: preguntaId }, data: { orden: i + 1 } })
        }
      }

      return tx.formulario.update({
        where: { id },
        data: {
          ...(data.codigo !== undefined ? { codigo: data.codigo } : {}),
          ...(data.nombre !== undefined ? { nombre: data.nombre } : {}),
          ...(data.categoriaId !== undefined ? { categoriaId: data.categoriaId } : {}),
          ...(data.requiereObra !== undefined ? { requiereObra: data.requiereObra } : {}),
          ...(data.activo !== undefined ? { activo: data.activo } : {}),
          ...(preguntas ? { preguntas: { create: preguntasCreate(preguntas) } } : {}),
        },
        include: detalleInclude,
      })
    })
  },

  /**
   * Soft delete. Si era la versión vigente de una familia con versiones anteriores,
   * la anterior vuelve a ser vigente y recupera su uso (§15.2).
   */
  async softDelete(id: number) {
    // El modelo Formulario solo tiene `eliminadoEn` (sin `eliminadoPor`/audit —
    // retrofit de auditoría pendiente, ver nucleo-compartido.md §10).
    return prisma.$transaction(async (tx) => {
      // Revalida dentro del lock (QA-VF-001/002): solo la vigente y sin registros.
      await lockFormulario(tx, id)
      const actual = await tx.formulario.findFirst({ where: { id, eliminadoEn: null }, select: { vigente: true } })
      if (!actual) throw new NotFoundError('Formulario', String(id))
      if (!actual.vigente) throw new ConflictError(MSJ_ELIMINAR_ANTERIOR)
      await exigirSinRegistros(tx, id, MSJ_CON_REGISTROS_ELIMINAR)
      const f = await tx.formulario.update({ where: { id }, data: { eliminadoEn: new Date(), vigente: false }, select: { id: true, familiaId: true } })
      const familiaId = f.familiaId ?? f.id
      const previa = await tx.formulario.findFirst({
        where: { eliminadoEn: null, OR: [{ id: familiaId }, { familiaId }] },
        orderBy: { version: 'desc' },
        select: { id: true, vigente: true },
      })
      if (previa && !previa.vigente) {
        await tx.formulario.update({ where: { id: previa.id }, data: { vigente: true } })
        await trasladarUso(tx, familiaId, previa.id)
      }
    })
  },

  /** Código compartido por toda la familia (§15.2): se cambia en todas las versiones. */
  async actualizarCodigoFamilia(tx: Prisma.TransactionClient, familiaId: number, codigo: string) {
    await tx.formulario.updateMany({ where: { OR: [{ id: familiaId }, { familiaId }] }, data: { codigo } })
  },

  // ─── Picker (para vincular formularios a un procedimiento) ─────────────────
  async listarOpciones(q?: string) {
    const where: Prisma.FormularioWhereInput = {
      eliminadoEn: null,
      activo: true,
      vigente: true,
      ...(q
        ? {
            OR: [
              { nombre: { contains: q, mode: 'insensitive' } },
              { codigo: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    }
    return prisma.formulario.findMany({
      where,
      take: 100,
      orderBy: { id: 'desc' },
      select: { id: true, codigo: true, nombre: true },
    })
  },
}

import { Prisma, type UsoIA } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'

const conUsos = { asignaciones: { select: { uso: true } } } satisfies Prisma.ProveedorIAInclude

/** Acceso a datos de ProveedorIA y AsignacionUsoIA (CLAUDE.md §12.2). */
export const iaRepository = {
  listar() {
    return prisma.proveedorIA.findMany({
      where: { eliminadoEn: null },
      include: conUsos,
      orderBy: [{ activo: 'desc' }, { nombre: 'asc' }],
    })
  },

  buscarPorId(id: number) {
    return prisma.proveedorIA.findFirst({ where: { id, eliminadoEn: null }, include: conUsos })
  },

  existeNombre(nombre: string, excluirId?: number) {
    return prisma.proveedorIA.count({
      where: {
        eliminadoEn: null,
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(excluirId ? { id: { not: excluirId } } : {}),
      },
    })
  },

  crear(data: Prisma.ProveedorIAUncheckedCreateInput) {
    return prisma.proveedorIA.create({ data, include: conUsos })
  },

  actualizar(id: number, data: Prisma.ProveedorIAUncheckedUpdateInput) {
    return prisma.proveedorIA.update({ where: { id }, data, include: conUsos })
  },

  eliminar(id: number, eliminadoPor: string) {
    return prisma.proveedorIA.update({
      where: { id },
      data: { eliminadoEn: new Date(), eliminadoPor, activo: false },
    })
  },

  registrarPrueba(id: number, ok: boolean, mensaje: string) {
    return prisma.proveedorIA.update({
      where: { id },
      data: { ultimaPruebaEn: new Date(), ultimaPruebaOk: ok, ultimaPruebaMsg: mensaje.slice(0, 500) },
    })
  },

  /**
   * Gasto del mes calendario en curso, en hora de Chile (§11 P-4). creadoEn se guarda
   * en UTC sin zona: el inicio de mes local se lleva a UTC para comparar.
   */
  async consumoMes(ids: number[]) {
    if (!ids.length) return new Map<number, { costoUsd: number; llamadas: number; tokensEntrada: number; tokensSalida: number }>()
    const filas = await prisma.$queryRaw<
      Array<{ id: number; costo: Prisma.Decimal | null; llamadas: bigint; te: bigint | null; ts: bigint | null }>
    >`
      SELECT "proveedorIAId" AS id, SUM("costoUsd") AS costo, COUNT(*) AS llamadas,
             SUM("tokensEntrada") AS te, SUM("tokensSalida") AS ts
      FROM "ConsumoIA"
      WHERE "proveedorIAId" IN (${Prisma.join(ids)})
        AND "creadoEn" >= ((date_trunc('month', now() AT TIME ZONE 'America/Santiago') AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC')
      GROUP BY "proveedorIAId"`
    return new Map(
      filas.map((f) => [
        f.id,
        { costoUsd: Number(f.costo ?? 0), llamadas: Number(f.llamadas), tokensEntrada: Number(f.te ?? 0), tokensSalida: Number(f.ts ?? 0) },
      ])
    )
  },

  registrarConsumo(data: Prisma.ConsumoIAUncheckedCreateInput) {
    return prisma.consumoIA.create({ data })
  },

  listarAsignaciones() {
    return prisma.asignacionUsoIA.findMany({
      include: { proveedorIA: { select: { id: true, nombre: true, proveedor: true, modelo: true } } },
    })
  },

  buscarAsignacion(uso: UsoIA) {
    return prisma.asignacionUsoIA.findUnique({ where: { uso }, include: { proveedorIA: true } })
  },

  asignar(uso: UsoIA, proveedorIAId: number, actualizadoPor: string) {
    return prisma.asignacionUsoIA.upsert({
      where: { uso },
      create: { uso, proveedorIAId, actualizadoPor },
      update: { proveedorIAId, actualizadoPor },
    })
  },

  quitarAsignacion(uso: UsoIA) {
    return prisma.asignacionUsoIA.deleteMany({ where: { uso } })
  },
}

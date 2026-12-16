import type { Prisma, UsoIA } from '@prisma/client'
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

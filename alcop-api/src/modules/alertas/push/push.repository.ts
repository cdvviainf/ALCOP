import type { AreaProgramacion, PlataformaPush } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'

/** Acceso a datos de notificaciones push (CLAUDE.md §12.2). */
export const pushRepository = {
  /**
   * Registra (o reactiva) el token del dispositivo para el usuario. El token es
   * único: si el teléfono lo tenía otro usuario, pasa al que inició sesión ahora.
   */
  async registrar(usuarioId: string, token: string, plataforma: PlataformaPush) {
    return prisma.dispositivoPush.upsert({
      where: { token },
      create: { usuarioId, token, plataforma, creadoPor: usuarioId },
      update: { usuarioId, plataforma, eliminadoEn: null, eliminadoPor: null },
      select: { id: true, token: true, plataforma: true },
    })
  },

  /** Baja del token (al cerrar sesión). Solo el dueño actual puede darlo de baja. */
  async quitar(usuarioId: string, token: string) {
    return prisma.dispositivoPush.updateMany({
      where: { token, usuarioId, eliminadoEn: null },
      data: { eliminadoEn: new Date(), eliminadoPor: usuarioId },
    })
  },

  /** Baja de tokens que Expo informó como no registrados (app desinstalada, etc.). */
  async desactivarTokens(tokens: string[]) {
    if (!tokens.length) return
    await prisma.dispositivoPush.updateMany({
      where: { token: { in: tokens }, eliminadoEn: null },
      data: { eliminadoEn: new Date(), eliminadoPor: 'expo:DeviceNotRegistered' },
    })
  },

  /** Tokens vivos de usuarios activos. */
  async tokensDe(usuarioIds: string[]) {
    if (!usuarioIds.length) return []
    return prisma.dispositivoPush.findMany({
      where: {
        usuarioId: { in: usuarioIds },
        eliminadoEn: null,
        usuario: { activo: true, eliminadoEn: null },
      },
      select: { token: true, usuarioId: true },
    })
  },

  /** Titulares vivos de la obra (Administrador, Jefe de Terreno, Prevencionista). */
  async titularesDeObra(obraId: number) {
    const rows = await prisma.obraTitular.findMany({
      where: { obraId, eliminadoEn: null, usuario: { activo: true, eliminadoEn: null } },
      select: { usuarioId: true },
    })
    return [...new Set(rows.map((r) => r.usuarioId))]
  },

  async nombreUsuario(usuarioId: string) {
    const u = await prisma.usuario.findUnique({ where: { id: usuarioId }, select: { nombre: true } })
    return u?.nombre ?? null
  },

  async visitaParaAviso(area: AreaProgramacion, id: number) {
    const select = {
      id: true,
      obra: { select: { id: true, nombre: true } },
      usuario: { select: { nombre: true } },
      _count: { select: { hallazgos: { where: { eliminadoEn: null } } } },
    } as const
    return area === 'TECNICA'
      ? prisma.visitaTecnica.findUnique({ where: { id }, select })
      : prisma.visitaPrevencion.findUnique({ where: { id }, select })
  },

  /** Por id (Técnica, aplicación directa) o por el formulario agendado (Prevención). */
  async respuestaParaAviso(where: { id: number } | { formularioProgramadoId: number }) {
    return prisma.respuestaFormulario.findUnique({
      where,
      select: {
        id: true,
        formularioProgramadoId: true,
        obra: { select: { id: true, nombre: true } },
        formulario: { select: { codigo: true, nombre: true } },
      },
    })
  },

  /**
   * Formularios agendados sin cerrar (sin respuesta o en BORRADOR) con responsable,
   * que ya empezaron o empiezan hasta `hasta`. El service clasifica hoy/mañana/atrasados.
   */
  async agendaPendiente(hasta: Date) {
    return prisma.formularioProgramado.findMany({
      where: {
        eliminadoEn: null,
        formulario: { eliminadoEn: null, activo: true },
        programacion: {
          eliminadoEn: null,
          usuarioId: { not: null },
          obra: { eliminadoEn: null },
        },
        AND: [
          { OR: [{ programacion: { fecha: { lte: hasta } } }, { fechaInicio: { lte: hasta } }] },
          { OR: [{ respuesta: { is: null } }, { respuesta: { is: { estado: 'BORRADOR' } } }] },
        ],
      },
      select: {
        id: true,
        fechaInicio: true,
        fechaTermino: true,
        formulario: { select: { codigo: true, nombre: true } },
        programacion: {
          select: { area: true, fecha: true, usuarioId: true, obra: { select: { id: true, nombre: true } } },
        },
      },
    })
  },

  /** Usuarios con su perfil (para resolver permisos) y sus obras con acceso vivo. */
  async usuariosParaAgenda(usuarioIds: string[]) {
    if (!usuarioIds.length) return []
    return prisma.usuario.findMany({
      where: { id: { in: usuarioIds }, activo: true, eliminadoEn: null },
      select: {
        id: true,
        esAdmin: true,
        obras: { where: { eliminadoEn: null }, select: { obraId: true } },
        perfil: {
          select: {
            areaPrevencion: true,
            areaTecnica: true,
            permisos: { select: { nivel: true, funcion: { select: { codigo: true, area: true } } } },
          },
        },
      },
    })
  },
}

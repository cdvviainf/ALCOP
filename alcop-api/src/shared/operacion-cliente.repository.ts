import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'

type DbClient = Prisma.TransactionClient | typeof prisma

/** Marca de una foto enviada por la app (con clienteId) que luego se borró físicamente. */
const FOTO_ELIMINADA = 'FOTO_ELIMINADA'

/** Dónde vivía la foto borrada: obra + entidad padre (hallazgo, o pregunta de un registro). */
export interface ContextoFotoEliminada {
  obraId: number
  hallazgoId?: number
  respuestaFormularioId?: number
  formularioProgramadoId?: number | null
  preguntaId?: number
}

export interface FotoEliminada {
  usuarioId: string
  contexto: ContextoFotoEliminada | null
}

/**
 * Las fotos se borran físicamente (con su binario), así que su `clienteId` se pierde.
 * Se recuerda en `OperacionCliente` (autor, padre y obra) para que un reintento de la
 * subida no la vuelva a crear: responde 404 solo si es el mismo autor, el mismo padre y
 * conserva acceso a la obra (Docs/app-movil-offline.md §12 — QA-OFF-API-009/003).
 */
export const operacionClienteRepository = {
  async registrarFotoEliminada(
    db: DbClient,
    foto: { id: number; clienteId: string | null; creadoPor: string | null },
    contexto: ContextoFotoEliminada
  ) {
    if (!foto.clienteId) return
    await db.operacionCliente.upsert({
      where: { clienteId: foto.clienteId },
      update: {},
      create: {
        clienteId: foto.clienteId,
        tipo: FOTO_ELIMINADA,
        usuarioId: foto.creadoPor ?? '',
        entidadId: foto.id,
        contexto: contexto as unknown as Prisma.InputJsonValue,
      },
    })
  },

  async fotoEliminada(clienteId: string): Promise<FotoEliminada | null> {
    const op = await prisma.operacionCliente.findUnique({
      where: { clienteId },
      select: { tipo: true, usuarioId: true, contexto: true },
    })
    if (op?.tipo !== FOTO_ELIMINADA) return null
    return { usuarioId: op.usuarioId, contexto: (op.contexto as ContextoFotoEliminada | null) ?? null }
  },
}

import type { FastifyInstance } from 'fastify'
import { requireAuth } from '../../plugins/auth-guard.js'
import { movilController } from './movil.controller.js'

/**
 * App móvil (Docs/app-movil-offline.md). Montado bajo /api/movil. Cualquier usuario
 * autenticado: el contenido se acota a sus obras (UsuarioObra; esAdmin todas) y a las
 * funciones que su perfil permite. No recibe parámetros (nada que validar).
 */
export default async function movilRoutes(app: FastifyInstance) {
  app.get(
    '/paquete',
    { preHandler: [requireAuth], schema: { tags: ['movil'], summary: 'Paquete para trabajar sin conexión' } },
    movilController.paquete
  )
}

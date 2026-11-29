import type { FastifyInstance } from 'fastify'
import { requireAuth } from '../../../plugins/auth-guard.js'
import { pushController } from './push.controller.js'

/**
 * Dispositivos push del usuario de la sesión (Docs/app-movil.md §7). Montadas bajo
 * /api/usuarios (ver server.ts): cualquier usuario autenticado gestiona los suyos.
 */
export default async function pushRoutes(app: FastifyInstance) {
  app.post(
    '/me/dispositivos',
    { preHandler: [requireAuth], schema: { tags: ['usuarios'], summary: 'Registrar dispositivo para notificaciones push' } },
    pushController.registrar
  )
  app.delete(
    '/me/dispositivos',
    { preHandler: [requireAuth], schema: { tags: ['usuarios'], summary: 'Dar de baja el dispositivo (cerrar sesión)' } },
    pushController.quitar
  )
}

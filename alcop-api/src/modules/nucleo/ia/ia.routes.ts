import type { FastifyInstance } from 'fastify'
import { requireAdmin, requireAuth } from '../../../plugins/auth-guard.js'
import { iaController } from './ia.controller.js'

const admin = [requireAuth, requireAdmin]
const tags = ['nucleo']

/**
 * Maestro de Proveedores de IA y asignación por uso (Docs/ia-proveedores.md §8).
 * Montado bajo /api/nucleo. Solo administradores (D-1), salvo `/disponible`.
 */
export default async function iaRoutes(app: FastifyInstance) {
  app.get('/ia/proveedores', { preHandler: admin, schema: { tags, summary: 'Listar configuraciones de IA' } }, iaController.listar)
  app.get('/ia/proveedores/:id', { preHandler: admin, schema: { tags, summary: 'Detalle de configuración de IA' } }, iaController.obtener)
  app.post('/ia/proveedores', { preHandler: admin, schema: { tags, summary: 'Crear configuración de IA' } }, iaController.crear)
  app.patch('/ia/proveedores/:id', { preHandler: admin, schema: { tags, summary: 'Actualizar configuración de IA' } }, iaController.actualizar)
  app.delete('/ia/proveedores/:id', { preHandler: admin, schema: { tags, summary: 'Eliminar configuración de IA (soft delete)' } }, iaController.eliminar)
  app.post('/ia/proveedores/:id/probar', { preHandler: admin, schema: { tags, summary: 'Probar conexión con el proveedor' } }, iaController.probar)

  app.get('/ia/usos', { preHandler: admin, schema: { tags, summary: 'Usos de IA y su configuración asignada' } }, iaController.listarUsos)
  app.put('/ia/usos/:uso', { preHandler: admin, schema: { tags, summary: 'Asignar configuración a un uso' } }, iaController.asignarUso)
  app.delete('/ia/usos/:uso', { preHandler: admin, schema: { tags, summary: 'Quitar la asignación de un uso' } }, iaController.quitarUso)
  app.get(
    '/ia/usos/:uso/disponible',
    { preHandler: [requireAuth], schema: { tags, summary: '¿Está disponible la IA para este uso?' } },
    iaController.disponible
  )
}

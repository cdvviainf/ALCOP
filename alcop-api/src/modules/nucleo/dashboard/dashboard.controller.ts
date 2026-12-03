import type { FastifyReply, FastifyRequest } from 'fastify'
import { alcanceDe } from '../../../shared/obra-alcance.js'
import { dashboardQuerySchema, obraParamSchema, registrosMensualesQuerySchema } from './dashboard.schema.js'
import { dashboardService } from './dashboard.service.js'

/** Controlador thin (CLAUDE.md §12.5). */
export const dashboardController = {
  async obtener(request: FastifyRequest, reply: FastifyReply) {
    const { dias } = dashboardQuerySchema.parse(request.query)
    const data = await dashboardService.obtener({ alcance: alcanceDe(request), permisos: request.permisos ?? {} }, dias)
    return reply.send(data)
  },

  async registrosMensuales(request: FastifyRequest, reply: FastifyReply) {
    const { obraId, meses } = registrosMensualesQuerySchema.parse(request.query)
    const ctx = { alcance: alcanceDe(request), permisos: request.permisos ?? {} }
    return reply.send(await dashboardService.registrosMensuales(ctx, meses, obraId))
  },

  async lotesDeObra(request: FastifyRequest, reply: FastifyReply) {
    const { obraId } = obraParamSchema.parse(request.params)
    const ctx = { alcance: alcanceDe(request), permisos: request.permisos ?? {} }
    return reply.send(await dashboardService.lotesDeObra(ctx, obraId))
  },
}

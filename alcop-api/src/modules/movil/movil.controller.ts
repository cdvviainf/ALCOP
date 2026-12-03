import type { FastifyReply, FastifyRequest } from 'fastify'
import { alcanceDe } from '../../shared/obra-alcance.js'
import { movilService } from './movil.service.js'

/** Controladores thin (CLAUDE.md §12.5). */
export const movilController = {
  async paquete(request: FastifyRequest, reply: FastifyReply) {
    const alcance = alcanceDe(request)
    reply.header('Cache-Control', 'no-store')
    return reply.send(await movilService.paquete({ alcance, permisos: request.permisos ?? {} }))
  },
}

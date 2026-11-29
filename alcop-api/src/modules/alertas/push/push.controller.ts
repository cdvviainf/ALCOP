import type { FastifyReply, FastifyRequest } from 'fastify'
import { UnauthorizedError } from '../../../shared/errors.js'
import { quitarDispositivoSchema, registrarDispositivoSchema } from './push.schema.js'
import { pushService } from './push.service.js'

/** Controladores thin (CLAUDE.md §12.5). */
export const pushController = {
  async registrar(request: FastifyRequest, reply: FastifyReply) {
    if (!request.usuarioId) throw new UnauthorizedError()
    const { token, plataforma } = registrarDispositivoSchema.parse(request.body)
    return reply.status(201).send(await pushService.registrarDispositivo(request.usuarioId, token, plataforma))
  },

  async quitar(request: FastifyRequest, reply: FastifyReply) {
    if (!request.usuarioId) throw new UnauthorizedError()
    const { token } = quitarDispositivoSchema.parse(request.body)
    await pushService.quitarDispositivo(request.usuarioId, token)
    return reply.status(204).send()
  },
}

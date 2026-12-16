import type { FastifyReply, FastifyRequest } from 'fastify'
import { UnauthorizedError } from '../../../shared/errors.js'
import {
  actualizarProveedorSchema,
  asignarUsoSchema,
  crearProveedorSchema,
  proveedorIdParamSchema,
  usoParamSchema,
} from './ia.schema.js'
import { iaService } from './ia.service.js'

/** Controladores thin (CLAUDE.md §12.5). */
export const iaController = {
  async listar(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send({ data: await iaService.listar() })
  },

  async obtener(request: FastifyRequest, reply: FastifyReply) {
    const { id } = proveedorIdParamSchema.parse(request.params)
    return reply.send(await iaService.obtener(id))
  },

  async crear(request: FastifyRequest, reply: FastifyReply) {
    if (!request.usuarioId) throw new UnauthorizedError()
    const data = crearProveedorSchema.parse(request.body)
    return reply.status(201).send(await iaService.crear(data, request.usuarioId))
  },

  async actualizar(request: FastifyRequest, reply: FastifyReply) {
    if (!request.usuarioId) throw new UnauthorizedError()
    const { id } = proveedorIdParamSchema.parse(request.params)
    const data = actualizarProveedorSchema.parse(request.body)
    return reply.send(await iaService.actualizar(id, data, request.usuarioId))
  },

  async eliminar(request: FastifyRequest, reply: FastifyReply) {
    if (!request.usuarioId) throw new UnauthorizedError()
    const { id } = proveedorIdParamSchema.parse(request.params)
    await iaService.eliminar(id, request.usuarioId)
    return reply.status(204).send()
  },

  async probar(request: FastifyRequest, reply: FastifyReply) {
    if (!request.usuarioId) throw new UnauthorizedError()
    const { id } = proveedorIdParamSchema.parse(request.params)
    return reply.send(await iaService.probar(id, request.usuarioId))
  },

  async listarUsos(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send({ data: await iaService.listarUsos() })
  },

  async asignarUso(request: FastifyRequest, reply: FastifyReply) {
    if (!request.usuarioId) throw new UnauthorizedError()
    const { uso } = usoParamSchema.parse(request.params)
    const { proveedorIAId } = asignarUsoSchema.parse(request.body)
    return reply.send({ data: await iaService.asignarUso(uso, proveedorIAId, request.usuarioId) })
  },

  async quitarUso(request: FastifyRequest, reply: FastifyReply) {
    const { uso } = usoParamSchema.parse(request.params)
    return reply.send({ data: await iaService.quitarUso(uso) })
  },

  async disponible(request: FastifyRequest, reply: FastifyReply) {
    const { uso } = usoParamSchema.parse(request.params)
    return reply.send(await iaService.disponible(uso))
  },
}

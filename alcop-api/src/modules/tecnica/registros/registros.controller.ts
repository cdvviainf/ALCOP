import type { FastifyReply, FastifyRequest } from 'fastify'
import type { CalidadImagen } from '@prisma/client'
import { alcanceDe } from '../../../shared/obra-alcance.js'
import { camposOfflineDeMultipart } from '../../../shared/offline.js'
import { parseMultipart } from '../../prevencion/registros/registros.controller.js'
import { calidadImagenSchema } from '../../prevencion/visitas/visitas.schema.js'
import {
  aplicarFormularioSchema,
  cerrarRegistroSchema,
  corregirRespuestaSchema,
  fotoIdParamSchema,
  guardarRespuestasSchema,
  listarRegistrosQuerySchema,
  preguntaParamSchema,
  registroIdParamSchema,
} from './registros.schema.js'
import { registrosTecnicaService as service } from './registros.service.js'

/** Controladores thin (CLAUDE.md §12.5). */
export const registrosTecnicaController = {
  async opciones(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send({ data: await service.formulariosOpciones() })
  },

  async aplicar(request: FastifyRequest, reply: FastifyReply) {
    const actor = alcanceDe(request)
    const data = aplicarFormularioSchema.parse(request.body)
    const res = await service.aplicar(data, actor)
    return reply.status(res.reanudado ? 200 : 201).send(res)
  },

  async listar(request: FastifyRequest, reply: FastifyReply) {
    const { page, limit, obraId, estado } = listarRegistrosQuerySchema.parse(request.query)
    return reply.send(await service.listar({ page, limit }, obraId, estado, alcanceDe(request)))
  },

  async obtener(request: FastifyRequest, reply: FastifyReply) {
    const { id } = registroIdParamSchema.parse(request.params)
    return reply.send(await service.obtener(id, alcanceDe(request)))
  },

  async guardar(request: FastifyRequest, reply: FastifyReply) {
    const actor = alcanceDe(request)
    const { id } = registroIdParamSchema.parse(request.params)
    const data = guardarRespuestasSchema.parse(request.body)
    return reply.send(await service.guardar(id, data, actor))
  },

  async cerrar(request: FastifyRequest, reply: FastifyReply) {
    const actor = alcanceDe(request)
    const { id } = registroIdParamSchema.parse(request.params)
    const data = cerrarRegistroSchema.parse(request.body)
    return reply.send(await service.cerrar(id, data, actor))
  },

  async agregarFoto(request: FastifyRequest, reply: FastifyReply) {
    const actor = alcanceDe(request)
    const { id, preguntaId } = preguntaParamSchema.parse(request.params)
    const { campos, archivo } = await parseMultipart(request)
    let calidad: CalidadImagen | null = null
    if (campos.calidad) calidad = calidadImagenSchema.parse(campos.calidad)
    const r = await service.agregarFoto(id, preguntaId, archivo, calidad, camposOfflineDeMultipart(campos), actor)
    return reply.status(r.nuevo ? 201 : 200).send(r.data)
  },

  /** Corrección No cumple → Cumple (multipart: observacion + imagen opcional). */
  async corregir(request: FastifyRequest, reply: FastifyReply) {
    const actor = alcanceDe(request)
    const { id, preguntaId } = preguntaParamSchema.parse(request.params)
    const { campos, archivo } = await parseMultipart(request)
    const data = corregirRespuestaSchema.parse(campos)
    const calidad: CalidadImagen | null = campos.calidad ? calidadImagenSchema.parse(campos.calidad) : null
    return reply.send(await service.corregir(id, preguntaId, data, archivo, calidad, actor))
  },

  async descargarFotoCorreccion(request: FastifyRequest, reply: FastifyReply) {
    const { fotoId } = fotoIdParamSchema.parse(request.params)
    const { datos, mimetype } = await service.descargarFotoCorreccion(fotoId, alcanceDe(request))
    reply.header('Content-Type', mimetype)
    reply.header('Cache-Control', 'private, max-age=86400')
    return reply.send(datos)
  },

  async descargarFoto(request: FastifyRequest, reply: FastifyReply) {
    const { fotoId } = fotoIdParamSchema.parse(request.params)
    const { datos, mimetype } = await service.descargarFoto(fotoId, alcanceDe(request))
    reply.header('Content-Type', mimetype)
    reply.header('Cache-Control', 'private, max-age=86400')
    return reply.send(datos)
  },

  async quitarFoto(request: FastifyRequest, reply: FastifyReply) {
    const actor = alcanceDe(request)
    const { fotoId } = fotoIdParamSchema.parse(request.params)
    await service.quitarFoto(fotoId, actor)
    return reply.status(204).send()
  },

  async reportePdf(request: FastifyRequest, reply: FastifyReply) {
    const { id } = registroIdParamSchema.parse(request.params)
    const { pdf, obraCodigo } = await service.generarReportePdf(id, alcanceDe(request))
    reply.header('Content-Type', 'application/pdf')
    reply.header('Content-Disposition', `inline; filename="registro-tecnico-${obraCodigo}-${id}.pdf"`)
    return reply.send(pdf)
  },
}

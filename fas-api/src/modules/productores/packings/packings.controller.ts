import type { FastifyRequest, FastifyReply } from 'fastify'
import * as service from './packings.service.js'
import { packingsParamsSchema, packingsReemplazarSchema, packingAgregarSchema } from './packings.schema.js'

export async function list(req: FastifyRequest, reply: FastifyReply) {
  const { entidadId } = packingsParamsSchema.parse(req.params)
  return reply.send({ data: await service.listarPackings(entidadId) })
}

export async function replace(req: FastifyRequest, reply: FastifyReply) {
  const { entidadId } = packingsParamsSchema.parse(req.params)
  const body = packingsReemplazarSchema.parse(req.body)
  return reply.send({ data: await service.reemplazarPackings(entidadId, body, req.fasUserId!) })
}

export async function add(req: FastifyRequest, reply: FastifyReply) {
  const { entidadId } = packingsParamsSchema.parse(req.params)
  const body = packingAgregarSchema.parse(req.body)
  return reply.status(201).send({ data: await service.agregarPacking(entidadId, body, req.fasUserId!) })
}

import type { FastifyRequest, FastifyReply } from 'fastify'
import * as service from './plantas.service.js'
import { plantasParamsSchema, plantasReemplazarSchema, plantaAgregarSchema } from './plantas.schema.js'

export async function list(req: FastifyRequest, reply: FastifyReply) {
  const { entidadId } = plantasParamsSchema.parse(req.params)
  return reply.send({ data: await service.listarPlantas(entidadId) })
}

export async function replace(req: FastifyRequest, reply: FastifyReply) {
  const { entidadId } = plantasParamsSchema.parse(req.params)
  const body = plantasReemplazarSchema.parse(req.body)
  return reply.send({ data: await service.reemplazarPlantas(entidadId, body, req.fasUserId!) })
}

export async function add(req: FastifyRequest, reply: FastifyReply) {
  const { entidadId } = plantasParamsSchema.parse(req.params)
  const body = plantaAgregarSchema.parse(req.body)
  return reply.status(201).send({ data: await service.agregarPlanta(entidadId, body, req.fasUserId!) })
}

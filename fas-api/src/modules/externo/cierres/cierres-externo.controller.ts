import type { FastifyReply, FastifyRequest } from 'fastify'
import { cierreExternoBodySchema, cierreExternoParamsSchema } from './cierres-externo.schema.js'
import * as service from './cierres-externo.service.js'

export async function guardar(req: FastifyRequest, reply: FastifyReply) {
  const { codigoExterno } = cierreExternoParamsSchema.parse(req.params)
  const body = cierreExternoBodySchema.parse(req.body)
  const { creado, data } = await service.guardarCierreExterno(codigoExterno, body, req.fasUserId!, req.fasClienteApi!.id)
  return reply.status(creado ? 201 : 200).send({ data })
}

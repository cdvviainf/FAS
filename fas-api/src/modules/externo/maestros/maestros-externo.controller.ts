import type { FastifyReply, FastifyRequest } from 'fastify'
import { ForbiddenError, NotFoundError } from '../../../shared/errors.js'
import { maestroParamsSchema, maestroQuerySchema } from './maestros-externo.schema.js'
import * as service from './maestros-externo.service.js'

export async function listar(req: FastifyRequest, reply: FastifyReply) {
  const params = maestroParamsSchema.safeParse(req.params)
  if (!params.success) throw new NotFoundError('Maestro', String((req.params as { maestro?: string }).maestro ?? ''))
  // Mantenedores habilitados por cliente API (api-externa.md §3.4).
  if (!req.fasClienteApi?.maestros.includes(params.data.maestro)) {
    throw new ForbiddenError(`El cliente API no tiene habilitado el maestro "${params.data.maestro}".`)
  }
  const query = maestroQuerySchema.parse(req.query)
  return reply.send(await service.listarMaestro(params.data.maestro, query))
}

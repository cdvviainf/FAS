import type { FastifyReply, FastifyRequest } from 'fastify'
import { UnauthorizedError } from '../../../shared/errors.js'
import { tokenBodySchema } from './auth-externo.schema.js'
import * as service from './auth-externo.service.js'

function credencialesBasic(header: string | undefined): { id: string; secreto: string } | null {
  if (!header?.startsWith('Basic ')) return null
  const decodificado = Buffer.from(header.slice('Basic '.length).trim(), 'base64').toString('utf8')
  const i = decodificado.indexOf(':')
  if (i <= 0) return null
  return { id: decodeURIComponent(decodificado.slice(0, i)), secreto: decodeURIComponent(decodificado.slice(i + 1)) }
}

export async function token(req: FastifyRequest, reply: FastifyReply) {
  const body = tokenBodySchema.parse(req.body ?? {})
  const basic = credencialesBasic(req.headers['authorization'])
  const clientId = body.client_id ?? basic?.id
  const secreto = body.client_secret ?? basic?.secreto
  if (!clientId || !secreto) throw new UnauthorizedError('Faltan client_id y client_secret.')
  const data = await service.emitirTokenCliente(clientId, secreto)
  return reply.header('cache-control', 'no-store').send(data)
}

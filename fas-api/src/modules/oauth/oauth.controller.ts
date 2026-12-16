import type { FastifyReply, FastifyRequest } from 'fastify'
import { autorizacionBodySchema, autorizacionQuerySchema, tokenBodySchema, usuarioIdParamsSchema } from './oauth.schema.js'
import { jwks as jwksClaves, OAuthNoDisponibleError } from './oauth.claves.js'
import * as service from './oauth.service.js'

const sinCache = (reply: FastifyReply) => reply.header('cache-control', 'no-store').header('pragma', 'no-cache')

export async function prepararAutorizacion(req: FastifyRequest, reply: FastifyReply) {
  const q = autorizacionQuerySchema.parse(req.query)
  return sinCache(reply).send(await service.prepararAutorizacion(q, req.fasUserId!))
}

export async function autorizar(req: FastifyRequest, reply: FastifyReply) {
  const body = autorizacionBodySchema.parse(req.body)
  return sinCache(reply).send(await service.autorizar(body, req.fasUserId!))
}

// RFC 6749 §5.2: los errores del endpoint de token van como `{ error }`, no con
// el formato de errores de FAS (el cliente OAuth espera ese formato).
export async function token(req: FastifyRequest, reply: FastifyReply) {
  sinCache(reply)
  const body = tokenBodySchema.safeParse(req.body ?? {})
  if (!body.success) {
    const grant = (req.body as { grant_type?: unknown } | undefined)?.grant_type
    const conocido = grant === 'authorization_code' || grant === 'refresh_token'
    return reply.status(400).send({ error: conocido ? 'invalid_request' : 'unsupported_grant_type' })
  }
  try {
    return reply.send(await service.token(body.data))
  } catch (err) {
    if (err instanceof service.ErrorOAuth) return reply.status(err.status).send({ error: err.error })
    if (err instanceof OAuthNoDisponibleError) return reply.status(503).send({ error: 'temporarily_unavailable' })
    throw err
  }
}

export async function jwks(_req: FastifyRequest, reply: FastifyReply) {
  return reply.header('cache-control', 'public, max-age=300').send(await jwksClaves())
}

export async function accesosAppTerreno(req: FastifyRequest, reply: FastifyReply) {
  const { id } = usuarioIdParamsSchema.parse(req.params)
  return reply.send(await service.accesosAppTerreno(id))
}

export async function revocarAppTerreno(req: FastifyRequest, reply: FastifyReply) {
  const { id } = usuarioIdParamsSchema.parse(req.params)
  const r = await service.revocarAppTerreno(id, req.fasUserId!)
  req.log.info({ usuarioId: id, revocados: r.revocados, por: req.fasUserId }, 'Acceso a la app de terreno revocado')
  return reply.send(r)
}

import type { FastifyReply, FastifyRequest } from 'fastify'
import { clienteApiCreateSchema, clienteApiParamsSchema, clienteApiUpdateSchema } from './clientes-api.schema.js'
import * as service from './clientes-api.service.js'

const accesos = (req: FastifyRequest) => req.fasAccesos ?? new Map()

export async function list(_req: FastifyRequest, reply: FastifyReply) {
  return reply.send({ data: await service.listarClientes() })
}

export async function catalogo(req: FastifyRequest, reply: FastifyReply) {
  return reply.send({ data: service.catalogo(accesos(req)) })
}

export async function usuarios(_req: FastifyRequest, reply: FastifyReply) {
  return reply.send({ data: await service.listarUsuarios() })
}

export async function create(req: FastifyRequest, reply: FastifyReply) {
  const body = clienteApiCreateSchema.parse(req.body)
  const data = await service.crearCliente(body, req.fasUserId!, accesos(req))
  return reply.status(201).header('cache-control', 'no-store').send({ data })
}

export async function update(req: FastifyRequest, reply: FastifyReply) {
  const { id } = clienteApiParamsSchema.parse(req.params)
  const body = clienteApiUpdateSchema.parse(req.body)
  return reply.send({ data: await service.actualizarCliente(id, body, req.fasUserId!, accesos(req)) })
}

export async function regenerarSecreto(req: FastifyRequest, reply: FastifyReply) {
  const { id } = clienteApiParamsSchema.parse(req.params)
  const data = await service.regenerarSecreto(id, req.fasUserId!)
  return reply.header('cache-control', 'no-store').send({ data })
}

export async function revocar(req: FastifyRequest, reply: FastifyReply) {
  const { id } = clienteApiParamsSchema.parse(req.params)
  return reply.send({ data: await service.revocarCliente(id, req.fasUserId!) })
}

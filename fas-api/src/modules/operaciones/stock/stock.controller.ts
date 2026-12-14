import type { FastifyRequest, FastifyReply } from 'fastify'
import { palletUpdateSchema, palletsNotasMasivasSchema, palletParamsSchema, loteEditarSchema, stockListQuerySchema, productorParamsSchema } from './stock.schema.js'
import * as service from './stock.service.js'

export async function listar(req: FastifyRequest, reply: FastifyReply) {
  const { temporadaId } = stockListQuerySchema.parse(req.query)
  const data = await service.obtenerStock(temporadaId)
  return reply.send({ data })
}

export async function actualizarPallet(req: FastifyRequest, reply: FastifyReply) {
  const { id } = palletParamsSchema.parse(req.params)
  const body = palletUpdateSchema.parse(req.body)
  const pallet = await service.actualizarPallet(id, body)
  return reply.send({ data: pallet })
}

export async function asignarNotasMasivo(req: FastifyRequest, reply: FastifyReply) {
  const body = palletsNotasMasivasSchema.parse(req.body)
  return reply.send({ data: await service.asignarNotasMasivo(body) })
}

export async function obtenerLote(req: FastifyRequest, reply: FastifyReply) {
  const { id } = palletParamsSchema.parse(req.params)
  const lote = await service.obtenerLote(id)
  return reply.send({ data: lote })
}

export async function editarLote(req: FastifyRequest, reply: FastifyReply) {
  const { id } = palletParamsSchema.parse(req.params)
  const body = loteEditarSchema.parse(req.body)
  const lote = await service.editarLote(id, body, req.fasUserId!)
  return reply.send({ data: lote })
}

export async function eliminarPallet(req: FastifyRequest, reply: FastifyReply) {
  const { id } = palletParamsSchema.parse(req.params)
  await service.eliminarPallet(id, req.fasUserId!)
  return reply.status(204).send()
}

export async function prediosDeProductor(req: FastifyRequest, reply: FastifyReply) {
  const { productorId } = productorParamsSchema.parse(req.params)
  const data = await service.prediosDeProductor(productorId)
  return reply.send({ data })
}

import type { FastifyRequest, FastifyReply } from 'fastify'
import {
  ordenCompraCreateSchema,
  ordenCompraUpdateSchema,
  ordenCompraParamsSchema,
  ordenCompraListQuerySchema,
  ordenCompraGetQuerySchema,
  ordenCompraLineaCreateSchema,
  ordenCompraLineaUpdateSchema,
  ordenCompraLineaVinculoCierreSchema,
  ordenCompraLineaPrecioSchema,
  ordenCompraLineaParamsSchema,
  disponibilidadCierreParamsSchema,
  elegibilidadCierresQuerySchema,
  opcionesSolicitudOcQuerySchema,
} from './ordenes-compra.schema.js'
import * as service from './ordenes-compra.service.js'

export async function list(req: FastifyRequest, reply: FastifyReply) {
  const { page, limit, entidadProductorId, estado, incluirEliminados, temporadaId, especieId, q } = ordenCompraListQuerySchema.parse(req.query)
  const result = await service.listarOrdenesCompra(page, limit, entidadProductorId, estado, temporadaId, especieId, q, incluirEliminados)
  return reply.send(result)
}

export async function getById(req: FastifyRequest, reply: FastifyReply) {
  const { id } = ordenCompraParamsSchema.parse(req.params)
  const { incluirEliminado } = ordenCompraGetQuerySchema.parse(req.query)
  const orden = await service.obtenerOrdenCompraParaVista(id, incluirEliminado)
  return reply.send({ data: orden })
}

export async function create(req: FastifyRequest, reply: FastifyReply) {
  const body = ordenCompraCreateSchema.parse(req.body)
  const orden = await service.crearOrdenCompra(body, req.fasUserId!)
  return reply.status(201).send({ data: orden })
}

export async function update(req: FastifyRequest, reply: FastifyReply) {
  const { id } = ordenCompraParamsSchema.parse(req.params)
  const body = ordenCompraUpdateSchema.parse(req.body)
  const orden = await service.actualizarOrdenCompra(id, body, req.fasUserId!)
  return reply.send({ data: orden })
}

export async function remove(req: FastifyRequest, reply: FastifyReply) {
  const { id } = ordenCompraParamsSchema.parse(req.params)
  await service.eliminarOrdenCompra(id, req.fasUserId!)
  return reply.status(204).send()
}

export async function addLinea(req: FastifyRequest, reply: FastifyReply) {
  const { id } = ordenCompraParamsSchema.parse(req.params)
  const body = ordenCompraLineaCreateSchema.parse(req.body)
  const linea = await service.agregarLinea(id, body)
  return reply.status(201).send({ data: linea })
}

export async function updateLinea(req: FastifyRequest, reply: FastifyReply) {
  const { id, lineaId } = ordenCompraLineaParamsSchema.parse(req.params)
  const body = ordenCompraLineaUpdateSchema.parse(req.body)
  const linea = await service.actualizarLinea(id, lineaId, body)
  return reply.send({ data: linea })
}

export async function vincularLineaCierre(req: FastifyRequest, reply: FastifyReply) {
  const { id, lineaId } = ordenCompraLineaParamsSchema.parse(req.params)
  const { notaVentaDetalleId } = ordenCompraLineaVinculoCierreSchema.parse(req.body)
  const linea = await service.vincularLineaCierre(id, lineaId, notaVentaDetalleId)
  return reply.send({ data: linea })
}

export async function actualizarPrecioLinea(req: FastifyRequest, reply: FastifyReply) {
  const { id, lineaId } = ordenCompraLineaParamsSchema.parse(req.params)
  const { precio } = ordenCompraLineaPrecioSchema.parse(req.body)
  const linea = await service.actualizarPrecioLinea(id, lineaId, precio)
  return reply.send({ data: linea })
}

export async function removeLinea(req: FastifyRequest, reply: FastifyReply) {
  const { id, lineaId } = ordenCompraLineaParamsSchema.parse(req.params)
  await service.eliminarLinea(id, lineaId, req.fasUserId!)
  return reply.status(204).send()
}

// GET /ordenes-compra/opciones-solicitudes → Inspecciones de Compra del
// productor de la OC para el selector opcional (2026-11-16).
export async function opcionesSolicitudes(req: FastifyRequest, reply: FastifyReply) {
  const { entidadProductorId, ordenCompraId } = opcionesSolicitudOcQuerySchema.parse(req.query)
  return reply.send({ data: await service.listarOpcionesSolicitudInspeccion(entidadProductorId, ordenCompraId) })
}

// GET /ordenes-compra/opciones-instructivos → Instructivos de Embalaje del
// productor de la OC para el documento de respaldo (2026-11-30).
export async function opcionesInstructivos(req: FastifyRequest, reply: FastifyReply) {
  const { entidadProductorId, ordenCompraId } = opcionesSolicitudOcQuerySchema.parse(req.query)
  return reply.send({ data: await service.listarOpcionesInstructivo(entidadProductorId, ordenCompraId) })
}

export async function disponibilidadCierre(req: FastifyRequest, reply: FastifyReply) {
  const { notaVentaId } = disponibilidadCierreParamsSchema.parse(req.params)
  const data = await service.obtenerDisponibilidadCierre(notaVentaId)
  return reply.send({ data })
}

export async function elegibilidadCierres(req: FastifyRequest, reply: FastifyReply) {
  const { id } = ordenCompraParamsSchema.parse(req.params)
  const { notaVentaIds } = elegibilidadCierresQuerySchema.parse(req.query)
  const data = await service.elegibilidadCierres(id, notaVentaIds)
  return reply.send({ data })
}

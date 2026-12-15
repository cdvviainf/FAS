import type { FastifyRequest, FastifyReply } from 'fastify'
import {
  movimientoCreateSchema,
  movimientoUpdateSchema,
  movimientoCabeceraConfirmadoSchema,
  movimientoDetalleCreateSchema,
  movimientoDetalleUpdateSchema,
  movimientoParamsSchema,
  movimientoDetalleParamsSchema,
  movimientoListQuerySchema,
  movimientoDetalleLoteSchema,
  ocRecepcionListQuerySchema,
} from './movimientos.schema.js'
import * as service from './movimientos.service.js'
import { z } from 'zod'
import { ValidationError } from '../../../shared/errors.js'
import { generarTemplate } from '../../../lib/carga-maestros/generar-template.js'
import { REGISTRO_MOVIMIENTO_DETALLE_TEMPLATE } from '../../config/carga-maestros/registro.js'

export async function list(req: FastifyRequest, reply: FastifyReply) {
  const query = movimientoListQuerySchema.parse(req.query)
  const result = await service.listarMovimientos(query)
  return reply.send(result)
}

export async function getById(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const movimiento = await service.obtenerMovimiento(id)
  return reply.send({ data: movimiento })
}

export async function create(req: FastifyRequest, reply: FastifyReply) {
  const body = movimientoCreateSchema.parse(req.body)
  const movimiento = await service.crearMovimiento(body, req.fasUserId!)
  return reply.status(201).send({ data: movimiento })
}

export async function update(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const body = movimientoUpdateSchema.parse(req.body)
  const movimiento = await service.actualizarMovimiento(id, body)
  return reply.send({ data: movimiento })
}

// Cabecera de un movimiento CONFIRMADO (2026-12-15): fecha, guía, observación.
export async function updateCabeceraConfirmado(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const body = movimientoCabeceraConfirmadoSchema.parse(req.body)
  const movimiento = await service.editarCabeceraConfirmado(id, body)
  return reply.send({ data: movimiento })
}

export async function remove(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  await service.eliminarMovimiento(id, req.fasUserId!)
  return reply.status(204).send()
}

export async function addLinea(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const body = movimientoDetalleCreateSchema.parse(req.body)
  const linea = await service.agregarLinea(id, body)
  return reply.status(201).send({ data: linea })
}

export async function addLineasLote(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const { lineas } = movimientoDetalleLoteSchema.parse(req.body)
  const result = await service.agregarLineasLote(id, lineas)
  return reply.status(201).send({ data: { creadas: result.count } })
}

export async function listOrdenesCompraRecepcion(req: FastifyRequest, reply: FastifyReply) {
  const { entidadId } = ocRecepcionListQuerySchema.parse(req.query)
  const data = await service.listarOrdenesCompraParaRecepcion(entidadId)
  return reply.send({ data })
}

export async function getOrdenCompraRecepcion(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const data = await service.obtenerOrdenCompraParaRecepcion(id)
  return reply.send({ data })
}

export async function updateLinea(req: FastifyRequest, reply: FastifyReply) {
  const { id, detalleId } = movimientoDetalleParamsSchema.parse(req.params)
  const body = movimientoDetalleUpdateSchema.parse(req.body)
  const linea = await service.actualizarLinea(id, detalleId, body)
  return reply.send({ data: linea })
}

export async function removeLinea(req: FastifyRequest, reply: FastifyReply) {
  const { id, detalleId } = movimientoDetalleParamsSchema.parse(req.params)
  await service.eliminarLinea(id, detalleId, req.fasUserId!)
  return reply.status(204).send()
}

// ─── Importación de líneas desde Excel (carga inicial de stock) ──────────────

// GET /movimientos/plantilla-detalle → Excel base: hoja Lineas + hoja de
// referencia Articulos (dropdown en la columna Artículo).
export async function descargarPlantillaDetalle(_req: FastifyRequest, reply: FastifyReply) {
  const datosPorHoja = await service.construirDatosPlantillaDetalle()
  const buffer = await generarTemplate(REGISTRO_MOVIMIENTO_DETALLE_TEMPLATE, {
    listasEnum: {},
    datosPorHoja,
    titulo: 'IMPORTAR LÍNEAS DE MOVIMIENTO — FRUTERA AGROSAN',
    fueraDeAlcance: ['Artículos: deben existir previamente'],
  })
  return reply
    .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', 'attachment; filename="Movimiento_Lineas_base.xlsx"')
    .send(Buffer.from(buffer))
}

// POST /movimientos/:id/detalle/importar (multipart) → inserta las líneas
// válidas del Excel en el detalle del movimiento en BORRADOR.
export async function importarDetalle(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const archivo = await req.file()
  if (!archivo) throw new ValidationError('No se recibió ningún archivo')
  const buffer = await archivo.toBuffer()
  const resultado = await service.importarLineasDetalle(id, buffer)
  return reply.send({ data: resultado })
}

export async function confirmar(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const movimiento = await service.confirmarMovimiento(id, req.fasUserId!)
  return reply.send({ data: movimiento })
}

export async function anularRecepcion(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const inverso = await service.anularRecepcion(id, req.fasUserId!)
  return reply.status(201).send({ data: inverso })
}

// ─── Guía de Despacho DTE (Fase 1: solo temporal) ───────────────────────────

export async function emitirGuiaDespacho(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const doc = await service.emitirGuiaDespachoDteTemporal(id, req.fasUserId!)
  return reply.send({ data: doc })
}

export async function getGuiaDespacho(req: FastifyRequest, reply: FastifyReply) {
  const { id } = movimientoParamsSchema.parse(req.params)
  const doc = await service.obtenerGuiaDespachoDte(id)
  return reply.send({ data: doc })
}

// ─── Saldos ──────────────────────────────────────────────────────────────────

const saldosQuerySchema = z.object({
  bodegaId: z.coerce.number().int().positive().optional(),
  tipo: z.enum(['EMBALAJE', 'ENVASE', 'MATERIAL_EMBALAJE', 'SERVICIO']).optional(),
  bajoCritico: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
})

export async function listSaldos(req: FastifyRequest, reply: FastifyReply) {
  const query = saldosQuerySchema.parse(req.query)
  const saldos = await service.listarSaldos(query)
  return reply.send({ data: saldos })
}

const saldosTercerosQuerySchema = z.object({
  entidadId: z.coerce.number().int().positive().optional(),
})

export async function listSaldosTerceros(req: FastifyRequest, reply: FastifyReply) {
  const query = saldosTercerosQuerySchema.parse(req.query)
  const filas = await service.listarSaldosTerceros(query)
  return reply.send({ data: filas })
}

const consultaStockSchema = z.object({
  embalajes: z.array(z.object({
    articuloId: z.number().int().positive(),
    cantidad: z.number().positive(),
  })).min(1, 'Debe indicar al menos un embalaje'),
  bodegaIds: z.array(z.number().int().positive()).default([]),
})

export async function consultaStockReceta(req: FastifyRequest, reply: FastifyReply) {
  const body = consultaStockSchema.parse(req.body)
  const resultado = await service.consultarStockReceta(body.embalajes, body.bodegaIds)
  return reply.send({ data: resultado })
}

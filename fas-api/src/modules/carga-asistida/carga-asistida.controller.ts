import type { FastifyRequest, FastifyReply } from 'fastify'
import { HEADER_FIRMA } from '@agtechlive/data-norm'
import { UnauthorizedError } from '../../shared/errors.js'
import * as service from './carga-asistida.service.js'
import * as aprendizaje from './aprendizaje.service.js'
import {
  sesionCrearSchema,
  sesionParamsSchema,
  sesionesListQuerySchema,
  aprendizajeListQuerySchema,
  aprendizajeParamsSchema,
  aprendizajeEstadoSchema,
  usoQuerySchema,
} from './carga-asistida.schema.js'

export async function disponible(_req: FastifyRequest, reply: FastifyReply) {
  return reply.send({ data: await service.disponible() })
}

export async function listarSesiones(req: FastifyRequest, reply: FastifyReply) {
  const { recepcionId } = sesionesListQuerySchema.parse(req.query)
  return reply.send({ data: await service.listarSesiones(recepcionId) })
}

export async function obtenerSesion(req: FastifyRequest, reply: FastifyReply) {
  const { id } = sesionParamsSchema.parse(req.params)
  return reply.send({ data: await service.obtenerSesion(id) })
}

export async function crearSesion(req: FastifyRequest, reply: FastifyReply) {
  const { recepcionId } = sesionCrearSchema.parse(req.body)
  return reply.status(201).send({ data: await service.crearORetomarSesion(recepcionId, req.fasUserId!) })
}

export async function descartarSesion(req: FastifyRequest, reply: FastifyReply) {
  const { id } = sesionParamsSchema.parse(req.params)
  return reply.send({ data: await service.descartarSesion(id, req.fasUserId!) })
}

export async function reintentarSesion(req: FastifyRequest, reply: FastifyReply) {
  const { id } = sesionParamsSchema.parse(req.params)
  return reply.send({ data: await service.reintentarSesion(id, req.fasUserId!) })
}

// ─── Webhooks de DataNorm (sin sesión de usuario; firma X-Firma) ─────────────

function cuerpoYFirma(req: FastifyRequest) {
  const cuerpo = req.rawBody
  if (!cuerpo) throw new UnauthorizedError('Webhook inválido')
  const firmaRaw = req.headers[HEADER_FIRMA]
  const firma = Array.isArray(firmaRaw) ? firmaRaw[0] : firmaRaw
  return { cuerpo, firma }
}

export async function webhookValidacion(req: FastifyRequest, reply: FastifyReply) {
  const { cuerpo, firma } = cuerpoYFirma(req)
  return reply.send(await service.webhookValidacion(cuerpo, firma))
}

export async function webhookResultado(req: FastifyRequest, reply: FastifyReply) {
  const { cuerpo, firma } = cuerpoYFirma(req)
  await service.webhookResultado(cuerpo, firma)
  return reply.send({ ok: true })
}

// ─── Panel de aprendizaje (proxy a DataNorm) ─────────────────────────────────

export async function listarFormatos(req: FastifyRequest, reply: FastifyReply) {
  const { page, limit } = aprendizajeListQuerySchema.parse(req.query)
  return reply.send(await aprendizaje.listarFormatos(page, limit))
}

export async function cambiarEstadoFormato(req: FastifyRequest, reply: FastifyReply) {
  const { id } = aprendizajeParamsSchema.parse(req.params)
  const { activo } = aprendizajeEstadoSchema.parse(req.body)
  return reply.send({ data: await aprendizaje.cambiarEstadoFormato(id, activo) })
}

export async function listarAlias(req: FastifyRequest, reply: FastifyReply) {
  const { page, limit, campo } = aprendizajeListQuerySchema.parse(req.query)
  return reply.send(await aprendizaje.listarAlias(page, limit, campo))
}

export async function cambiarEstadoAlias(req: FastifyRequest, reply: FastifyReply) {
  const { id } = aprendizajeParamsSchema.parse(req.params)
  const { activo } = aprendizajeEstadoSchema.parse(req.body)
  return reply.send({ data: await aprendizaje.cambiarEstadoAlias(id, activo) })
}

export async function obtenerUso(req: FastifyRequest, reply: FastifyReply) {
  const { desde, hasta } = usoQuerySchema.parse(req.query)
  return reply.send({ data: await aprendizaje.obtenerUso(desde, hasta) })
}

import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  consultaEstadoSchema,
  respuestaAccionOProcesandoSchema,
  respuestaAccionSchema,
  solicitudDescartarSchema,
  solicitudEjecutarSchema,
  solicitudProponerSchema,
  solicitudResponderSchema,
  type RespuestaAccionOProcesando,
} from '@agtechlive/contrato-asistente'
import { BusinessError, ValidationError } from '../../shared/errors.js'
import { leerMultipartFirmado, type CuerpoMultipartLeido } from '../../plugins/asistente-auth.js'
import * as service from './asistente.service.js'
import type { Adjunto, ContextoAccion } from './asistente.types.js'

// Contrato de Acciones del Asistente (viain-ia servicio-asistente.md §4.2).
// Todo lo que entra se valida con los schemas del paquete del contrato y todo
// lo que sale también: FAS nunca responde algo fuera de contrato.

const paramsSchema = z.object({ accion: z.string().max(100) })

function contexto(req: FastifyRequest): ContextoAccion {
  return { userId: req.fasUserId!, empresaId: req.fasEmpresaId!, temporadaId: req.fasAsistente!.temporadaId }
}

function adjuntosDe(m: CuerpoMultipartLeido): Adjunto[] {
  return m.archivos.filter((a) => a.campo === 'adjuntos').map((a) => ({ nombre: a.nombre, mime: a.mime, contenido: a.contenido }))
}

function validar<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: unknown } }, v: unknown): T {
  const r = schema.safeParse(v)
  if (!r.success) throw new ValidationError('Solicitud del Asistente inválida', (r.error as z.ZodError).flatten?.())
  return r.data
}

function json(texto: string | undefined, campo: string): unknown {
  try {
    return JSON.parse(texto ?? '')
  } catch {
    throw new ValidationError(`El campo ${campo} no es JSON`)
  }
}

/** Cuerpo de responder/ejecutar/descartar: JSON, o multipart con el campo `cuerpo`. */
async function cuerpo(req: FastifyRequest): Promise<{ datos: unknown; adjuntos: Adjunto[] }> {
  if (req.isMultipart()) {
    const m = await leerMultipartFirmado(req)
    return { datos: json(m.campos.cuerpo, 'cuerpo'), adjuntos: adjuntosDe(m) }
  }
  return { datos: req.body ?? {}, adjuntos: [] }
}

function enviar(reply: FastifyReply, r: RespuestaAccionOProcesando, status = 200) {
  return reply.status(status).header('cache-control', 'no-store').send(respuestaAccionOProcesandoSchema.parse(r))
}

export async function manifiesto(req: FastifyRequest, reply: FastifyReply) {
  return reply.header('cache-control', 'no-store').send(await service.manifiesto(req.fasAccesos, contexto(req)))
}

export async function proponer(req: FastifyRequest, reply: FastifyReply) {
  const { accion: nombre } = paramsSchema.parse(req.params)
  const accion = service.accion(nombre, req.fasAccesos)
  if (!req.isMultipart()) throw new BusinessError('UNSUPPORTED_MEDIA_TYPE', 'proponer se envía como multipart/form-data', 415)
  const m = await leerMultipartFirmado(req)
  const solicitud = validar(solicitudProponerSchema, {
    parametros: json(m.campos.parametros ?? '{}', 'parametros'),
    textoOriginal: m.campos.textoOriginal ?? '',
    claveIdempotencia: m.campos.claveIdempotencia,
  })
  const adjuntos = adjuntosDe(m)
  if (accion.manifiesto.adjuntosObligatorios && adjuntos.length === 0) {
    throw new BusinessError('ADJUNTOS_OBLIGATORIOS', 'Adjunte el documento.', 422)
  }
  if (!accion.manifiesto.aceptaAdjuntos && adjuntos.length > 0) {
    throw new BusinessError('SIN_ADJUNTOS', 'Esta acción no recibe adjuntos.', 422)
  }
  const r = await accion.proponer(contexto(req), { ...solicitud, adjuntos })
  return enviar(reply, r.respuesta, r.status)
}

export async function responder(req: FastifyRequest, reply: FastifyReply) {
  const { accion: nombre } = paramsSchema.parse(req.params)
  const accion = service.accion(nombre, req.fasAccesos)
  const { datos, adjuntos } = await cuerpo(req)
  const s = validar(solicitudResponderSchema, datos)
  const r = await accion.responder(contexto(req), s.refSistema, s.respuesta, s.claveIdempotencia, adjuntos)
  return enviar(reply, respuestaAccionSchema.parse(r))
}

export async function ejecutar(req: FastifyRequest, reply: FastifyReply) {
  const { accion: nombre } = paramsSchema.parse(req.params)
  const accion = service.accion(nombre, req.fasAccesos)
  const { datos } = await cuerpo(req)
  const s = validar(solicitudEjecutarSchema, datos)
  return enviar(reply, await accion.ejecutar(contexto(req), s.refSistema, s.aceptarAdvertencias, s.claveIdempotencia))
}

export async function descartar(req: FastifyRequest, reply: FastifyReply) {
  const { accion: nombre } = paramsSchema.parse(req.params)
  const accion = service.accion(nombre, req.fasAccesos)
  const { datos } = await cuerpo(req)
  const s = validar(solicitudDescartarSchema, datos)
  await accion.descartar(contexto(req), s.refSistema)
  return reply.status(204).send()
}

export async function estado(req: FastifyRequest, reply: FastifyReply) {
  const { accion: nombre } = paramsSchema.parse(req.params)
  const accion = service.accion(nombre, req.fasAccesos)
  if (!accion.manifiesto.asincronica || !accion.estado) {
    throw new BusinessError('NOT_FOUND', 'La acción no es asíncrona.', 404)
  }
  const { refSistema } = validar(consultaEstadoSchema, req.query)
  const r = await accion.estado(contexto(req), refSistema)
  return enviar(reply, r.respuesta, r.status)
}

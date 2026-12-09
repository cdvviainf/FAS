import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../plugins/auth-guard.js'
import * as ctrl from './carga-asistida.controller.js'

// Carga asistida con DataNorm (Docs/carga-asistida/fas-integracion.md §9.4).
const ITEM_RECEPCION = 'COMPRAS_RECEPCION'
const ITEM_APRENDIZAJE = 'CONFIG_CARGA_ASISTIDA'

export async function cargaAsistidaRoutes(app: FastifyInstance) {
  app.get('/disponible', { preHandler: [requireAuth, requireLevel(ITEM_RECEPCION, 'LECTURA')] }, ctrl.disponible)
  app.get('/sesiones', { preHandler: [requireAuth, requireLevel(ITEM_RECEPCION, 'LECTURA')] }, ctrl.listarSesiones)
  app.get('/sesiones/:id', { preHandler: [requireAuth, requireLevel(ITEM_RECEPCION, 'LECTURA')] }, ctrl.obtenerSesion)
  app.post('/sesiones', { preHandler: [requireAuth, requireLevel(ITEM_RECEPCION, 'TOTAL')] }, ctrl.crearSesion)
  app.post('/sesiones/:id/descartar', { preHandler: [requireAuth, requireLevel(ITEM_RECEPCION, 'TOTAL')] }, ctrl.descartarSesion)
  app.post('/sesiones/:id/reintentar', { preHandler: [requireAuth, requireLevel(ITEM_RECEPCION, 'TOTAL')] }, ctrl.reintentarSesion)

  // Webhooks de DataNorm: sin requireAuth (no hay sesión de usuario) — se
  // autentican por la firma X-Firma con el secreto de la integración EXTRACCION
  // de la empresa dueña de la sesión (verificada en el service).
  app.post('/webhooks/validacion', ctrl.webhookValidacion)
  app.post('/webhooks/resultado', ctrl.webhookResultado)

  app.get('/aprendizaje/formatos', { preHandler: [requireAuth, requireLevel(ITEM_APRENDIZAJE, 'LECTURA')] }, ctrl.listarFormatos)
  app.patch('/aprendizaje/formatos/:id', { preHandler: [requireAuth, requireLevel(ITEM_APRENDIZAJE, 'TOTAL')] }, ctrl.cambiarEstadoFormato)
  app.get('/aprendizaje/alias', { preHandler: [requireAuth, requireLevel(ITEM_APRENDIZAJE, 'LECTURA')] }, ctrl.listarAlias)
  app.patch('/aprendizaje/alias/:id', { preHandler: [requireAuth, requireLevel(ITEM_APRENDIZAJE, 'TOTAL')] }, ctrl.cambiarEstadoAlias)
  app.get('/aprendizaje/uso', { preHandler: [requireAuth, requireLevel(ITEM_APRENDIZAJE, 'LECTURA')] }, ctrl.obtenerUso)
}

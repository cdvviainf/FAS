import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './ordenes-compra.controller.js'

const ITEM = 'MATERIALES_OC'

export async function ordenesCompraMaterialRoutes(app: FastifyInstance) {
  app.get('/ordenes-compra', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.list)
  app.get('/ordenes-compra/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.getById)
  app.post('/ordenes-compra', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.create)
  app.patch('/ordenes-compra/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.update)
  // Cierre manual de una OC con recepción parcial (2026-12-01, R22).
  app.post('/ordenes-compra/:id/cerrar-recepcion', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.cerrarRecepcion)
  app.post('/ordenes-compra/:id/emitir', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.emitir)
  app.delete('/ordenes-compra/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.remove)
  app.post('/ordenes-compra/:id/lineas', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.addLinea)
  app.patch('/ordenes-compra/:id/lineas/:lineaId', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.updateLinea)
  app.delete('/ordenes-compra/:id/lineas/:lineaId', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.removeLinea)
}

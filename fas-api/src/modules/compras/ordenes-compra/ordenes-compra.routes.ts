import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './ordenes-compra.controller.js'

const ITEM = 'COMPRAS_OC'

export async function ordenesCompraRoutes(app: FastifyInstance) {
  app.get('/ordenes-compra', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.list)
  // Opciones del selector "Inspección de Compra" (2026-11-16, se movió desde la
  // Recepción). Ruta estática: Fastify la prioriza sobre /:id.
  app.get(
    '/ordenes-compra/opciones-solicitudes',
    { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] },
    ctrl.opcionesSolicitudes,
  )
  // Opciones del documento de respaldo "Instructivo de Embalaje" (2026-11-30).
  app.get(
    '/ordenes-compra/opciones-instructivos',
    { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] },
    ctrl.opcionesInstructivos,
  )
  app.get('/ordenes-compra/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.getById)
  app.post('/ordenes-compra', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.create)
  app.patch('/ordenes-compra/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.update)
  app.delete('/ordenes-compra/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.remove)
  app.post('/ordenes-compra/:id/lineas', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.addLinea)
  app.patch('/ordenes-compra/:id/lineas/:lineaId', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.updateLinea)
  // Vínculo línea de OC ↔ línea del Cierre (2026-12-14): permitido en
  // cualquier estado de la OC (también Recepcionada), ver service.
  app.put('/ordenes-compra/:id/lineas/:lineaId/precio', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.actualizarPrecioLinea)
  app.put('/ordenes-compra/:id/lineas/:lineaId/cierre', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.vincularLineaCierre)
  app.delete('/ordenes-compra/:id/lineas/:lineaId', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.removeLinea)
  // Selector de Cierre de una OC ya creada (2026-12-17): qué Cierres cubren
  // sus líneas (los demás se muestran deshabilitados con el motivo).
  app.get('/ordenes-compra/:id/cierres-elegibilidad', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.elegibilidadCierres)
  // Grilla del formulario de OC al elegir Cierre Comercial (2026-08-23) —
  // mismo ítem/nivel que leer una OC, no requiere permiso de Ventas.
  app.get(
    '/ordenes-compra/notas-venta/:notaVentaId/disponibilidad',
    { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] },
    ctrl.disponibilidadCierre,
  )
}

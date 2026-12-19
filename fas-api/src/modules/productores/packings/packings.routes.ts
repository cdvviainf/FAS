import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel, requireAnyLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './packings.controller.js'

const ITEM = 'PROD_FICHA'

// Packings del Productor (2026-12-17, "tal como Plantas"). Editar el conjunto
// es de la ficha del Productor; leerlo también lo necesita quien carga una
// Recepción (sugiere/acota el Packing de las líneas).
export async function packingsRoutes(app: FastifyInstance) {
  // Lectura también para Edición de Stock (selector de Packing acotado, 2026-12-18).
  app.get('/:entidadId/packings', { preHandler: [requireAuth, requireAnyLevel([ITEM, 'COMPRAS_RECEPCION', 'OPER_STOCK_EDICION'], 'LECTURA')] }, ctrl.list)
  app.put('/:entidadId/packings', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.replace)
  app.post('/:entidadId/packings', { preHandler: [requireAuth, requireAnyLevel([ITEM, 'COMPRAS_RECEPCION'], 'TOTAL')] }, ctrl.add)
}

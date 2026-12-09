import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel, requireAnyLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './plantas.controller.js'

const ITEM = 'PROD_FICHA'

// Plantas habituales del Productor (D14). Editar el conjunto es de la ficha del
// Productor; agregar una sola planta también lo puede hacer quien crea una
// Recepción ("Agregar a las plantas habituales de X", fas-integracion.md §5.2).
export async function plantasRoutes(app: FastifyInstance) {
  app.get('/:entidadId/plantas', { preHandler: [requireAuth, requireAnyLevel([ITEM, 'COMPRAS_RECEPCION'], 'LECTURA')] }, ctrl.list)
  app.put('/:entidadId/plantas', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.replace)
  app.post('/:entidadId/plantas', { preHandler: [requireAuth, requireAnyLevel([ITEM, 'COMPRAS_RECEPCION'], 'TOTAL')] }, ctrl.add)
}

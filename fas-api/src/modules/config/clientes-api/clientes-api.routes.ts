import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './clientes-api.controller.js'

// Clientes de la API Externa (api-externa.md §3.3), dentro del ítem Integraciones.
const ITEM = 'CONFIG_INTEGRACIONES'

export async function clientesApiRoutes(app: FastifyInstance) {
  app.get('/clientes-api', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.list)
  app.get('/clientes-api/catalogo', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.catalogo)
  app.get('/clientes-api/usuarios', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.usuarios)
  app.post('/clientes-api', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.create)
  app.patch('/clientes-api/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.update)
  app.post('/clientes-api/:id/regenerar-secreto', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.regenerarSecreto)
  app.post('/clientes-api/:id/revocar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.revocar)
}

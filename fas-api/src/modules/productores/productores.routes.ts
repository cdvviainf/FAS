import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../plugins/auth-guard.js'
import * as ctrl from './productores.controller.js'
import { prediosRoutes } from './predios/predios.routes.js'
import { contratosRoutes } from './contratos/contratos.routes.js'
import { cuentaCorrienteRoutes } from './cuenta-corriente/cuenta-corriente.routes.js'
import { proformasProductorRoutes } from './proformas/proformas.routes.js'
import { solicitudesPagoRoutes } from './solicitudes-pago/solicitudes-pago.routes.js'
import { plantasRoutes } from './plantas/plantas.routes.js'
import { packingsRoutes } from './packings/packings.routes.js'

const ITEM = 'PROD_FICHA'

export async function productoresRoutes(app: FastifyInstance) {
  app.get('/', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.list)

  await app.register(prediosRoutes)
  await app.register(contratosRoutes)
  await app.register(cuentaCorrienteRoutes)
  await app.register(proformasProductorRoutes)
  await app.register(solicitudesPagoRoutes)
  await app.register(plantasRoutes)
  await app.register(packingsRoutes)

  // Paramétrica al final para no capturar /proformas, /predios, etc.
  app.get('/:entidadId', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.getFicha)
}

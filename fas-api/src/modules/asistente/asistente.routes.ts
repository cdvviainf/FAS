import type { FastifyInstance } from 'fastify'
import { requireAsistente } from '../../plugins/asistente-auth.js'
import * as ctrl from './asistente.controller.js'

// Contrato de Acciones del Asistente OpsRelay (viain-ia servicio-asistente.md
// §4.2; fas-integracion.md §5.3). Prefijo /api/asistente. Todas las rutas
// exigen el access token de FAS del usuario + la firma X-Asistente-Firma
// (`requireAsistente`); el permiso de cada acción se revisa en el service con
// los mismos accesos del perfil que usa la web.
export async function asistenteRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAsistente)

  app.get('/manifiesto', ctrl.manifiesto)
  app.post('/acciones/:accion/proponer', ctrl.proponer)
  app.post('/acciones/:accion/responder', ctrl.responder)
  app.post('/acciones/:accion/ejecutar', ctrl.ejecutar)
  app.post('/acciones/:accion/descartar', ctrl.descartar)
  app.get('/acciones/:accion/estado', ctrl.estado)
}

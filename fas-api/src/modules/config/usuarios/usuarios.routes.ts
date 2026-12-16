import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import {
  listUsuarios,
  getUsuarioById,
  createUsuario,
  updateUsuario,
  changePassword,
  deleteUsuario,
  subirAvatar,
  descargarAvatar,
  eliminarAvatar,
  subirFirma,
  descargarFirma,
  eliminarFirma,
} from './usuarios.controller.js'
import { accesosAppTerreno, revocarAppTerreno } from '../../oauth/oauth.controller.js'

const ITEM = 'CONFIG_USUARIOS'

export async function usuariosRoutes(app: FastifyInstance) {
  app.get('/usuarios', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, listUsuarios)
  app.get('/usuarios/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, getUsuarioById)
  app.post('/usuarios', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, createUsuario)
  app.patch('/usuarios/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, updateUsuario)
  app.post('/usuarios/:id/password', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, changePassword)
  app.delete('/usuarios/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, deleteUsuario)
  app.post('/usuarios/:id/avatar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, subirAvatar)
  app.get('/usuarios/:id/avatar', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, descargarAvatar)
  app.delete('/usuarios/:id/avatar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, eliminarAvatar)
  // Firma PNG transparente del responsable de venta (PDF Cierre Comercial).
  app.post('/usuarios/:id/firma', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, subirFirma)
  app.get('/usuarios/:id/firma', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, descargarFirma)
  app.delete('/usuarios/:id/firma', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, eliminarFirma)
  // App de terreno (Asistente OpsRelay, fas-integracion.md §9.3): accesos
  // vigentes y "Revocar acceso" (anula los refresh tokens del usuario).
  app.get('/usuarios/:id/app-terreno', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, accesosAppTerreno)
  app.post('/usuarios/:id/app-terreno/revocar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, revocarAppTerreno)
}

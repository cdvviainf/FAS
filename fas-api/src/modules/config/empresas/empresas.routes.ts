import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import {
  listEmpresas,
  getEmpresaById,
  createEmpresa,
  updateEmpresa,
  deleteEmpresa,
  updateTerminosOc,
  createDireccion,
  updateDireccion,
  deleteDireccion,
  createContacto,
  updateContacto,
  deleteContacto,
  subirLogo,
  descargarLogo,
  eliminarLogo,
  getReglasCalce,
  updateReglasCalce,
  getReglasCalceActual,
  updateConfigDespacho,
  getConfigDespachoActual,
} from './empresas.controller.js'

const ITEM = 'CONFIG_EMPRESAS'

export async function empresasRoutes(app: FastifyInstance) {
  // ── Empresas ───────────────────────────────────────────────────────────────
  app.get(
    '/empresas',
    { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] },
    listEmpresas,
  )
  app.get(
    '/empresas/:id',
    { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] },
    getEmpresaById,
  )
  app.post(
    '/empresas',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    createEmpresa,
  )
  app.patch(
    '/empresas/:id',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    updateEmpresa,
  )
  app.delete(
    '/empresas/:id',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    deleteEmpresa,
  )

  // ── Términos del PDF de Orden de Compra (2026-11-06) ───────────────────────
  app.put(
    '/empresas/:id/terminos-oc',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    updateTerminosOc,
  )

  // ── Reglas de validación por empresa (2026-12-20, Docs/empresas.md) ───────
  app.get(
    '/empresas/:id/reglas-calce',
    { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] },
    getReglasCalce,
  )
  // Reglas efectivas de la empresa del request (sin ítem de menú: las
  // pantallas de OC, Embarque y Stock las usan para mostrar lo mismo que valida
  // el backend).
  app.get('/reglas-calce', { preHandler: [requireAuth] }, getReglasCalceActual)
  app.put(
    '/empresas/:id/reglas-calce',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    updateReglasCalce,
  )

  // ── Modo de despacho por empresa (2026-12-20, Fase 2) ─────────────────────
  app.put(
    '/empresas/:id/despacho',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    updateConfigDespacho,
  )
  // Configuración de la empresa del request (Recepción, Embarque, Stock).
  app.get('/despacho', { preHandler: [requireAuth] }, getConfigDespachoActual)

  // ── Direcciones ────────────────────────────────────────────────────────────
  app.post(
    '/empresas/:id/direcciones',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    createDireccion,
  )
  app.patch(
    '/empresas/:id/direcciones/:dirId',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    updateDireccion,
  )
  app.delete(
    '/empresas/:id/direcciones/:dirId',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    deleteDireccion,
  )

  // ── Contactos ──────────────────────────────────────────────────────────────
  app.post(
    '/empresas/:id/contactos',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    createContacto,
  )
  app.patch(
    '/empresas/:id/contactos/:conId',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    updateContacto,
  )
  app.delete(
    '/empresas/:id/contactos/:conId',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    deleteContacto,
  )

  // ── Logo ───────────────────────────────────────────────────────────────────
  app.get(
    '/empresas/:id/logo',
    { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] },
    descargarLogo,
  )
  app.post(
    '/empresas/:id/logo',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    subirLogo,
  )
  app.delete(
    '/empresas/:id/logo',
    { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] },
    eliminarLogo,
  )
}

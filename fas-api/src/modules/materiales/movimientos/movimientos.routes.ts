import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './movimientos.controller.js'

const ITEM = 'OPER_MATERIALES'
// Reporte "Stock de Materiales" (2026-09-08) — permiso independiente de
// OPER_MATERIALES, mismo criterio que REPORTES_KARDEX_MATERIALES/
// REPORTES_STOCK_FRUTA (un usuario de solo-lectura de Reportes no debería
// necesitar acceso al módulo operativo de Materiales).
const ITEM_REPORTE = 'REPORTES_STOCK_MATERIALES'

export async function movimientosRoutes(app: FastifyInstance) {
  app.get('/movimientos', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.list)
  // Ruta estática ANTES de /movimientos/:id (find-my-way prioriza la estática).
  app.get('/movimientos/plantilla-detalle', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.descargarPlantillaDetalle)
  // OCs de Materiales EMITIDAS para recepcionar + avance por artículo
  // (2026-12-01, R22) — bajo OPER_MATERIALES, no MATERIALES_OC.
  app.get('/movimientos/ordenes-compra-recepcion', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.listOrdenesCompraRecepcion)
  app.get('/movimientos/ordenes-compra-recepcion/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.getOrdenCompraRecepcion)
  app.get('/movimientos/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.getById)
  app.post('/movimientos', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.create)
  app.patch('/movimientos/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.update)
  // Movimiento CONFIRMADO: solo fecha, guía de referencia y observación (2026-12-15).
  app.patch('/movimientos/:id/cabecera', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.updateCabeceraConfirmado)
  app.delete('/movimientos/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.remove)
  app.post('/movimientos/:id/detalle', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.addLinea)
  app.post('/movimientos/:id/detalle/lote', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.addLineasLote)
  app.post('/movimientos/:id/detalle/importar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.importarDetalle)
  app.patch('/movimientos/:id/detalle/:detalleId', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.updateLinea)
  app.delete('/movimientos/:id/detalle/:detalleId', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.removeLinea)
  app.post('/movimientos/:id/confirmar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.confirmar)
  app.post('/movimientos/:id/anular-recepcion', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.anularRecepcion)
  app.post('/movimientos/:id/guia-despacho/emitir', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.emitirGuiaDespacho)
  app.get('/movimientos/:id/guia-despacho', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.getGuiaDespacho)

  app.get('/saldos', { preHandler: [requireAuth, requireLevel(ITEM_REPORTE, 'LECTURA')] }, ctrl.listSaldos)
  // Materiales en poder de terceros por entidad (2026-12-01, R27) — mismo permiso del reporte.
  app.get('/saldos-terceros', { preHandler: [requireAuth, requireLevel(ITEM_REPORTE, 'LECTURA')] }, ctrl.listSaldosTerceros)
  app.post('/consulta-stock-receta', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.consultaStockReceta)
}

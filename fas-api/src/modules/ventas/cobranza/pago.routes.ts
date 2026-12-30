import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './pago.controller.js'

// Registro de pagos de cartera (Docs/cobranza.md §6). Ítem de menú VENTAS_COBRANZA.
const ITEM = 'VENTAS_COBRANZA'

export async function pagoRoutes(app: FastifyInstance) {
  // Opciones para los selectores de la pantalla (clientes/monedas), bajo el
  // propio ítem VENTAS_COBRANZA — no exige permisos de los mantenedores de
  // Config (FAS-COB-PAG-R1-003). Estáticas antes de las paramétricas.
  app.get('/clientes', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.listClientes)
  // Landing de Pagos: cartera por cliente (facturado/pagado/pendiente/vencido en USD).
  app.get('/clientes/cartera-resumen', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.carteraResumen)
  app.get('/monedas', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.listMonedas)

  // Lecturas para armar la pantalla de aplicación de pago.
  app.get('/clientes/:id/documentos-pendientes', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.documentosPendientes)
  app.get('/clientes/:id/saldo-a-favor', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.saldosAFavor)

  // Fecha Estimada de Pago editable por cuota (2026-12-24).
  app.patch('/cuotas/:tipoFactura/:id/fecha-estimada-pago', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.actualizarFechaEstimadaPago)

  // Pagos.
  app.post('/pagos', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.crear)
  app.get('/pagos', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.list)
  app.get('/pagos/:id', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.getById)
  // Eliminar un pago (soft delete) reabriendo el saldo de las facturas a las que
  // se aplicó (CB16b, 2026-12-30). Rechaza si alguna factura fue anulada con NC
  // o si su saldo a favor generado ya se usó.
  app.post('/pagos/:id/eliminar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.eliminarPago)

  // Aplicar un saldo a favor existente a una factura (CB13).
  // Eliminar (soft delete) un saldo a favor sin usar junto con su pago de origen
  // (2026-12-14): solo si el pago fue íntegro a saldo a favor y nada se aplicó.
  app.post('/saldo-a-favor/:id/eliminar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.eliminarSaldoAFavor)
  app.post('/saldo-a-favor/:id/aplicar', { preHandler: [requireAuth, requireLevel(ITEM, 'TOTAL')] }, ctrl.aplicarSaldoAFavor)
}

import type { FastifyInstance } from 'fastify'
import { requireAuth, requireLevel } from '../../../plugins/auth-guard.js'
import * as ctrl from './stock.controller.js'

// ItemMenu: "Stock de Fruta", sección Reportes (prisma/seed.ts) — reemplaza a
// OPER_STOCK (2026-08-24).
const ITEM = 'REPORTES_STOCK_FRUTA'

// ItemMenu: "Calificación de Pallets", sección Calidad (2026-09-02,
// compras.md §4.8) — permite editar Nota Calidad/Condición/Completo, a
// diferencia del reporte de arriba que es solo lectura.
const ITEM_GESTION = 'OPERACIONES_GESTION_PALLETS'

// Edición de Stock (2026-09-28): permiso especial dedicado para editar las
// características del lote (pallet + líneas) desde la consulta de Stock.
const ITEM_EDICION = 'OPER_STOCK_EDICION'

export async function stockRoutes(app: FastifyInstance) {
  app.get('/stock', { preHandler: [requireAuth, requireLevel(ITEM, 'LECTURA')] }, ctrl.listar)

  app.get('/stock/pallets', { preHandler: [requireAuth, requireLevel(ITEM_GESTION, 'LECTURA')] }, ctrl.listar)
  app.patch('/stock/pallets/:id', { preHandler: [requireAuth, requireLevel(ITEM_GESTION, 'TOTAL')] }, ctrl.actualizarPallet)
  // Asignación masiva de notas a los pallets filtrados (2026-12-14).
  app.post('/stock/pallets/notas-masivas', { preHandler: [requireAuth, requireLevel(ITEM_GESTION, 'TOTAL')] }, ctrl.asignarNotasMasivo)

  // Edición de lote — permiso especial. Lectura del lote para el formulario y
  // guardado (cambiar datos, agregar/eliminar líneas).
  app.get('/stock/pallets/:id/lote', { preHandler: [requireAuth, requireLevel(ITEM_EDICION, 'LECTURA')] }, ctrl.obtenerLote)
  app.patch('/stock/pallets/:id/lote', { preHandler: [requireAuth, requireLevel(ITEM_EDICION, 'TOTAL')] }, ctrl.editarLote)
  // CSG (predios) del productor para el selector de la edición (2026-11-19).
  app.get('/stock/productores/:productorId/predios', { preHandler: [requireAuth, requireLevel(ITEM_EDICION, 'LECTURA')] }, ctrl.prediosDeProductor)
  // Eliminar pallet (soft delete) — mismo permiso que editar, nivel TOTAL.
  app.delete('/stock/pallets/:id', { preHandler: [requireAuth, requireLevel(ITEM_EDICION, 'TOTAL')] }, ctrl.eliminarPallet)
}

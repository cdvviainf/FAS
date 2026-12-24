-- Refacturar un Embarque tras anular su Factura de Exportación con Nota de
-- Crédito (2026-12-24). La Factura anulada por NC queda con estado ANULADA pero
-- sin eliminadoEn (sigue consultable, la NC la referencia); el índice único
-- "una Factura activa por Embarque" deja de contarla para permitir emitir una
-- nueva desde la Proforma corregida.
DROP INDEX IF EXISTS "facturas_exportacion_empresa_embarque_activo_key";
CREATE UNIQUE INDEX "facturas_exportacion_empresa_embarque_activo_key"
  ON "facturas_exportacion"("empresaId", "embarqueId")
  WHERE "eliminadoEn" IS NULL AND "estado" <> 'ANULADA';

-- Refacturar un Embarque de venta NACIONAL tras anular su Factura Nacional con
-- Nota de Crédito (2026-12-29, espeja 20261224150000 de exportación). La
-- Factura anulada por NC queda ANULADA sin eliminadoEn (sigue consultable, la
-- NC la referencia); el índice "una Factura activa por Embarque" deja de
-- contarla para permitir emitir una nueva (nuevo folio SII).
DROP INDEX IF EXISTS "facturas_nacional_embarque_activo_key";
CREATE UNIQUE INDEX "facturas_nacional_embarque_activo_key"
  ON "facturas_nacional"("empresaId", "embarqueId")
  WHERE "eliminadoEn" IS NULL AND "embarqueId" IS NOT NULL AND "estado" <> 'ANULADA';

-- Proforma de Exportación editable aunque exista la Factura (2026-12-24).
-- Al editar se reemplazan sus líneas: las anteriores se anulan (soft delete,
-- nunca borrado físico) y se registra quién y cuándo editó la Proforma.
ALTER TABLE "proforma_lineas" ADD COLUMN "eliminadoEn" TIMESTAMP(3);
ALTER TABLE "proforma_lineas" ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "proformas" ADD COLUMN "actualizadoPor" TEXT;

-- Fecha Estimada de Pago en Cobranza (2026-12-24): parámetro por empresa
-- (días sobre el vencimiento) + fecha manual opcional por cuota.
ALTER TABLE "empresas" ADD COLUMN "diasFechaEstimadaPago" INTEGER NOT NULL DEFAULT 7;

ALTER TABLE "factura_exportacion_cuotas"
  ADD COLUMN "fechaEstimadaPago" DATE,
  ADD COLUMN "fechaEstimadaPagoEditadaEn" TIMESTAMP(3),
  ADD COLUMN "fechaEstimadaPagoEditadaPor" TEXT;

ALTER TABLE "factura_nacional_cuotas"
  ADD COLUMN "fechaEstimadaPago" DATE,
  ADD COLUMN "fechaEstimadaPagoEditadaEn" TIMESTAMP(3),
  ADD COLUMN "fechaEstimadaPagoEditadaPor" TEXT;

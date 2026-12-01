-- Recepción de Materiales contra OC (2026-12-01, materiales.md R22 supersesión).

-- Tipo de Movimiento: exige OC de Materiales para confirmar (solo ENTRADA).
ALTER TABLE "tipos_movimiento" ADD COLUMN "requiereOC" BOOLEAN NOT NULL DEFAULT false;

-- Empresa: % de tolerancia de sobre-recepción contra la OC.
ALTER TABLE "empresas" ADD COLUMN "toleranciaRecepcionMaterialesPct" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- Precio del Movimiento y costo promedio con 6 decimales (16,6 conserva los
-- 10 dígitos enteros de 14,4: ampliar no pierde datos).
ALTER TABLE "movimiento_detalles" ALTER COLUMN "precioUnitario" TYPE DECIMAL(16,6);
ALTER TABLE "saldos_articulo" ALTER COLUMN "costoPromedio" TYPE DECIMAL(16,6);

-- Recepciones parciales: una OC puede tener varios Movimientos CONFIRMADOS;
-- solo se impide más de un BORRADOR activo a la vez por OC.
DROP INDEX IF EXISTS "movimientos_ordenCompraMaterialId_activa_key";
CREATE UNIQUE INDEX "movimientos_ordenCompraMaterialId_borrador_key"
  ON "movimientos"("ordenCompraMaterialId")
  WHERE "eliminadoEn" IS NULL AND "estado" = 'BORRADOR';

-- Cierre Comercial: varias variedades por línea + "Todas" (2026-12-14).

ALTER TABLE "notas_venta_detalle" ADD COLUMN "variedadesTodas" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "notas_venta_detalle_variedad" (
    "id" SERIAL NOT NULL,
    "notaVentaDetalleId" INTEGER NOT NULL,
    "variedadId" INTEGER NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "eliminadoEn" TIMESTAMP(3),
    "eliminadoPor" TEXT,
    CONSTRAINT "notas_venta_detalle_variedad_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "notas_venta_detalle_variedad_notaVentaDetalleId_idx" ON "notas_venta_detalle_variedad"("notaVentaDetalleId");
CREATE INDEX "notas_venta_detalle_variedad_variedadId_idx" ON "notas_venta_detalle_variedad"("variedadId");
CREATE UNIQUE INDEX "notas_venta_detalle_variedad_vigente_key"
    ON "notas_venta_detalle_variedad"("notaVentaDetalleId", "variedadId") WHERE "eliminadoEn" IS NULL;

ALTER TABLE "notas_venta_detalle_variedad" ADD CONSTRAINT "notas_venta_detalle_variedad_notaVentaDetalleId_fkey"
    FOREIGN KEY ("notaVentaDetalleId") REFERENCES "notas_venta_detalle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notas_venta_detalle_variedad" ADD CONSTRAINT "notas_venta_detalle_variedad_variedadId_fkey"
    FOREIGN KEY ("variedadId") REFERENCES "variedades"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: la variedad única de cada línea existente pasa a la N:M.
INSERT INTO "notas_venta_detalle_variedad" ("notaVentaDetalleId", "variedadId")
SELECT "id", "variedadId" FROM "notas_venta_detalle" WHERE "variedadId" IS NOT NULL;

-- Columna legado: nullable (no se elimina porque la vista BI th_gc depende de ella).
ALTER TABLE "notas_venta_detalle" ALTER COLUMN "variedadId" DROP NOT NULL;

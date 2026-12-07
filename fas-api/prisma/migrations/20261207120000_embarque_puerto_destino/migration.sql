-- Puerto de Destino propio del Embarque (2026-12-07): se copia desde el Cierre
-- Comercial al generar el Embarque y es editable en la reserva. Pasa a ser el
-- dato oficial para la documentación y la vista th_embarques.
ALTER TABLE "embarques" ADD COLUMN "puertoDestinoId" INTEGER;

ALTER TABLE "embarques"
  ADD CONSTRAINT "embarques_puertoDestinoId_fkey"
  FOREIGN KEY ("puertoDestinoId") REFERENCES "puertos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "embarques_puertoDestinoId_idx" ON "embarques"("puertoDestinoId");

-- Backfill: los Embarques existentes heredan el puerto de su Cierre.
UPDATE "embarques" e
   SET "puertoDestinoId" = nv."puertoDestinoId"
  FROM "notas_venta" nv
 WHERE nv."id" = e."notaVentaId"
   AND e."puertoDestinoId" IS NULL
   AND nv."puertoDestinoId" IS NOT NULL;

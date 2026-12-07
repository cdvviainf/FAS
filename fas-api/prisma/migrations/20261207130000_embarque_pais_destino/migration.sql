-- País de Destino propio del Embarque (2026-12-07): se copia desde el Cierre
-- Comercial al generar el Embarque y es editable en la reserva (junto con el
-- Puerto de Destino). Pasa a ser el dato oficial para la documentación.
ALTER TABLE "embarques" ADD COLUMN "paisDestinoId" INTEGER;

ALTER TABLE "embarques"
  ADD CONSTRAINT "embarques_paisDestinoId_fkey"
  FOREIGN KEY ("paisDestinoId") REFERENCES "paises"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "embarques_paisDestinoId_idx" ON "embarques"("paisDestinoId");

-- Backfill: los Embarques existentes heredan el país de su Cierre.
UPDATE "embarques" e
   SET "paisDestinoId" = nv."paisDestinoId"
  FROM "notas_venta" nv
 WHERE nv."id" = e."notaVentaId"
   AND e."paisDestinoId" IS NULL;

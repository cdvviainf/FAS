-- Partes y condiciones comerciales propias del Embarque (2026-12-07): Exportador,
-- Consignatario, Notify, Cláusula de Venta (Incoterm), Modalidad de Venta y Tipo
-- de Flete se copian desde el Cierre al generar el Embarque y se editan en el
-- Embarque, que pasa a ser el dato oficial para su documentación.
ALTER TABLE "embarques"
  ADD COLUMN "exportadorId"     INTEGER,
  ADD COLUMN "consignatarioId"  INTEGER,
  ADD COLUMN "notifyId"         INTEGER,
  ADD COLUMN "clausulaVentaId"  INTEGER,
  ADD COLUMN "modalidadVentaId" INTEGER,
  ADD COLUMN "tipoFleteId"      INTEGER;

ALTER TABLE "embarques" ADD CONSTRAINT "embarques_empresaId_exportadorId_fkey"     FOREIGN KEY ("empresaId", "exportadorId")     REFERENCES "entidades"("empresaId", "id")       ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "embarques" ADD CONSTRAINT "embarques_empresaId_consignatarioId_fkey"  FOREIGN KEY ("empresaId", "consignatarioId")  REFERENCES "entidades"("empresaId", "id")       ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "embarques" ADD CONSTRAINT "embarques_empresaId_notifyId_fkey"         FOREIGN KEY ("empresaId", "notifyId")         REFERENCES "entidades"("empresaId", "id")       ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "embarques" ADD CONSTRAINT "embarques_empresaId_clausulaVentaId_fkey"  FOREIGN KEY ("empresaId", "clausulaVentaId")  REFERENCES "clausulas_venta"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "embarques" ADD CONSTRAINT "embarques_empresaId_modalidadVentaId_fkey" FOREIGN KEY ("empresaId", "modalidadVentaId") REFERENCES "parametros"("empresaId", "id")      ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "embarques" ADD CONSTRAINT "embarques_empresaId_tipoFleteId_fkey"      FOREIGN KEY ("empresaId", "tipoFleteId")      REFERENCES "parametros"("empresaId", "id")      ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "embarques_exportadorId_idx"     ON "embarques"("exportadorId");
CREATE INDEX "embarques_consignatarioId_idx"  ON "embarques"("consignatarioId");
CREATE INDEX "embarques_notifyId_idx"         ON "embarques"("notifyId");
CREATE INDEX "embarques_clausulaVentaId_idx"  ON "embarques"("clausulaVentaId");
CREATE INDEX "embarques_modalidadVentaId_idx" ON "embarques"("modalidadVentaId");
CREATE INDEX "embarques_tipoFleteId_idx"      ON "embarques"("tipoFleteId");

-- Backfill: los Embarques existentes heredan los valores de su Cierre.
UPDATE "embarques" e
   SET "exportadorId"     = nv."exportadorId",
       "consignatarioId"  = nv."consignatarioId",
       "notifyId"         = nv."notifyId",
       "clausulaVentaId"  = nv."clausulaVentaId",
       "modalidadVentaId" = nv."modalidadVentaId",
       "tipoFleteId"      = nv."tipoFleteId"
  FROM "notas_venta" nv
 WHERE nv."id" = e."notaVentaId";

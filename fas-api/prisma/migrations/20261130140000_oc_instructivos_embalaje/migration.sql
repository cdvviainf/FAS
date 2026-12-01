-- Vínculo OC↔Instructivo de Embalaje (2026-11-30): la OC elige como documento
-- de respaldo Inspección de Compra (oc_solicitudes_inspeccion) o Instructivo
-- de Embalaje (esta tabla). Cada Instructivo puede quedar en una sola OC; un
-- Instructivo vinculado a una OC ya no se ofrece en la Recepción de Proceso.

-- CreateTable
CREATE TABLE "oc_instructivos_embalaje" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "ordenCompraId" INTEGER NOT NULL,
    "instructivoId" INTEGER NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT NOT NULL,

    CONSTRAINT "oc_instructivos_embalaje_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "oc_instructivos_embalaje_empresaId_idx" ON "oc_instructivos_embalaje"("empresaId");

-- CreateIndex
CREATE INDEX "oc_instructivos_embalaje_ordenCompraId_idx" ON "oc_instructivos_embalaje"("ordenCompraId");

-- CreateIndex
CREATE UNIQUE INDEX "oc_instructivos_embalaje_empresaId_instructivoId_key" ON "oc_instructivos_embalaje"("empresaId", "instructivoId");

-- AddForeignKey
ALTER TABLE "oc_instructivos_embalaje" ADD CONSTRAINT "oc_instructivos_embalaje_empresaId_ordenCompraId_fkey" FOREIGN KEY ("empresaId", "ordenCompraId") REFERENCES "ordenes_compra"("empresaId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oc_instructivos_embalaje" ADD CONSTRAINT "oc_instructivos_embalaje_empresaId_instructivoId_fkey" FOREIGN KEY ("empresaId", "instructivoId") REFERENCES "instructivos_embalaje"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

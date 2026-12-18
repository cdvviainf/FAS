-- Packings del Productor + Nombre SAG del Packing (2026-12-17).

-- AlterTable
ALTER TABLE "entidades" ADD COLUMN "nombreSag" TEXT;

-- CreateTable
CREATE TABLE "productor_packings" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "productorId" INTEGER NOT NULL,
    "packingId" INTEGER NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT NOT NULL,
    "eliminadoEn" TIMESTAMP(3),
    "eliminadoPor" TEXT,

    CONSTRAINT "productor_packings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "productor_packings_empresaId_idx" ON "productor_packings"("empresaId");
CREATE INDEX "productor_packings_productorId_idx" ON "productor_packings"("productorId");
CREATE INDEX "productor_packings_packingId_idx" ON "productor_packings"("packingId");

-- Único entre vigentes (soft delete).
CREATE UNIQUE INDEX "productor_packings_vigente_key"
    ON "productor_packings"("empresaId", "productorId", "packingId")
    WHERE "eliminadoEn" IS NULL;

-- AddForeignKey
ALTER TABLE "productor_packings" ADD CONSTRAINT "productor_packings_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "productor_packings" ADD CONSTRAINT "productor_packings_empresaId_productorId_fkey" FOREIGN KEY ("empresaId", "productorId") REFERENCES "entidades"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "productor_packings" ADD CONSTRAINT "productor_packings_empresaId_packingId_fkey" FOREIGN KEY ("empresaId", "packingId") REFERENCES "entidades"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

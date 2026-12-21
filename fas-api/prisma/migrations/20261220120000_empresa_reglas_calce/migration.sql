-- Reglas de validación ("calce") por empresa (2026-12-20, Docs/empresas.md).
-- Sin filas = todas las validaciones activas (comportamiento previo).

-- CreateTable
CREATE TABLE "empresa_reglas_calce" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "validacion" TEXT NOT NULL,
    "campo" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT NOT NULL,
    "actualizadoEn" TIMESTAMP(3),
    "actualizadoPor" TEXT,
    "eliminadoEn" TIMESTAMP(3),
    "eliminadoPor" TEXT,

    CONSTRAINT "empresa_reglas_calce_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "empresa_reglas_calce_empresaId_idx" ON "empresa_reglas_calce"("empresaId");

-- Único entre vigentes (soft delete).
CREATE UNIQUE INDEX "empresa_reglas_calce_vigente_key"
    ON "empresa_reglas_calce"("empresaId", "validacion", "campo")
    WHERE "eliminadoEn" IS NULL;

-- AddForeignKey
ALTER TABLE "empresa_reglas_calce" ADD CONSTRAINT "empresa_reglas_calce_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

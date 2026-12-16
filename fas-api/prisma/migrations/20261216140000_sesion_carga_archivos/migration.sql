-- AlterTable
ALTER TABLE "sesiones_carga" ADD COLUMN     "feedbackEnviadoEn" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "sesiones_carga_archivos" (
    "id" SERIAL NOT NULL,
    "sesionCargaId" INTEGER NOT NULL,
    "orden" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "tamano" INTEGER NOT NULL,
    "contenido" BYTEA NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "eliminadoEn" TIMESTAMP(3),

    CONSTRAINT "sesiones_carga_archivos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sesiones_carga_archivos_sesionCargaId_idx" ON "sesiones_carga_archivos"("sesionCargaId");

-- AddForeignKey
ALTER TABLE "sesiones_carga_archivos" ADD CONSTRAINT "sesiones_carga_archivos_sesionCargaId_fkey" FOREIGN KEY ("sesionCargaId") REFERENCES "sesiones_carga"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


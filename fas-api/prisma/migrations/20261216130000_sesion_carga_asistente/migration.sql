-- AlterTable
ALTER TABLE "sesiones_carga" ADD COLUMN     "claveEjecucion" TEXT,
ADD COLUMN     "claveIdempotencia" TEXT,
ADD COLUMN     "palletId" INTEGER,
ADD COLUMN     "propuesta" JSONB,
ADD COLUMN     "respuestasPorClave" JSONB,
ADD COLUMN     "ultimaRespuesta" JSONB;

-- CreateIndex
CREATE INDEX "sesiones_carga_palletId_idx" ON "sesiones_carga"("palletId");

-- AddForeignKey
ALTER TABLE "sesiones_carga" ADD CONSTRAINT "sesiones_carga_palletId_fkey" FOREIGN KEY ("palletId") REFERENCES "pallets"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Idempotencia de `proponer` del Asistente (servicio-asistente.md R5): una
-- sesión vigente por (empresa, usuario, tipo, claveIdempotencia).
CREATE UNIQUE INDEX "sesiones_carga_asistente_clave_key"
  ON "sesiones_carga"("empresaId", "usuarioId", "tipo", "claveIdempotencia")
  WHERE "claveIdempotencia" IS NOT NULL AND "eliminadoEn" IS NULL;

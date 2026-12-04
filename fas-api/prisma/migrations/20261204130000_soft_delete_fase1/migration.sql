-- Fase 1 sin borrado físico (2026-12-04): soft delete en tablas que el usuario
-- eliminaba con DELETE. Ver QA/plan-eliminar-borrado-fisico-dic2026.md.

ALTER TABLE "orden_compra_linea" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "orden_compra_material_linea" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "movimiento_detalles" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "pallet_lineas" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "documentos_dte" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "integracion_parametros" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "reclamo_documentos" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "solicitud_inspeccion_adjuntos" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "recepcion_adjuntos" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "documentos_articulo" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "productor_contrato_adjuntos" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "empresa_logos" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "especie_imagenes" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "usuarios_avatar" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;
ALTER TABLE "usuarios_firma" ADD COLUMN "eliminadoEn" TIMESTAMP(3), ADD COLUMN "eliminadoPor" TEXT;

-- Únicos solo entre filas vigentes (una fila eliminada no impide recrearla).
DROP INDEX "documentos_dte_empresaId_origenTipo_origenId_key";
CREATE INDEX "documentos_dte_empresaId_origenTipo_origenId_idx" ON "documentos_dte"("empresaId", "origenTipo", "origenId");
CREATE UNIQUE INDEX "documentos_dte_origen_vigente_key" ON "documentos_dte"("empresaId", "origenTipo", "origenId") WHERE "eliminadoEn" IS NULL;

DROP INDEX "integracion_parametros_integracionId_idExterno_valorLocal_key";
CREATE INDEX "integracion_parametros_integracionId_idExterno_valorLocal_idx" ON "integracion_parametros"("integracionId", "idExterno", "valorLocal");
CREATE UNIQUE INDEX "integracion_parametros_vigente_key" ON "integracion_parametros"("integracionId", "idExterno", "valorLocal") WHERE "eliminadoEn" IS NULL;

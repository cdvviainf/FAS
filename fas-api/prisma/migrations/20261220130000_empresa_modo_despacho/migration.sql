-- Modo de despacho por empresa (2026-12-20, Docs/empresas.md "Fase 2").
-- Default PACKING_LIST: las empresas existentes no cambian.

-- CreateEnum
CREATE TYPE "ModoDespacho" AS ENUM ('PACKING_LIST', 'RECEPCION');

-- AlterTable
ALTER TABLE "empresas" ADD COLUMN "modoDespacho" "ModoDespacho" NOT NULL DEFAULT 'PACKING_LIST';
ALTER TABLE "empresas" ADD COLUMN "datosDespachoObligatorios" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

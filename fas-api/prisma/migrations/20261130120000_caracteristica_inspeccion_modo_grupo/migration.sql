-- Características de inspección (2026-11-30): grupo (Madurez / Otras mediciones,
-- ej. Temperatura) y modo de captura del valor (único, rango Desde–Hasta o N
-- valores). La medición del cierre guarda el "Hasta" y la lista de valores.

-- CreateEnum
CREATE TYPE "GrupoCaracteristicaInspeccion" AS ENUM ('MADUREZ', 'OTRAS');

-- CreateEnum
CREATE TYPE "ModoValorCaracteristica" AS ENUM ('UNICO', 'RANGO', 'MULTIPLE');

-- AlterTable
ALTER TABLE "caracteristicas_madurez"
  ADD COLUMN "grupo" "GrupoCaracteristicaInspeccion" NOT NULL DEFAULT 'MADUREZ',
  ADD COLUMN "modoValor" "ModoValorCaracteristica" NOT NULL DEFAULT 'UNICO',
  ADD COLUMN "cantidadValores" INTEGER;

-- AlterTable
ALTER TABLE "solicitud_inspeccion_madurez"
  ADD COLUMN "valorNumericoHasta" DECIMAL(10,2),
  ADD COLUMN "valores" DECIMAL(10,2)[] DEFAULT ARRAY[]::DECIMAL(10,2)[];

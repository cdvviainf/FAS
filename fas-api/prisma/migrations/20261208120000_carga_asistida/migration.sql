-- Carga asistida con DataNorm — Etapa 1 (Docs/carga-asistida/fas-integracion.md).
-- D1 fechaRecepcion, D11 dirección por defecto obligatoria, D14 plantas habituales
-- del Productor, SesionCarga e ítem de menú CONFIG_CARGA_ASISTIDA.

-- CreateEnum
CREATE TYPE "OrigenSesionCarga" AS ENUM ('WEB', 'ASISTENTE');

-- CreateEnum
CREATE TYPE "TipoSesionCarga" AS ENUM ('RECEPCION', 'CORRECCION_STOCK');

-- CreateEnum
CREATE TYPE "EstadoSesionCarga" AS ENUM ('EN_REVISION', 'PROCESANDO', 'FALTAN_DATOS', 'PROPUESTA', 'CONFIRMANDO', 'CARGADA', 'ERROR', 'DESCARTADA');

-- AlterTable
ALTER TABLE "recepciones" ADD COLUMN     "fechaRecepcion" DATE NOT NULL DEFAULT CURRENT_DATE;

-- CreateTable
CREATE TABLE "productor_plantas" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "productorId" INTEGER NOT NULL,
    "plantaId" INTEGER NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT NOT NULL,
    "eliminadoEn" TIMESTAMP(3),
    "eliminadoPor" TEXT,

    CONSTRAINT "productor_plantas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sesiones_carga" (
    "id" SERIAL NOT NULL,
    "empresaId" INTEGER NOT NULL,
    "temporadaId" INTEGER NOT NULL,
    "codigo" TEXT NOT NULL,
    "origen" "OrigenSesionCarga" NOT NULL DEFAULT 'WEB',
    "tipo" "TipoSesionCarga" NOT NULL DEFAULT 'RECEPCION',
    "estado" "EstadoSesionCarga" NOT NULL,
    "recepcionId" INTEGER,
    "sesionRevisionId" TEXT,
    "revisionVenceEn" TIMESTAMP(3),
    "extraccionId" INTEGER,
    "datosConfirmados" JSONB,
    "advertenciasAceptadas" JSONB,
    "ultimaValidacion" JSONB,
    "resultado" JSONB,
    "usuarioId" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creadoPor" TEXT NOT NULL,
    "actualizadoEn" TIMESTAMP(3),
    "actualizadoPor" TEXT,
    "eliminadoEn" TIMESTAMP(3),
    "eliminadoPor" TEXT,

    CONSTRAINT "sesiones_carga_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "productor_plantas_empresaId_idx" ON "productor_plantas"("empresaId");

-- CreateIndex
CREATE INDEX "productor_plantas_productorId_idx" ON "productor_plantas"("productorId");

-- CreateIndex
CREATE INDEX "productor_plantas_plantaId_idx" ON "productor_plantas"("plantaId");

-- CreateIndex
CREATE INDEX "sesiones_carga_empresaId_idx" ON "sesiones_carga"("empresaId");

-- CreateIndex
CREATE INDEX "sesiones_carga_recepcionId_idx" ON "sesiones_carga"("recepcionId");

-- CreateIndex
CREATE INDEX "sesiones_carga_sesionRevisionId_idx" ON "sesiones_carga"("sesionRevisionId");

-- CreateIndex
CREATE INDEX "sesiones_carga_estado_idx" ON "sesiones_carga"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "sesiones_carga_empresaId_id_key" ON "sesiones_carga"("empresaId", "id");

-- AddForeignKey
ALTER TABLE "productor_plantas" ADD CONSTRAINT "productor_plantas_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productor_plantas" ADD CONSTRAINT "productor_plantas_empresaId_productorId_fkey" FOREIGN KEY ("empresaId", "productorId") REFERENCES "entidades"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productor_plantas" ADD CONSTRAINT "productor_plantas_empresaId_plantaId_fkey" FOREIGN KEY ("empresaId", "plantaId") REFERENCES "entidades"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sesiones_carga" ADD CONSTRAINT "sesiones_carga_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sesiones_carga" ADD CONSTRAINT "sesiones_carga_empresaId_recepcionId_fkey" FOREIGN KEY ("empresaId", "recepcionId") REFERENCES "recepciones"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── D1: fecha propia de la Recepción — backfill con la fecha de creación (hora de Chile) ─
UPDATE "recepciones"
SET "fechaRecepcion" = ("creadoEn" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Santiago')::date;

-- ─── D11: exactamente una dirección por defecto por entidad (entidades.md R4) ─
-- 1) Si hubiera más de una marcada, queda solo la más antigua.
UPDATE "entidad_direcciones" d
SET "esPorDefecto" = false
WHERE d."eliminadoEn" IS NULL
  AND d."esPorDefecto" = true
  AND EXISTS (
    SELECT 1 FROM "entidad_direcciones" o
    WHERE o."entidadId" = d."entidadId" AND o."eliminadoEn" IS NULL
      AND o."esPorDefecto" = true AND o."id" < d."id"
  );
-- 2) Entidades con direcciones vigentes y ninguna por defecto: la más antigua.
UPDATE "entidad_direcciones" d
SET "esPorDefecto" = true
WHERE d."id" IN (
  SELECT MIN(x."id")
  FROM "entidad_direcciones" x
  WHERE x."eliminadoEn" IS NULL
  GROUP BY x."entidadId"
  HAVING bool_or(x."esPorDefecto") = false
);
-- 3) A lo sumo una por defecto entre vigentes (la regla "al menos una" la
--    garantiza el service: primera dirección por defecto, no se desmarca sin
--    marcar otra, al anular la predeterminada pasa a la más antigua).
CREATE UNIQUE INDEX "entidad_direcciones_una_por_defecto"
  ON "entidad_direcciones"("entidadId")
  WHERE "esPorDefecto" = true AND "eliminadoEn" IS NULL;

-- ─── D14: plantas habituales del Productor ─────────────────────────────────
CREATE UNIQUE INDEX "productor_plantas_vigente_key"
  ON "productor_plantas"("empresaId", "productorId", "plantaId")
  WHERE "eliminadoEn" IS NULL;

-- Backfill: pares productor–planta de las Recepciones vigentes (productor de la
-- OC en COMPRA; de cada Instructivo en PROCESO).
INSERT INTO "productor_plantas" ("empresaId", "productorId", "plantaId", "creadoPor")
SELECT DISTINCT pares."empresaId", pares."productorId", pares."plantaId", 'migracion-carga-asistida'
FROM (
  SELECT r."empresaId", oc."entidadProductorId" AS "productorId", r."plantaId"
  FROM "recepciones" r
  JOIN "ordenes_compra" oc ON oc."id" = r."ordenCompraId" AND oc."empresaId" = r."empresaId"
  WHERE r."eliminadoEn" IS NULL
  UNION
  SELECT r."empresaId", ie."entidadProductorId" AS "productorId", r."plantaId"
  FROM "recepciones" r
  JOIN "recepcion_instructivos_embalaje" ri ON ri."recepcionId" = r."id" AND ri."empresaId" = r."empresaId"
  JOIN "instructivos_embalaje" ie ON ie."id" = ri."instructivoId" AND ie."empresaId" = ri."empresaId"
  WHERE r."eliminadoEn" IS NULL
) pares
ON CONFLICT DO NOTHING;

-- ─── SesionCarga: unicidades entre vigentes ────────────────────────────────
CREATE UNIQUE INDEX "sesiones_carga_codigo_vigente_key"
  ON "sesiones_carga"("empresaId", "codigo")
  WHERE "eliminadoEn" IS NULL;
CREATE UNIQUE INDEX "sesiones_carga_revision_vigente_key"
  ON "sesiones_carga"("sesionRevisionId")
  WHERE "sesionRevisionId" IS NOT NULL AND "eliminadoEn" IS NULL;
-- A lo sumo una sesión activa por Recepción.
CREATE UNIQUE INDEX "sesiones_carga_recepcion_activa_key"
  ON "sesiones_carga"("recepcionId")
  WHERE "recepcionId" IS NOT NULL AND "estado" IN ('EN_REVISION', 'CONFIRMANDO') AND "eliminadoEn" IS NULL;

-- ─── Ítem de menú del panel de aprendizaje (el seed no corre en el deploy) ─
INSERT INTO "items_menu" ("codigo", "nombre", "grupo", "seccion", "ruta", "esAccion", "tipo", "orden")
VALUES
  ('CONFIG_CARGA_ASISTIDA', 'Carga Asistida', 'Configuración', 'Sistema', '/dashboard/configuracion/carga-asistida', false, 'PANTALLA', 8925)
ON CONFLICT ("codigo") DO UPDATE SET
  "nombre" = EXCLUDED."nombre",
  "grupo" = EXCLUDED."grupo",
  "seccion" = EXCLUDED."seccion",
  "ruta" = EXCLUDED."ruta",
  "esAccion" = EXCLUDED."esAccion",
  "tipo" = EXCLUDED."tipo",
  "orden" = EXCLUDED."orden";

-- Acceso inicial: el mismo nivel que cada perfil tiene en Integraciones.
INSERT INTO "perfil_accesos" ("perfilId", "itemMenuId", "nivel")
SELECT pa."perfilId", destino."id", pa."nivel"
FROM "perfil_accesos" pa
JOIN "items_menu" origen ON origen."id" = pa."itemMenuId" AND origen."codigo" = 'CONFIG_INTEGRACIONES'
JOIN "items_menu" destino ON destino."codigo" = 'CONFIG_CARGA_ASISTIDA'
ON CONFLICT ("perfilId", "itemMenuId") DO NOTHING;

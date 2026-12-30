-- ============================================================================
-- Dedupe de Países v2 (2026-12-07)
-- Contexto: el dedupe v1 (QA/dedupe_paises.sql, 2026-11-04 19:21) anuló 30
-- duplicados, pero una carga masiva del 2026-11-05 13:30 (antes del fix de
-- idempotencia por descripción normalizada + código ISO obligatorio) volvió a
-- crear 41 países con el NOMBRE como código (ids 170–210).
--
-- Diferencia con v1: v1 solo anulaba. Ahora los duplicados YA tienen uso
-- (15 entidad_direcciones + 17 entidades), así que primero se REAPUNTAN las FKs
-- al país ISO que queda y recién después se anula (soft delete, regla #8).
--
-- Regla: misma descripción (sin mayúsculas/tildes/espacios) → se CONSERVA el de
-- código ≤3 (ISO) y se ANULA el de código >3.
-- Ejecutar en UNA transacción. Revisar el paso 1 antes del COMMIT.
-- ============================================================================

BEGIN;

CREATE TEMP TABLE map_paises ON COMMIT DROP AS
SELECT dup.id AS dup_id, keep.id AS keep_id, dup.codigo AS dup_codigo,
       keep.codigo AS keep_codigo, dup.descripcion
FROM paises dup
JOIN paises keep
  ON keep."eliminadoEn" IS NULL
 AND char_length(keep.codigo) <= 3
 AND upper(trim(keep.descripcion)) = upper(trim(dup.descripcion))
 AND keep.id <> dup.id
WHERE dup."eliminadoEn" IS NULL
  AND char_length(dup.codigo) > 3;

-- 1) PREVIEW — deben salir 41 filas, una por duplicado.
SELECT * FROM map_paises ORDER BY descripcion;
SELECT count(*) AS duplicados, count(DISTINCT dup_id) AS dup_unicos FROM map_paises;

-- 2) Traspasar Descripción Extranjera / Código SII al que queda si le faltan.
UPDATE paises k
SET "descripcionExtranjera" = COALESCE(k."descripcionExtranjera", d."descripcionExtranjera"),
    "codigoAduana"          = COALESCE(k."codigoAduana", d."codigoAduana")
FROM map_paises m JOIN paises d ON d.id = m.dup_id
WHERE k.id = m.keep_id;

-- 3) Reapuntar todas las FKs a paises (las 8 que existen hoy).
UPDATE entidades             t SET "paisId"        = m.keep_id FROM map_paises m WHERE t."paisId"        = m.dup_id;
UPDATE entidad_direcciones   t SET "paisId"        = m.keep_id FROM map_paises m WHERE t."paisId"        = m.dup_id;
UPDATE empresa_direcciones   t SET "paisId"        = m.keep_id FROM map_paises m WHERE t."paisId"        = m.dup_id;
UPDATE puertos               t SET "paisId"        = m.keep_id FROM map_paises m WHERE t."paisId"        = m.dup_id;
UPDATE embarques             t SET "paisDestinoId" = m.keep_id FROM map_paises m WHERE t."paisDestinoId" = m.dup_id;
UPDATE notas_venta           t SET "paisDestinoId" = m.keep_id FROM map_paises m WHERE t."paisDestinoId" = m.dup_id;
-- Tablas N:M: hoy 0 filas apuntan a duplicados. Si apareciera alguna y choca con
-- un único, el UPDATE falla y la transacción se revierte (no se pierde nada).
UPDATE mercado_paises              t SET "paisId" = m.keep_id FROM map_paises m WHERE t."paisId" = m.dup_id;
UPDATE solicitud_inspeccion_paises t SET "paisId" = m.keep_id FROM map_paises m WHERE t."paisId" = m.dup_id;

-- 4) Anular (soft delete) los duplicados.
UPDATE paises p
SET "eliminadoEn" = now(), "eliminadoPor" = 'dedupe-paises-v2'
FROM map_paises m
WHERE p.id = m.dup_id;

-- 5) Verificación: debe dar 0 duplicados activos y 0 referencias a anulados.
SELECT upper(trim(descripcion)) d, count(*) FROM paises
WHERE "eliminadoEn" IS NULL GROUP BY 1 HAVING count(*) > 1;
SELECT
  (SELECT count(*) FROM entidades           WHERE "paisId" IN (SELECT dup_id FROM map_paises)) AS entidades,
  (SELECT count(*) FROM entidad_direcciones WHERE "paisId" IN (SELECT dup_id FROM map_paises)) AS direcciones;

-- Si todo cuadra: COMMIT;  si no: ROLLBACK;

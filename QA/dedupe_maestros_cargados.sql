-- ============================================================================
-- DEDUPLICACIÓN de VARIEDADES y ENTIDADES duplicadas — EMPRESAS 9 y 10.
-- Deja UNA sola copia por clave natural (la más antigua = menor id), re-apunta
-- los hijos y borra las demás. La clave natural incluye empresaId, así cada
-- empresa se deduplica por separado.
--   Variedad: (empresaId, descripcion, especieId)
--   Entidad:  (empresaId, razonSocial)
--
-- ⚠️ Corre primero el BLOQUE A (diagnóstico). El BLOQUE B va en TRANSACCIÓN:
--    revisa la verificación y recién ahí COMMIT. Si aparece una FK (un duplicado
--    ya referenciado por un documento/operación real), NO fuerces: avísame con el
--    error y lo resolvemos puntualmente (como el mercado 46).
-- ============================================================================


-- ████████████████████████████ BLOQUE A — DIAGNÓSTICO (solo SELECT) ████████████████████████████
SELECT 'variedades' AS tabla, "empresaId", count(*) AS total,
       count(DISTINCT (descripcion,"especieId")) AS unicas,
       count(*) - count(DISTINCT (descripcion,"especieId")) AS dup_de_mas
  FROM variedades WHERE "empresaId" IN (9,10) AND "eliminadoEn" IS NULL GROUP BY "empresaId"
UNION ALL
SELECT 'entidades', "empresaId", count(*),
       count(DISTINCT "razonSocial"),
       count(*) - count(DISTINCT "razonSocial")
  FROM entidades WHERE "empresaId" IN (9,10) AND "eliminadoEn" IS NULL GROUP BY "empresaId"
ORDER BY tabla, "empresaId";


-- ████████████████████████████ BLOQUE B — DEDUPE (TRANSACCIÓN) ████████████████████████████
BEGIN;

-- ── VARIEDADES: borra las copias por encima de la primera (misma descripcion+especie).
DELETE FROM variedades v USING (
  SELECT id, row_number() OVER (PARTITION BY "empresaId", descripcion, "especieId" ORDER BY id) AS rn
    FROM variedades WHERE "empresaId" IN (9,10) AND "eliminadoEn" IS NULL) d
 WHERE v.id = d.id AND d.rn > 1;

-- ── ENTIDADES: keeper por (empresaId, razonSocial). Re-apunta predios y borra dups.
CREATE TEMP TABLE map_entidad ON COMMIT DROP AS
  SELECT e.id AS dup_id, k.keeper_id
    FROM entidades e
    JOIN (SELECT "empresaId", "razonSocial", min(id) AS keeper_id FROM entidades
           WHERE "empresaId" IN (9,10) AND "eliminadoEn" IS NULL GROUP BY "empresaId", "razonSocial") k
      ON k."empresaId" = e."empresaId" AND k."razonSocial" = e."razonSocial"
   WHERE e."empresaId" IN (9,10) AND e."eliminadoEn" IS NULL AND e.id <> k.keeper_id;

UPDATE predios c SET "entidadId" = m.keeper_id FROM map_entidad m WHERE c."entidadId" = m.dup_id;
DELETE FROM entidades WHERE id IN (SELECT dup_id FROM map_entidad);

-- ── Verificación: ambas deben quedar en 0 duplicados.
SELECT 'variedades' AS tabla, "empresaId", count(*) - count(DISTINCT (descripcion,"especieId")) AS dup
  FROM variedades WHERE "empresaId" IN (9,10) AND "eliminadoEn" IS NULL GROUP BY "empresaId"
UNION ALL
SELECT 'entidades', "empresaId", count(*) - count(DISTINCT "razonSocial")
  FROM entidades WHERE "empresaId" IN (9,10) AND "eliminadoEn" IS NULL GROUP BY "empresaId"
ORDER BY tabla, "empresaId";

-- Si ambas dan 0:  COMMIT;
-- Si no:           ROLLBACK;

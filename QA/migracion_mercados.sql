-- ============================================================================
-- MIGRACIÓN v2: aplanar Grupos de Mercado → Mercados   (todas las empresas)
-- ----------------------------------------------------------------------------
-- CAMBIO CLAVE vs v1: el grupo a CONSERVAR se identifica por codigo = 'GM'
-- (el "General" del seed), no por descripcion='TODOS' (ese nombre no existía).
-- Los grupos-región son los que tienen codigo <> 'GM' (GM002..GM009).
--
-- Qué hace:
--   0. Renombra el grupo 'GM' → descripción 'TODOS'  (cosmético; se puede omitir).
--   1. Crea un Mercado por cada grupo-región, colgado de 'GM', código MER###.
--   2. Asocia países a cada mercado-región (mapeo geográfico).
--   3. Re-apunta datos operativos (NV / OC / Solicitudes / Instructivo) del
--      mercado viejo al nuevo mercado-región equivalente.
--   4. Borra asociaciones país de los mercados viejos.
--   5. Soft-delete de los mercados viejos.
--   6. Soft-delete de los grupos-región (codigo <> 'GM').
--
-- Robusto: sin tabla temporal, con guardas idempotentes (se puede re-ejecutar).
-- Este script HACE COMMIT SOLO al final de los pasos 0-6. Correlo ENTERO.
-- La verificación (V1-V4) va DESPUÉS del commit, es solo lectura: revisá su
-- salida para confirmar que quedó bien.
-- ============================================================================

BEGIN;

-- ── 0) Renombrar el grupo conservado 'GM' → 'TODOS' ──────────────────────────
UPDATE grupos_mercado
SET descripcion = 'TODOS', "actualizadoEn" = NOW(), "actualizadoPor" = 'migracion-mercados'
WHERE codigo = 'GM' AND "eliminadoEn" IS NULL AND descripcion <> 'TODOS';

-- ── 1) Crear los mercados-región bajo 'GM', por empresa ──────────────────────
WITH keeper AS (
  SELECT "empresaId", id AS keeper_id
  FROM grupos_mercado WHERE "eliminadoEn" IS NULL AND codigo = 'GM'
),
regiones AS (
  SELECT g."empresaId", g.descripcion, g."descripcionExtranjera"
  FROM grupos_mercado g WHERE g."eliminadoEn" IS NULL AND g.codigo <> 'GM'
),
maxmer AS (
  SELECT "empresaId",
         COALESCE(MAX(CASE WHEN codigo ~ '^MER[0-9]+$'
                           THEN CAST(SUBSTRING(codigo FROM 4) AS INT) END), 0) AS maxn
  FROM mercados GROUP BY "empresaId"
),
nuevos AS (
  SELECT r."empresaId", k.keeper_id, r.descripcion, r."descripcionExtranjera",
         COALESCE(m.maxn, 0) + ROW_NUMBER() OVER (PARTITION BY r."empresaId" ORDER BY r.descripcion) AS seq
  FROM regiones r
  JOIN keeper k ON k."empresaId" = r."empresaId"
  LEFT JOIN maxmer m ON m."empresaId" = r."empresaId"
  WHERE NOT EXISTS (
    SELECT 1 FROM mercados mx
    WHERE mx."empresaId" = r."empresaId" AND mx."eliminadoEn" IS NULL
      AND mx."grupoMercadoId" = k.keeper_id
      AND UPPER(TRIM(mx.descripcion)) = UPPER(TRIM(r.descripcion))
  )
)
INSERT INTO mercados
  ("empresaId", codigo, descripcion, "descripcionExtranjera", "grupoMercadoId", bloqueado, "creadoEn", "creadoPor")
SELECT "empresaId", 'MER' || LPAD(seq::text, 3, '0'),
       descripcion, "descripcionExtranjera", keeper_id, false, NOW(), 'migracion-mercados'
FROM nuevos;

-- ── 2) Asociar países a los nuevos mercados-región (mapeo geográfico) ────────
WITH mapa(pais_cod, region) AS (VALUES
  ('CAN','NORTEAMERICA'), ('USA','NORTEAMERICA'), ('MEX','NORTEAMERICA'),
  ('CRI','CENTROAMERICA'), ('GTM','CENTROAMERICA'), ('HND','CENTROAMERICA'),
  ('PAN','CENTROAMERICA'), ('SLV','CENTROAMERICA'), ('DOM','CENTROAMERICA'),
  ('GLP','CENTROAMERICA'), ('MTQ','CENTROAMERICA'),
  ('ARG','LATINOAMERICA'), ('BRA','LATINOAMERICA'), ('CHL','LATINOAMERICA'),
  ('COL','LATINOAMERICA'), ('ECU','LATINOAMERICA'), ('VEN','LATINOAMERICA'),
  ('GUF','LATINOAMERICA'),
  ('ESP','EUROPA'), ('PRT','EUROPA'), ('NLD','EUROPA'), ('ROU','EUROPA'),
  ('RUS','RUSIA'),
  ('CHN','ASIA'), ('HKG','ASIA'), ('IND','ASIA'), ('JPN','ASIA'),
  ('KOR','ASIA'), ('TWN','ASIA'),
  ('IDN','SUDESTE ASIATICO'), ('KHM','SUDESTE ASIATICO'), ('MYS','SUDESTE ASIATICO'),
  ('SGP','SUDESTE ASIATICO'), ('THA','SUDESTE ASIATICO'), ('VNM','SUDESTE ASIATICO'),
  ('ARE','MEDIO ORIENTE'), ('ISR','MEDIO ORIENTE'), ('KWT','MEDIO ORIENTE'),
  ('OMN','MEDIO ORIENTE'), ('SAU','MEDIO ORIENTE'), ('TUR','MEDIO ORIENTE')
  -- NO asignados a propósito: ZAF (Sudáfrica), XXX (POR DEFINIR)
)
INSERT INTO mercado_paises ("empresaId", "mercadoId", "paisId", "creadoEn", "creadoPor")
SELECT nm."empresaId", nm.id, p.id, NOW(), 'migracion-mercados'
FROM mapa mp
JOIN paises p ON p.codigo = mp.pais_cod
JOIN grupos_mercado k ON k."eliminadoEn" IS NULL AND k.codigo = 'GM'
JOIN mercados nm ON nm."empresaId" = k."empresaId" AND nm."grupoMercadoId" = k.id
                AND nm."eliminadoEn" IS NULL AND UPPER(TRIM(nm.descripcion)) = mp.region
WHERE NOT EXISTS (
  SELECT 1 FROM mercado_paises x
  WHERE x."empresaId" = nm."empresaId" AND x."mercadoId" = nm.id AND x."paisId" = p.id
);

-- ── 3) Re-apuntar operativos: mercado viejo → nuevo mercado-región ───────────
--     mapeo = (mercado bajo grupo-región) -> (mercado bajo 'GM' con misma desc.)
UPDATE notas_venta nv SET "mercadoId" = map.new_id
FROM (
  SELECT om.id AS old_id, nm.id AS new_id
  FROM mercados om
  JOIN grupos_mercado g ON g.id = om."grupoMercadoId" AND g."eliminadoEn" IS NULL AND g.codigo <> 'GM'
  JOIN grupos_mercado k ON k."empresaId" = om."empresaId" AND k."eliminadoEn" IS NULL AND k.codigo = 'GM'
  JOIN mercados nm ON nm."empresaId" = om."empresaId" AND nm."grupoMercadoId" = k.id
                  AND nm."eliminadoEn" IS NULL AND UPPER(TRIM(nm.descripcion)) = UPPER(TRIM(g.descripcion))
  WHERE om."eliminadoEn" IS NULL AND nm.id <> om.id
) map
WHERE nv."mercadoId" = map.old_id;

UPDATE ordenes_compra oc SET "destinoMercadoId" = map.new_id
FROM (
  SELECT om.id AS old_id, nm.id AS new_id
  FROM mercados om
  JOIN grupos_mercado g ON g.id = om."grupoMercadoId" AND g."eliminadoEn" IS NULL AND g.codigo <> 'GM'
  JOIN grupos_mercado k ON k."empresaId" = om."empresaId" AND k."eliminadoEn" IS NULL AND k.codigo = 'GM'
  JOIN mercados nm ON nm."empresaId" = om."empresaId" AND nm."grupoMercadoId" = k.id
                  AND nm."eliminadoEn" IS NULL AND UPPER(TRIM(nm.descripcion)) = UPPER(TRIM(g.descripcion))
  WHERE om."eliminadoEn" IS NULL AND nm.id <> om.id
) map
WHERE oc."destinoMercadoId" = map.old_id;

UPDATE solicitudes_inspeccion si SET "mercadoId" = map.new_id
FROM (
  SELECT om.id AS old_id, nm.id AS new_id
  FROM mercados om
  JOIN grupos_mercado g ON g.id = om."grupoMercadoId" AND g."eliminadoEn" IS NULL AND g.codigo <> 'GM'
  JOIN grupos_mercado k ON k."empresaId" = om."empresaId" AND k."eliminadoEn" IS NULL AND k.codigo = 'GM'
  JOIN mercados nm ON nm."empresaId" = om."empresaId" AND nm."grupoMercadoId" = k.id
                  AND nm."eliminadoEn" IS NULL AND UPPER(TRIM(nm.descripcion)) = UPPER(TRIM(g.descripcion))
  WHERE om."eliminadoEn" IS NULL AND nm.id <> om.id
) map
WHERE si."mercadoId" = map.old_id;

UPDATE instructivo_embalaje_detalle d SET "mercadoId" = map.new_id
FROM (
  SELECT om.id AS old_id, nm.id AS new_id
  FROM mercados om
  JOIN grupos_mercado g ON g.id = om."grupoMercadoId" AND g."eliminadoEn" IS NULL AND g.codigo <> 'GM'
  JOIN grupos_mercado k ON k."empresaId" = om."empresaId" AND k."eliminadoEn" IS NULL AND k.codigo = 'GM'
  JOIN mercados nm ON nm."empresaId" = om."empresaId" AND nm."grupoMercadoId" = k.id
                  AND nm."eliminadoEn" IS NULL AND UPPER(TRIM(nm.descripcion)) = UPPER(TRIM(g.descripcion))
  WHERE om."eliminadoEn" IS NULL AND nm.id <> om.id
) map
WHERE d."mercadoId" = map.old_id;

-- ── 4) Limpiar asociaciones país de los mercados viejos ──────────────────────
DELETE FROM mercado_paises mp
USING mercados om
JOIN grupos_mercado g ON g.id = om."grupoMercadoId" AND g."eliminadoEn" IS NULL AND g.codigo <> 'GM'
WHERE mp."mercadoId" = om.id AND om."eliminadoEn" IS NULL;

-- ── 5) Soft-delete de los mercados viejos ────────────────────────────────────
UPDATE mercados om SET "eliminadoEn" = NOW(), "eliminadoPor" = 'migracion-mercados'
FROM grupos_mercado g
WHERE g.id = om."grupoMercadoId" AND g."eliminadoEn" IS NULL AND g.codigo <> 'GM'
  AND om."eliminadoEn" IS NULL;

-- ── 6) Soft-delete de los grupos-región (codigo <> 'GM') ─────────────────────
UPDATE grupos_mercado SET "eliminadoEn" = NOW(), "eliminadoPor" = 'migracion-mercados'
WHERE "eliminadoEn" IS NULL AND codigo <> 'GM';

-- ── CONFIRMAR LOS PASOS 0-6 ──────────────────────────────────────────────────
COMMIT;

-- ============================================================================
-- VERIFICACIÓN (post-commit, solo lectura)
-- ============================================================================

-- V1) Mercados-región creados (8 por empresa con grupo 'GM')
SELECT m."empresaId", m.codigo, m.descripcion, g.descripcion AS grupo
FROM mercados m JOIN grupos_mercado g ON g.id = m."grupoMercadoId"
WHERE m."creadoPor" = 'migracion-mercados' AND m."eliminadoEn" IS NULL
ORDER BY m."empresaId", m.descripcion;

-- V2) Países por nuevo mercado
SELECT m."empresaId", m.descripcion AS mercado, count(mp."paisId") AS paises,
       string_agg(p.codigo, ', ' ORDER BY p.codigo) AS paises_cod
FROM mercados m
LEFT JOIN mercado_paises mp ON mp."mercadoId" = m.id
LEFT JOIN paises p ON p.id = mp."paisId"
WHERE m."creadoPor" = 'migracion-mercados' AND m."eliminadoEn" IS NULL
GROUP BY m."empresaId", m.descripcion
ORDER BY m."empresaId", m.descripcion;

-- V3) ¿Algún operativo apuntando a un mercado eliminado? (debe ser 0)
SELECT 'nota_venta' t, count(*) FROM notas_venta nv JOIN mercados m ON m.id=nv."mercadoId" WHERE m."eliminadoEn" IS NOT NULL
UNION ALL SELECT 'orden_compra', count(*) FROM ordenes_compra oc JOIN mercados m ON m.id=oc."destinoMercadoId" WHERE m."eliminadoEn" IS NOT NULL
UNION ALL SELECT 'solicitud', count(*) FROM solicitudes_inspeccion si JOIN mercados m ON m.id=si."mercadoId" WHERE m."eliminadoEn" IS NOT NULL
UNION ALL SELECT 'instructivo', count(*) FROM instructivo_embalaje_detalle d JOIN mercados m ON m.id=d."mercadoId" WHERE m."eliminadoEn" IS NOT NULL;

-- V4) Grupos activos que quedan (debe ser solo 'GM' = 'TODOS' por empresa)
SELECT "empresaId", codigo, descripcion FROM grupos_mercado
WHERE "eliminadoEn" IS NULL ORDER BY "empresaId", codigo;

-- ============================================================================
-- Ya se hizo COMMIT arriba. Si V3 no da 0 o V1 sale vacío, avisame y lo revierto
-- (los cambios usan soft-delete y marca 'migracion-mercados', son reversibles).
-- ============================================================================

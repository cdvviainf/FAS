-- ============================================================================
-- Países v3 — reapuntar referencias a países YA ANULADOS (2026-12-07)
-- Contexto: los dedupes anteriores ('rollback-carga-masiva' 2026-10-01,
-- borrado por UI 2026-11-04 y 'dedupe-paises' 2026-11-04) anularon países sin
-- reapuntar las FKs. Quedaron 287 referencias a países anulados:
--   entidades 209 · puertos 75 · mercado_paises 3.
-- El v2 (dedupe-paises-v2) ya se aplicó y no dejó referencias colgando.
--
-- Mapeo: país anulado → país ACTIVO con código ≤3 y la misma descripción.
-- Caso especial: "ISLAS  GUADALOUPE" (id 63 anulado, id 145 activo, mal escrito)
-- → GLP "ISLAS GUADALUPE" (id 20); además se anula el 145.
--
-- mercado_paises: las 3 filas con país 71 (POR DEFINIR anulado) YA tienen su
-- gemelo con país 28 en el mismo mercado (el único empresa+mercado+país
-- chocaría). La tabla no tiene eliminadoEn y no se borra físicamente (regla #8),
-- así que se dejan como están: son redundantes y apuntan a un país anulado.
-- Ejecutar en UNA transacción. Revisar el paso 1 antes del COMMIT.
-- ============================================================================

BEGIN;

CREATE TEMP TABLE map_paises_v3 ON COMMIT DROP AS
SELECT p.id AS old_id, keep.id AS keep_id, p.codigo AS old_codigo,
       keep.codigo AS keep_codigo, p.descripcion
FROM paises p
JOIN LATERAL (
  SELECT k.id, k.codigo FROM paises k
  WHERE k."eliminadoEn" IS NULL AND char_length(k.codigo) <= 3
    AND upper(trim(k.descripcion)) = upper(trim(p.descripcion))
  ORDER BY k.id LIMIT 1
) keep ON true
WHERE p."eliminadoEn" IS NOT NULL
UNION ALL
SELECT g.id, 20, g.codigo, 'GLP', g.descripcion
FROM paises g
WHERE g.id IN (63, 145) AND g.codigo = 'ISLAS  GUADALOUPE';

-- 1) PREVIEW
SELECT * FROM map_paises_v3 ORDER BY descripcion, old_id;
SELECT
  (SELECT count(*) FROM entidades           WHERE "paisId"        IN (SELECT old_id FROM map_paises_v3)) AS entidades,
  (SELECT count(*) FROM entidad_direcciones WHERE "paisId"        IN (SELECT old_id FROM map_paises_v3)) AS ent_dir,
  (SELECT count(*) FROM empresa_direcciones WHERE "paisId"        IN (SELECT old_id FROM map_paises_v3)) AS emp_dir,
  (SELECT count(*) FROM puertos             WHERE "paisId"        IN (SELECT old_id FROM map_paises_v3)) AS puertos,
  (SELECT count(*) FROM embarques           WHERE "paisDestinoId" IN (SELECT old_id FROM map_paises_v3)) AS embarques,
  (SELECT count(*) FROM notas_venta         WHERE "paisDestinoId" IN (SELECT old_id FROM map_paises_v3)) AS notas_venta;
-- Esperado (verificado en solo lectura 2026-12-07): 124 mapeos sin repetir;
-- entidades 211 · entidad_direcciones 2 (apuntan al 145) · puertos 75 · resto 0.

-- 2) Reapuntar FKs simples.
UPDATE entidades           t SET "paisId"        = m.keep_id FROM map_paises_v3 m WHERE t."paisId"        = m.old_id;
UPDATE entidad_direcciones t SET "paisId"        = m.keep_id FROM map_paises_v3 m WHERE t."paisId"        = m.old_id;
UPDATE empresa_direcciones t SET "paisId"        = m.keep_id FROM map_paises_v3 m WHERE t."paisId"        = m.old_id;
UPDATE puertos             t SET "paisId"        = m.keep_id FROM map_paises_v3 m WHERE t."paisId"        = m.old_id;
UPDATE embarques           t SET "paisDestinoId" = m.keep_id FROM map_paises_v3 m WHERE t."paisDestinoId" = m.old_id;
UPDATE notas_venta         t SET "paisDestinoId" = m.keep_id FROM map_paises_v3 m WHERE t."paisDestinoId" = m.old_id;

-- 3) N:M: reapuntar solo donde NO choca con el único (empresa+mercado+país);
--    las que chocarían ya tienen su gemelo y se dejan (ver nota arriba).
UPDATE mercado_paises t SET "paisId" = m.keep_id
FROM map_paises_v3 m
WHERE t."paisId" = m.old_id
  AND NOT EXISTS (SELECT 1 FROM mercado_paises x
                  WHERE x."empresaId" = t."empresaId" AND x."mercadoId" = t."mercadoId"
                    AND x."paisId" = m.keep_id);
UPDATE solicitud_inspeccion_paises t SET "paisId" = m.keep_id
FROM map_paises_v3 m
WHERE t."paisId" = m.old_id
  AND NOT EXISTS (SELECT 1 FROM solicitud_inspeccion_paises x
                  WHERE x."solicitudId" = t."solicitudId"
                    AND x."paisId" = m.keep_id);

-- 4) Anular el "ISLAS  GUADALOUPE" activo (id 145), ya sin referencias.
UPDATE paises SET "eliminadoEn" = now(), "eliminadoPor" = 'dedupe-paises-v3'
WHERE id = 145 AND "eliminadoEn" IS NULL;

-- 5) Verificación: referencias a países anulados por tabla.
--    Esperado: todo 0 salvo mercado_paises = 3 (redundantes, ver nota).
SELECT t.tabla, count(*)
FROM (SELECT 'entidades' tabla, "paisId" pid FROM entidades
      UNION ALL SELECT 'entidad_direcciones', "paisId" FROM entidad_direcciones
      UNION ALL SELECT 'empresa_direcciones', "paisId" FROM empresa_direcciones
      UNION ALL SELECT 'puertos', "paisId" FROM puertos
      UNION ALL SELECT 'embarques', "paisDestinoId" FROM embarques
      UNION ALL SELECT 'notas_venta', "paisDestinoId" FROM notas_venta
      UNION ALL SELECT 'mercado_paises', "paisId" FROM mercado_paises
      UNION ALL SELECT 'solicitud_inspeccion_paises', "paisId" FROM solicitud_inspeccion_paises) t
JOIN paises p ON p.id = t.pid AND p."eliminadoEn" IS NOT NULL
GROUP BY 1;

-- Si todo cuadra: COMMIT;  si no: ROLLBACK;

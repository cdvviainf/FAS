-- ============================================================================
-- Copiar Mercados de una empresa ORIGEN a las demás empresas (2026-11-04)
-- Mercado y GrupoMercado son POR-EMPRESA; se duplica por código al resto de
-- empresas activas, mapeando el GrupoMercado por código. Se arrastran también
-- las asociaciones Mercado↔País (País es global, el paisId es el mismo).
--
-- ORIGEN: cambia 'AGROSAN' por el código de la empresa fuente si corresponde.
-- Idempotente: no duplica lo que ya existe (por código / asociación).
-- Corre los 3 pasos EN ORDEN. El paso 0 es solo preview.
-- ============================================================================

-- 0) PREVIEW — qué mercados se copiarían y a qué empresas.
SELECT e.codigo AS empresa_destino, m.codigo AS mercado, m.descripcion, gs.codigo AS grupo_mercado
FROM mercados m
JOIN empresas src ON src.id = m."empresaId" AND src.codigo = 'AGROSAN'
JOIN grupos_mercado gs ON gs.id = m."grupoMercadoId"
CROSS JOIN empresas e
WHERE m."eliminadoEn" IS NULL
  AND e."eliminadoEn" IS NULL AND e.codigo <> 'AGROSAN'
  AND NOT EXISTS (
    SELECT 1 FROM mercados m2 WHERE m2."empresaId" = e.id AND m2.codigo = m.codigo AND m2."eliminadoEn" IS NULL
  )
ORDER BY e.codigo, m.codigo;

-- 1) Copiar los GrupoMercado que falten en cada empresa destino (el Mercado los
--    necesita por la FK compuesta (empresaId, grupoMercadoId)).
INSERT INTO grupos_mercado ("empresaId", codigo, descripcion, "descripcionExtranjera", "creadoPor", "creadoEn")
SELECT e.id, g.codigo, g.descripcion, g."descripcionExtranjera", 'copia-mercados', now()
FROM grupos_mercado g
JOIN empresas src ON src.id = g."empresaId" AND src.codigo = 'AGROSAN'
CROSS JOIN empresas e
WHERE g."eliminadoEn" IS NULL
  AND e."eliminadoEn" IS NULL AND e.codigo <> 'AGROSAN'
  AND NOT EXISTS (
    SELECT 1 FROM grupos_mercado g2
    WHERE g2."empresaId" = e.id AND g2.codigo = g.codigo AND g2."eliminadoEn" IS NULL
  );

-- 2) Copiar los Mercados que falten, mapeando el GrupoMercado por código.
INSERT INTO mercados ("empresaId", codigo, descripcion, "descripcionExtranjera", "grupoMercadoId", "creadoPor", "creadoEn")
SELECT e.id, m.codigo, m.descripcion, m."descripcionExtranjera", gt.id, 'copia-mercados', now()
FROM mercados m
JOIN empresas src ON src.id = m."empresaId" AND src.codigo = 'AGROSAN'
JOIN grupos_mercado gs ON gs.id = m."grupoMercadoId"
CROSS JOIN empresas e
JOIN grupos_mercado gt ON gt."empresaId" = e.id AND gt.codigo = gs.codigo AND gt."eliminadoEn" IS NULL
WHERE m."eliminadoEn" IS NULL
  AND e."eliminadoEn" IS NULL AND e.codigo <> 'AGROSAN'
  AND NOT EXISTS (
    SELECT 1 FROM mercados m2 WHERE m2."empresaId" = e.id AND m2.codigo = m.codigo AND m2."eliminadoEn" IS NULL
  );

-- 3) Copiar las asociaciones Mercado↔País (paisId global), mapeando el mercado
--    destino por código.
INSERT INTO mercado_paises ("empresaId", "mercadoId", "paisId", "creadoPor", "creadoEn")
SELECT e.id, mt.id, mp."paisId", 'copia-mercados', now()
FROM mercado_paises mp
JOIN mercados ms ON ms.id = mp."mercadoId"
JOIN empresas src ON src.id = ms."empresaId" AND src.codigo = 'AGROSAN'
CROSS JOIN empresas e
JOIN mercados mt ON mt."empresaId" = e.id AND mt.codigo = ms.codigo AND mt."eliminadoEn" IS NULL
WHERE ms."eliminadoEn" IS NULL
  AND e."eliminadoEn" IS NULL AND e.codigo <> 'AGROSAN'
  AND NOT EXISTS (
    SELECT 1 FROM mercado_paises mp2
    WHERE mp2."empresaId" = e.id AND mp2."mercadoId" = mt.id AND mp2."paisId" = mp."paisId"
  );

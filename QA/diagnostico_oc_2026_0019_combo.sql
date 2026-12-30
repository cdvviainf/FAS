-- ============================================================================
-- DIAGNÓSTICO (solo SELECT) — Recepción contra OC-2026-0019: "KIWIS / HAYWARD /
-- CAT 1 / Plastico 10 Kg Granel [AGROSAN] ... no está en la Orden de Compra".
-- La OC tiene exactamente esa línea; la sospecha es un maestro DUPLICADO (mismo
-- código o descripción, distinto id): el motor resuelve el texto con findFirst
-- (código O descripción, sin orden) y puede tomar el registro que no usa la OC.
-- Correr con default_transaction_read_only = on.
-- ============================================================================

-- 1) La línea de la OC, con los ids y códigos que usa.
SELECT oc.id AS oc_id, oc."empresaId", oc.estado, ocl.id AS linea_id,
       esp.id AS especie_id,  esp.codigo AS especie_cod,  esp.descripcion AS especie,
       var.id AS variedad_id, var.codigo AS variedad_cod, var.descripcion AS variedad,
       cat.id AS categoria_id, cat.codigo AS categoria_cod, cat.descripcion AS categoria,
       art.id AS articulo_id, art.codigo AS articulo_cod, art.descripcion AS articulo,
       eti.id AS etiqueta_id, eti.codigo AS etiqueta_cod, eti.descripcion AS etiqueta
  FROM ordenes_compra oc
  JOIN orden_compra_linea ocl ON ocl."ordenCompraId" = oc.id AND ocl."eliminadoEn" IS NULL
  JOIN especies esp ON esp.id = ocl."especieId"
  JOIN variedades var ON var.id = ocl."variedadId"
  LEFT JOIN categorias cat ON cat.id = ocl."categoriaId"
  JOIN articulos art ON art.id = ocl."articuloId"
  LEFT JOIN etiquetas eti ON eti.id = ocl."etiquetaId"
 WHERE oc.numero = 'OC-2026-0019' AND oc."eliminadoEn" IS NULL;

-- 2) Candidatos que el motor podría tomar para cada texto (misma empresa de la
--    OC; vigentes). Más de una fila por campo = duplicado → ésa es la causa.
WITH oc AS (
  SELECT "empresaId" FROM ordenes_compra WHERE numero = 'OC-2026-0019' AND "eliminadoEn" IS NULL
)
SELECT 'especie' AS campo, e.id, e.codigo, e.descripcion, NULL::int AS especie_id
  FROM especies e, oc WHERE e."empresaId" = oc."empresaId" AND e."eliminadoEn" IS NULL
   AND (upper(e.codigo) = 'KIWIS' OR upper(e.descripcion) = 'KIWIS')
UNION ALL
SELECT 'variedad', v.id, v.codigo, v.descripcion, v."especieId"
  FROM variedades v, oc WHERE v."empresaId" = oc."empresaId" AND v."eliminadoEn" IS NULL
   AND (upper(v.codigo) = 'HAYWARD' OR upper(v.descripcion) = 'HAYWARD')
UNION ALL
SELECT 'categoria', c.id, c.codigo, c.descripcion, c."especieId"
  FROM categorias c, oc WHERE c."empresaId" = oc."empresaId" AND c."eliminadoEn" IS NULL
   AND (upper(c.codigo) = 'CAT 1' OR upper(c.descripcion) = 'CAT 1')
UNION ALL
SELECT 'articulo', a.id, a.codigo, a.descripcion, NULL
  FROM articulos a, oc WHERE a."empresaId" = oc."empresaId" AND a.tipo = 'EMBALAJE' AND a.activo
   AND (upper(a.codigo) IN ('PG10', 'PLASTICO 10 KG GRANEL') OR upper(a.descripcion) IN ('PG10', 'PLASTICO 10 KG GRANEL'))
UNION ALL
SELECT 'etiqueta', t.id, t.codigo, t.descripcion, NULL
  FROM etiquetas t, oc WHERE t."empresaId" = oc."empresaId" AND t."eliminadoEn" IS NULL AND NOT t.bloqueado
   AND (upper(t.codigo) = 'AGROSAN' OR upper(t.descripcion) = 'AGROSAN')
ORDER BY campo, id;

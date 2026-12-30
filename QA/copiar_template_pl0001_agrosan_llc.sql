-- Copia el Template de Carga PL0001 "ESTANDAR PACKING LIST" (PACKING_LIST) de
-- AGROSAN a AGROSAN LLC, con sus 14 campos (2026-12-14). Mismo patrón que
-- copiar_template_packing_list_agdry.sql. Idempotente: no copia si LLC ya tiene
-- un PL0001 vigente. Ejecutar en transacción y revisar los SELECT antes del COMMIT.
BEGIN;

-- 0. Vista previa.
SELECT t.id, t.codigo, t.descripcion,
       (SELECT count(*) FROM templates_carga_campos c WHERE c."templateCargaId" = t.id) AS campos,
       EXISTS (
         SELECT 1 FROM templates_carga d
         JOIN empresas ed ON ed.id = d."empresaId" AND ed.codigo = 'AGROSAN LLC'
         WHERE d.codigo = t.codigo AND d."eliminadoEn" IS NULL
       ) AS ya_en_llc
FROM templates_carga t
JOIN empresas e ON e.id = t."empresaId" AND e.codigo = 'AGROSAN'
WHERE t.codigo = 'PL0001' AND t.tipo = 'PACKING_LIST' AND t."eliminadoEn" IS NULL;

-- 1. Copia cabecera + campos.
WITH destino AS (
  SELECT id AS "empresaId" FROM empresas WHERE codigo = 'AGROSAN LLC'
),
origen AS (
  SELECT t.*
  FROM templates_carga t
  JOIN empresas e ON e.id = t."empresaId" AND e.codigo = 'AGROSAN'
  WHERE t.codigo = 'PL0001' AND t.tipo = 'PACKING_LIST' AND t."eliminadoEn" IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM templates_carga d, destino
      WHERE d."empresaId" = destino."empresaId" AND d.codigo = t.codigo AND d."eliminadoEn" IS NULL
    )
),
nuevos AS (
  INSERT INTO templates_carga
    ("empresaId", codigo, tipo, descripcion, "tieneCabecera", "filaCabecera", "filaPrimerRegistro", bloqueado, "creadoPor")
  SELECT destino."empresaId", o.codigo, o.tipo, o.descripcion, o."tieneCabecera", o."filaCabecera", o."filaPrimerRegistro", o.bloqueado, 'sistema'
  FROM origen o CROSS JOIN destino
  RETURNING id, codigo
)
INSERT INTO templates_carga_campos ("templateCargaId", campo, columna)
SELECT n.id, c.campo, c.columna
FROM nuevos n
JOIN origen o ON o.codigo = n.codigo
JOIN templates_carga_campos c ON c."templateCargaId" = o.id;

-- 2. Verificación: PL0001 en las 3 empresas con 14 campos.
SELECT e.codigo AS empresa, t.id, t.codigo, t.descripcion, count(c.id) AS campos
FROM templates_carga t
JOIN empresas e ON e.id = t."empresaId"
LEFT JOIN templates_carga_campos c ON c."templateCargaId" = t.id
WHERE t.codigo = 'PL0001' AND t."eliminadoEn" IS NULL
GROUP BY e.codigo, t.id, t.codigo, t.descripcion
ORDER BY e.codigo;

-- COMMIT;   -- o ROLLBACK;

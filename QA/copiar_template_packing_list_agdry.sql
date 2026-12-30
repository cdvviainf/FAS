-- Copia los Templates de Carga de tipo PACKING_LIST activos de AGROSAN a
-- AGDRY (con sus campos). Idempotente: salta los que AGDRY ya tenga activos
-- con el mismo código.
-- Ejecutar dentro de una transacción y revisar los SELECT antes del COMMIT.
BEGIN;

-- 0. Vista previa: templates PL de origen y si ya existen en AGDRY.
SELECT t.id, t.codigo, t.descripcion,
       (SELECT count(*) FROM templates_carga_campos c WHERE c."templateCargaId" = t.id) AS campos,
       EXISTS (
         SELECT 1 FROM templates_carga d
         JOIN empresas ed ON ed.id = d."empresaId" AND ed.codigo = 'AGDRY'
         WHERE d.codigo = t.codigo AND d."eliminadoEn" IS NULL
       ) AS ya_en_agdry
FROM templates_carga t
JOIN empresas e ON e.id = t."empresaId" AND e.codigo = 'AGROSAN'
WHERE t.tipo = 'PACKING_LIST' AND t."eliminadoEn" IS NULL
ORDER BY t.id;

-- 1. Copia cabecera + campos.
WITH destino AS (
  SELECT id AS "empresaId" FROM empresas WHERE codigo = 'AGDRY'
),
origen AS (
  SELECT t.*
  FROM templates_carga t
  JOIN empresas e ON e.id = t."empresaId" AND e.codigo = 'AGROSAN'
  WHERE t.tipo = 'PACKING_LIST' AND t."eliminadoEn" IS NULL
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

-- 2. Verificación: los PL de ambas empresas deben tener la misma cantidad de campos.
SELECT e.codigo AS empresa, t.id, t.codigo, t.descripcion, count(c.id) AS campos
FROM templates_carga t
JOIN empresas e ON e.id = t."empresaId"
LEFT JOIN templates_carga_campos c ON c."templateCargaId" = t.id
WHERE t.tipo = 'PACKING_LIST' AND t."eliminadoEn" IS NULL AND e.codigo IN ('AGROSAN', 'AGDRY')
GROUP BY e.codigo, t.id, t.codigo, t.descripcion
ORDER BY t.codigo, e.codigo;

-- COMMIT;   -- o ROLLBACK;

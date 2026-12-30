-- Copia el Template de Carga BASE (Recepción) de Agrosan a toda empresa que
-- aún no tenga uno activo con código BASE (ej. AGDRY). Idempotente: si ya
-- existe, no hace nada. El seed solo lo crea para Agrosan.
-- Ejecutar dentro de una transacción y revisar el SELECT final antes del COMMIT.
BEGIN;

WITH origen AS (
  SELECT t.*
  FROM templates_carga t
  WHERE t.codigo = 'BASE' AND t."eliminadoEn" IS NULL
  ORDER BY t.id
  LIMIT 1
),
destinos AS (
  SELECT e.id AS "empresaId"
  FROM empresas e
  WHERE NOT EXISTS (
    SELECT 1 FROM templates_carga t
    WHERE t."empresaId" = e.id AND t.codigo = 'BASE' AND t."eliminadoEn" IS NULL
  )
),
nuevos AS (
  INSERT INTO templates_carga
    ("empresaId", codigo, tipo, descripcion, "tieneCabecera", "filaCabecera", "filaPrimerRegistro", bloqueado, "creadoPor")
  SELECT d."empresaId", o.codigo, o.tipo, o.descripcion, o."tieneCabecera", o."filaCabecera", o."filaPrimerRegistro", o.bloqueado, 'sistema'
  FROM destinos d CROSS JOIN origen o
  RETURNING id
)
INSERT INTO templates_carga_campos ("templateCargaId", campo, columna)
SELECT n.id, c.campo, c.columna
FROM nuevos n
CROSS JOIN origen o
JOIN templates_carga_campos c ON c."templateCargaId" = o.id;

-- Verificación: debe aparecer BASE con 14 campos por empresa.
SELECT e.id, e."razonSocial", t.id AS template_id, t.codigo, count(c.id) AS campos
FROM empresas e
LEFT JOIN templates_carga t ON t."empresaId" = e.id AND t.codigo = 'BASE' AND t."eliminadoEn" IS NULL
LEFT JOIN templates_carga_campos c ON c."templateCargaId" = t.id
GROUP BY e.id, e."razonSocial", t.id, t.codigo
ORDER BY e.id;

-- COMMIT;   -- o ROLLBACK;

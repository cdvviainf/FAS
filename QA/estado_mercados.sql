-- Solo lectura. Una fila decisiva sobre el estado de la migración.
SELECT
  (SELECT count(*) FROM mercados       WHERE "creadoPor" = 'migracion-mercados') AS mercados_creados,
  (SELECT count(*) FROM mercado_paises WHERE "creadoPor" = 'migracion-mercados') AS asociaciones_creadas,
  (SELECT string_agg(DISTINCT m."empresaId"::text, ',')
     FROM mercado_paises mp JOIN mercados m ON m.id = mp."mercadoId")            AS empresas_con_asociacion,
  (SELECT count(*) FROM grupos_mercado
     WHERE "eliminadoEn" IS NULL AND codigo <> 'GM')                            AS grupos_region_aun_activos;

-- Mercados nuevos + cuántos países tiene asociado cada uno
SELECT m."empresaId", m.codigo, m.descripcion, count(mp."paisId") AS paises
FROM mercados m
LEFT JOIN mercado_paises mp ON mp."mercadoId" = m.id
WHERE m."creadoPor" = 'migracion-mercados' AND m."eliminadoEn" IS NULL
GROUP BY m."empresaId", m.codigo, m.descripcion
ORDER BY m."empresaId", m.descripcion;

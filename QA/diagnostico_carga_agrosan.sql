-- ============================================================================
-- DIAGNÓSTICO: entender qué pasó antes de borrar (FK error en articulo 261)
-- Todo es SELECT, no modifica nada. Comparte los resultados.
-- ============================================================================

-- 1) ¿Qué es el artículo 261? (¿es el embalaje de AGDRY "Logo Agdry" o uno propio de Agrosan?)
SELECT a.id, a.codigo, a.descripcion, e.codigo AS empresa, a."creadoEn", a."creadoPor"
  FROM articulos a JOIN empresas e ON e.id = a."empresaId"
 WHERE a.id = 261;

-- 2) ¿Qué Factura Nacional lo referencia? (¿es una factura real de Agrosan?)
SELECT fn.id, fn.folio, fn.estado, fn."creadoEn"
  FROM factura_nacional_lineas l
  JOIN facturas_nacional fn ON fn.id = l."facturaNacionalId"
 WHERE l."articuloId" = 261;

-- 3) VENTANA DE LA CARGA: los puertos (77 filas insertadas de golpe) delatan el
--    minuto exacto de la carga. Busca el minuto con un pico grande de filas.
SELECT date_trunc('minute', "creadoEn") AS minuto, count(*) AS filas
  FROM puertos
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo = 'AGROSAN')
   AND "creadoEn"::date = CURRENT_DATE
 GROUP BY 1 ORDER BY 1;

-- 4) Artículos creados HOY en Agrosan, por minuto. Si hay varios minutos / muchas
--    filas, significa que Agrosan también cargó/creó SUS artículos hoy → filtrar
--    por "todo el día" borra de más. La carga de AGDRY trajo UN solo artículo.
SELECT date_trunc('minute', "creadoEn") AS minuto, count(*) AS filas
  FROM articulos
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo = 'AGROSAN')
   AND "creadoEn"::date = CURRENT_DATE
 GROUP BY 1 ORDER BY 1;

-- 5) ¿Cuántos artículos "de hoy" están ya referenciados por facturas nacionales?
--    (si es >0 y la carga solo trajo 1 artículo, esos referenciados son de Agrosan)
SELECT count(DISTINCT a.id) AS articulos_hoy_referenciados_en_factura
  FROM articulos a
  JOIN factura_nacional_lineas l ON l."articuloId" = a.id
 WHERE a."empresaId" = (SELECT id FROM empresas WHERE codigo = 'AGROSAN')
   AND a."creadoEn"::date = CURRENT_DATE;

-- 6) Mismo clustering para especies (la carga trajo 15 de golpe) — confirma el
--    minuto de la carga desde otra tabla.
SELECT date_trunc('minute', "creadoEn") AS minuto, count(*) AS filas
  FROM especies
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo = 'AGROSAN')
   AND "creadoEn"::date = CURRENT_DATE
 GROUP BY 1 ORDER BY 1;

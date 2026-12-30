-- ============================================================================
-- VISTA th_stock_fruta — mismo detalle que el reporte de Stock de Fruta.
-- Stock DISPONIBLE = pallets no reservados a un Embarque (embarqueId IS NULL) y
-- no eliminados. Grano: una fila por LÍNEA de pallet (especie/embalaje/variedad/
-- categoría/calibre con sus cajas), igual que el reporte en pantalla.
-- Solo descripciones + medidas; siempre con empresa_id para filtrar por empresa.
-- (+ antigüedad = hoy − fecha de embalaje.)
--
-- 2026-11-17:
--   empresa         empresas.razonSocial
--   temporada       temporadas.descripcion — temporada propia del pallet
--                   (pallets.temporadaId, migración 20261116150000)
--   articulo_venta  descripción comercial del artículo (Articulo.descripcionComercial,
--                   si está vacía cae a `descripcion`, igual que el sistema);
--                   `articulo` sigue siendo Articulo.descripcion
--   predio          predio de la línea de pallet (pallet_lineas.predioId)
--   csg_codigo / csg_nombre  ahora salen del PREDIO DE LA LÍNEA. Si la línea no
--                   tiene predio (cargas anteriores al 2026-11-13 o líneas a mano)
--                   cae a los CSG de todos los predios del productor, como el
--                   Packing List.
-- DROP + CREATE: se repone OWNER y GRANT al final.
-- Requiere aplicada la migración 20261116150000_temporada_cabeceras.
-- ============================================================================
DROP VIEW IF EXISTS th_stock_fruta;
CREATE VIEW th_stock_fruta AS
WITH csg AS (
  -- Respaldo: CSG de todos los predios del productor (para líneas sin predio).
  SELECT "empresaId", "entidadId",
         string_agg(DISTINCT "codigoCsg", ', ') FILTER (WHERE "codigoCsg" IS NOT NULL) AS codigo_csg,
         string_agg(DISTINCT "nombreCsg", ', ') FILTER (WHERE "nombreCsg" IS NOT NULL) AS nombre_csg
    FROM predios
   WHERE "eliminadoEn" IS NULL
   GROUP BY "empresaId", "entidadId"
)
SELECT
    p."empresaId"                 AS empresa_id,
    emp."razonSocial"             AS empresa,
    temp.descripcion              AS temporada,
    p."numeroPallet"              AS numero_pallet,
    rec.estado::text              AS recepcion_estado,
    COALESCE(prod."razonSocial", prod.descripcion)   AS productor,
    pre.descripcion               AS predio,
    CASE WHEN pl."predioId" IS NOT NULL THEN pre."codigoCsg" ELSE csg.codigo_csg END AS csg_codigo,
    CASE WHEN pl."predioId" IS NOT NULL THEN pre."nombreCsg" ELSE csg.nombre_csg END AS csg_nombre,
    COALESCE(pla."razonSocial",  pla.descripcion)    AS planta,
    COALESCE(pack."razonSocial", pack.descripcion)   AS packing,
    esp.descripcion               AS especie,
    art.descripcion               AS articulo,          -- Embalaje
    COALESCE(NULLIF(btrim(art."descripcionComercial"), ''), art.descripcion) AS articulo_venta,
    var.descripcion               AS variedad,
    cat.descripcion               AS categoria,
    cal.descripcion               AS calibre,
    etq.descripcion               AS etiqueta,
    pl.cajas                      AS cajas,
    art."kgNetoEnvase"            AS kg_neto_envase,
    (COALESCE(art."kgNetoEnvase", 0) * pl.cajas)  AS net_kg,
    pl."fechaEmbalaje"            AS fecha_embalaje,
    (CURRENT_DATE - pl."fechaEmbalaje"::date)      AS antiguedad_dias,
    nc.descripcion                AS nota_calidad,
    nco.descripcion               AS nota_condicion,
    p.temperatura                 AS temperatura,
    p.termografo                  AS termografo,
    p.completo                    AS pallet_completo,
    p."creadoEn"                  AS fecha_ingreso
  FROM pallets p
  JOIN pallet_lineas pl ON pl."palletId" = p.id AND pl."eliminadoEn" IS NULL
  JOIN empresas     emp ON emp.id = p."empresaId"
  JOIN temporadas   temp ON temp."empresaId" = p."empresaId" AND temp.id = p."temporadaId"
  JOIN recepciones  rec ON rec."empresaId" = p."empresaId" AND rec.id = p."recepcionId"
  JOIN especies     esp ON esp.id = pl."especieId"
  JOIN variedades   var ON var.id = pl."variedadId"
  JOIN categorias   cat ON cat.id = pl."categoriaId"
  JOIN calibres     cal ON cal.id = pl."calibreId"
  JOIN articulos    art ON art.id = pl."articuloId"
  JOIN entidades    prod ON prod."empresaId" = p."empresaId" AND prod.id = p."productorId"
  JOIN entidades    pla  ON pla."empresaId"  = rec."empresaId" AND pla.id = rec."plantaId"
  LEFT JOIN predios pre ON pre.id = pl."predioId"
  LEFT JOIN csg ON csg."empresaId" = p."empresaId" AND csg."entidadId" = p."productorId"
  LEFT JOIN entidades pack ON pack.id = pl."packingId"
  LEFT JOIN etiquetas etq  ON etq.id = pl."etiquetaId"
  LEFT JOIN notas_calidad   nc  ON nc."empresaId"  = p."empresaId" AND nc.id  = p."notaCalidadId"
  LEFT JOIN notas_condicion nco ON nco."empresaId" = p."empresaId" AND nco.id = p."notaCondicionId"
 WHERE p."embarqueId" IS NULL AND p."eliminadoEn" IS NULL
 ORDER BY p."empresaId", esp.descripcion, var.descripcion, cal.descripcion, p."numeroPallet";

ALTER TABLE public.th_stock_fruta
    OWNER TO fas_user;

GRANT SELECT ON TABLE public.th_stock_fruta TO fas_data;
GRANT ALL ON TABLE public.th_stock_fruta TO fas_user;

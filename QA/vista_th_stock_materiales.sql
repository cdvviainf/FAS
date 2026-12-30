-- ============================================================================
-- VISTA th_stock_materiales — mismo detalle que el reporte "Stock de Materiales"
-- (Materiales → Saldos). 2026-12-01.
--
-- Grano: UNA FILA POR SALDO (artículo × bodega, tabla saldos_articulo), que es
-- el stock vigente que mantiene la confirmación de Movimientos. Solo existen
-- saldos de artículos con controlaStock = true (R8). El saldo no es por
-- temporada: es el stock actual, sin columna de temporada.
--
-- Valorización: cantidad × costo unitario. Costo unitario = PMP del saldo
-- (saldos_articulo.costoPromedio); si el artículo es de costeo ESTANDAR se usa
-- articulos.valorEstandar (mismo criterio del Kardex).
-- bajo_critico = 'S' cuando cantidad < stockCritico (misma regla del filtro
-- "Bajo crítico" del reporte).
--
-- Se excluyen bodegas eliminadas. Se incluyen saldos en cero y negativos
-- (filtrar por cantidad <> 0 si se quiere solo stock con existencia).
-- Solo descripciones + medidas; siempre con empresa_id para filtrar por empresa.
-- DROP + CREATE: se repone OWNER y GRANT al final.
-- ============================================================================
DROP VIEW IF EXISTS public.th_stock_materiales;

CREATE VIEW public.th_stock_materiales AS
SELECT
    s."empresaId"                 AS empresa_id,
    emp."razonSocial"             AS empresa,
    bod.codigo                    AS bodega_codigo,
    bod.descripcion               AS bodega,
    art.codigo                    AS articulo_codigo,
    art.descripcion               AS articulo,
    COALESCE(NULLIF(btrim(art."descripcionComercial"), ''), art.descripcion) AS articulo_venta,
    CASE art.tipo::text
        WHEN 'EMBALAJE'          THEN 'Embalaje'
        WHEN 'ENVASE'            THEN 'Envase'
        WHEN 'MATERIAL_EMBALAJE' THEN 'Material de Embalaje'
        WHEN 'SERVICIO'          THEN 'Servicio'
        ELSE art.tipo::text
    END                           AS tipo_articulo,
    esp.descripcion               AS especie,
    etq.descripcion               AS etiqueta,
    um.codigo                     AS unidad,
    CASE art."tipoCosteo"::text
        WHEN 'PROMEDIO_PONDERADO' THEN 'Promedio Ponderado'
        WHEN 'ESTANDAR'           THEN 'Estándar'
    END                           AS tipo_costeo,
    s.cantidad                    AS cantidad,
    CASE WHEN art."tipoCosteo"::text = 'ESTANDAR'
         THEN COALESCE(art."valorEstandar", 0)
         ELSE s."costoPromedio"
    END                           AS costo_unitario,
    round(s.cantidad * CASE WHEN art."tipoCosteo"::text = 'ESTANDAR'
                            THEN COALESCE(art."valorEstandar", 0)
                            ELSE s."costoPromedio" END, 2) AS valor_total,
    art."stockCritico"            AS stock_critico,
    CASE WHEN art."stockCritico" IS NOT NULL AND s.cantidad < art."stockCritico"
         THEN 'S' ELSE 'N' END    AS bajo_critico,
    CASE WHEN art.activo THEN 'S' ELSE 'N' END AS articulo_activo,
    s."actualizadoEn"             AS fecha_ultimo_movimiento
  FROM saldos_articulo s
  JOIN empresas  emp ON emp.id = s."empresaId"
  JOIN articulos art ON art."empresaId" = s."empresaId" AND art.id = s."articuloId"
  JOIN bodegas   bod ON bod."empresaId" = s."empresaId" AND bod.id = s."bodegaId"
  LEFT JOIN unidades_medida um ON um."empresaId" = art."empresaId" AND um.id = art."unidadId"
  LEFT JOIN especies  esp ON esp.id = art."especieId"
  LEFT JOIN etiquetas etq ON etq.id = art."etiquetaId"
 WHERE bod."eliminadoEn" IS NULL
 ORDER BY s."empresaId", bod.descripcion, art.codigo;

ALTER TABLE public.th_stock_materiales
    OWNER TO fas_user;

GRANT SELECT ON TABLE public.th_stock_materiales TO fas_data;
GRANT ALL ON TABLE public.th_stock_materiales TO fas_user;

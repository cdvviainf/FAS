-- View: public.th_gc
-- 2026-12-03: vista de Gestión Comercial para reportería.
--
-- Granularidad: UNA FILA POR LÍNEA DE PALLET reservada a un Embarque (pallet +
-- especie/variedad/categoría/calibre/artículo/etiqueta + cajas). Incluye
-- embarques despachados y sin despachar (ver fecha_despacho); excluye
-- embarques y pallets eliminados y Cierres eliminados.
--
-- Precios por caja y totales (cajas × precio) de cada documento, calzando la
-- línea del pallet con la línea del documento con el MISMO criterio que usa
-- el sistema:
--   OC       (USD/caja) — solicitudes-pago.calculo.ts precioParaLinea: OC de la
--            Recepción del pallet; especie+variedad+artículo iguales; categoría
--            y etiqueta iguales si la línea de OC las define; calibre en la
--            lista de la línea (sin lista = cualquiera). Se prefieren las
--            líneas con etiqueta; si calzan líneas con precios distintos → NULL.
--            Recepción de PROCESO (sin OC) → NULL.
--   Cierre   (moneda del Cierre) — embarques.comparacion.ts
--            precioNVParaLineaPallet: especie+variedad+artículo iguales,
--            categoría igual o sin exigencia, calibre en la lista; se prefiere
--            la línea cuya Calidad/Condición "hasta" admite las notas del pallet.
--   Proforma (moneda de la Proforma) — Proforma EMITIDA del Embarque; la línea
--            cuyas dimensiones agrupadas (las no nulas) coinciden con la del
--            pallet. Precio de la fruta (sin la "separación de cantidades").
--   Factura SII — solo facturas timbradas (ENVIADA_SII / APROBADA):
--            Exportación (DTE 110): mismo calce por dimensiones que la Proforma.
--            Nacional (DTE 33/34, venta NACIONAL): sus líneas no guardan
--            dimensiones; se calza por la descripción que arma el sistema al
--            crearla (Especie - Variedad - Artículo - Calibre - Categoría). Si la
--            descripción se editó a mano no calza → NULL. precio_factura está en
--            la moneda de la factura (CLP en la nacional);
--            precio_factura_moneda_origen es el precio en la moneda del Cierre
--            (en la de exportación es el mismo).

DROP VIEW IF EXISTS public.th_gc;

CREATE VIEW public.th_gc
 AS
 SELECT
    emp."razonSocial" AS desc_empresa,
    temp.descripcion AS desc_temporada,
    -- Embarque / Cierre
    e."numeroInstructivo" AS numero_embarque,
    e."despachadoEn" AS fecha_despacho,
    nv.folio AS folio_cierre,
    COALESCE(cli."razonSocial", cli.descripcion) AS cliente,
    mer.descripcion AS mercado,
    CASE nv."tipoVenta" WHEN 'EXPORTACION' THEN 'Exportación' WHEN 'NACIONAL' THEN 'Nacional' END AS tipo_venta,
    tem.descripcion AS tipo_embarque,
    CASE nv."contratoNaviero" WHEN 'AGROSAN_AGL' THEN 'Agrosan-AGL' WHEN 'CLIENTE' THEN 'Cliente' END AS contrato_naviero,
    pdes.descripcion AS pais_destino,
    -- Pallet / línea
    p."numeroPallet" AS numero_pallet,
    prod.codigo AS productor_codigo,
    COALESCE(prod."razonSocial", prod.descripcion) AS productor,
    esp.descripcion AS especie,
    var.descripcion AS variedad,
    cat.descripcion AS categoria,
    cal.descripcion AS calibre,
    art.codigo AS articulo_codigo,
    COALESCE(NULLIF(btrim(art."descripcionComercial"), ''), art.descripcion) AS articulo,
    eti.descripcion AS etiqueta,
    pl."fechaEmbalaje"::date AS fecha_embalaje,
    pl.cajas,
    -- OC (USD por caja)
    oc.numero AS numero_oc,
    ocp.precio AS precio_oc,
    round(pl.cajas * ocp.precio, 2) AS total_oc,
    -- Cierre Comercial
    mon_nv.codigo AS moneda_cierre,
    nvp.precio AS precio_cierre,
    round(pl.cajas * nvp.precio, 2) AS total_cierre,
    -- Proforma
    prf.codigo AS codigo_proforma,
    mon_prf.codigo AS moneda_proforma,
    prfp.precio AS precio_proforma,
    round(pl.cajas * prfp.precio, 2) AS total_proforma,
    -- Factura SII
    fac.tipo_dte AS factura_tipo_dte,
    fac.folio AS factura_folio,
    fac.moneda AS moneda_factura,
    facp.precio AS precio_factura,
    round(pl.cajas * facp.precio, 2) AS total_factura,
    facp.precio_origen AS precio_factura_moneda_origen,
    round(pl.cajas * facp.precio_origen, 2) AS total_factura_moneda_origen
   FROM pallets p
     JOIN pallet_lineas pl ON pl."palletId" = p.id AND pl."eliminadoEn" IS NULL
     JOIN embarques e ON e."empresaId" = p."empresaId" AND e.id = p."embarqueId" AND e."eliminadoEn" IS NULL
     JOIN notas_venta nv ON nv."empresaId" = e."empresaId" AND nv.id = e."notaVentaId" AND nv."eliminadoEn" IS NULL
     JOIN empresas emp ON emp.id = e."empresaId"
     JOIN temporadas temp ON temp."empresaId" = e."empresaId" AND temp.id = e."temporadaId"
     JOIN especies esp ON esp.id = pl."especieId"
     JOIN variedades var ON var.id = pl."variedadId"
     JOIN categorias cat ON cat.id = pl."categoriaId"
     JOIN calibres cal ON cal.id = pl."calibreId"
     JOIN articulos art ON art.id = pl."articuloId"
     LEFT JOIN etiquetas eti ON eti.id = pl."etiquetaId"
     LEFT JOIN entidades prod ON prod."empresaId" = p."empresaId" AND prod.id = p."productorId"
     LEFT JOIN entidades cli ON cli."empresaId" = nv."empresaId" AND cli.id = nv."clienteId"
     LEFT JOIN mercados mer ON mer."empresaId" = nv."empresaId" AND mer.id = nv."mercadoId"
     LEFT JOIN tipos_embarque tem ON tem.id = nv."tipoEmbarqueId"
     LEFT JOIN paises pdes ON pdes.id = nv."paisDestinoId"
     LEFT JOIN monedas mon_nv ON mon_nv.id = nv."monedaId"
     LEFT JOIN notas_calidad nca ON nca."empresaId" = p."empresaId" AND nca.id = p."notaCalidadId"
     LEFT JOIN notas_condicion nco ON nco."empresaId" = p."empresaId" AND nco.id = p."notaCondicionId"
     LEFT JOIN recepciones rec ON rec."empresaId" = p."empresaId" AND rec.id = p."recepcionId"
     LEFT JOIN ordenes_compra oc ON oc."empresaId" = rec."empresaId" AND oc.id = rec."ordenCompraId"
     -- Precio OC
     LEFT JOIN LATERAL (
         SELECT CASE WHEN count(DISTINCT c.precio) = 1 THEN min(c.precio) END AS precio
           FROM (
             SELECT ocl."precioUsdCaja" AS precio,
                    (ocl."etiquetaId" IS NOT NULL)::int AS especifica,
                    max((ocl."etiquetaId" IS NOT NULL)::int) OVER () AS max_especifica
               FROM orden_compra_linea ocl
              WHERE ocl."ordenCompraId" = oc.id
                AND ocl."eliminadoEn" IS NULL
                AND ocl."especieId" = pl."especieId"
                AND ocl."variedadId" = pl."variedadId"
                AND ocl."articuloId" = pl."articuloId"
                AND (ocl."categoriaId" IS NULL OR ocl."categoriaId" = pl."categoriaId")
                AND (ocl."etiquetaId" IS NULL OR ocl."etiquetaId" = pl."etiquetaId")
                AND (NOT EXISTS (SELECT 1 FROM orden_compra_linea_calibre x WHERE x."ordenCompraLineaId" = ocl.id)
                     OR EXISTS (SELECT 1 FROM orden_compra_linea_calibre x
                                 WHERE x."ordenCompraLineaId" = ocl.id AND x."calibreId" = pl."calibreId"))
           ) c
          WHERE c.especifica = c.max_especifica
     ) ocp ON true
     -- Precio Cierre Comercial
     LEFT JOIN LATERAL (
         SELECT nvd.precio
           FROM notas_venta_detalle nvd
           LEFT JOIN notas_calidad nch ON nch.id = nvd."notaCalidadHastaId"
           LEFT JOIN notas_condicion ncoh ON ncoh.id = nvd."notaCondicionHastaId"
          WHERE nvd."notaVentaId" = nv.id
            AND nvd."eliminadoEn" IS NULL
            AND nvd."especieId" = pl."especieId"
            AND nvd."variedadId" = pl."variedadId"
            AND nvd."articuloId" = pl."articuloId"
            AND (nvd."categoriaId" IS NULL OR nvd."categoriaId" = pl."categoriaId")
            AND EXISTS (SELECT 1 FROM notas_venta_detalle_calibre x
                         WHERE x."notaVentaDetalleId" = nvd.id AND x."calibreId" = pl."calibreId")
          ORDER BY ((nvd."notaCalidadHastaId" IS NULL OR (nca.orden IS NOT NULL AND nca.orden <= nch.orden))
                AND (nvd."notaCondicionHastaId" IS NULL OR (nco.orden IS NOT NULL AND nco.orden <= ncoh.orden))) DESC,
                   nvd.id
          LIMIT 1
     ) nvp ON true
     -- Proforma emitida del Embarque
     LEFT JOIN proformas prf ON prf."empresaId" = e."empresaId" AND prf."embarqueId" = e.id
                            AND prf."eliminadoEn" IS NULL AND prf.estado = 'EMITIDA'
     LEFT JOIN monedas mon_prf ON mon_prf.id = prf."monedaId"
     LEFT JOIN LATERAL (
         SELECT prl."precioUnitario" AS precio
           FROM proforma_lineas prl
          WHERE prl."proformaId" = prf.id
            AND prl."especieId" = pl."especieId"
            AND (prl."variedadId" IS NULL OR prl."variedadId" = pl."variedadId")
            AND (prl."articuloId" IS NULL OR prl."articuloId" = pl."articuloId")
            AND (prl."calibreId" IS NULL OR prl."calibreId" = pl."calibreId")
            AND (prl."categoriaId" IS NULL OR prl."categoriaId" = pl."categoriaId")
            AND (prl."etiquetaId" IS NULL OR prl."etiquetaId" = pl."etiquetaId")
          ORDER BY prl.id
          LIMIT 1
     ) prfp ON true
     -- Factura SII timbrada del Embarque (exportación o nacional)
     LEFT JOIN LATERAL (
         SELECT 'EXP'::text AS clase, fe.id, fe."tipoDte" AS tipo_dte, fe.folio, m.codigo AS moneda
           FROM facturas_exportacion fe
           JOIN monedas m ON m.id = fe."monedaId"
          WHERE fe."empresaId" = e."empresaId" AND fe."embarqueId" = e.id
            AND fe."eliminadoEn" IS NULL AND fe.estado IN ('ENVIADA_SII', 'APROBADA')
         UNION ALL
         SELECT 'NAC'::text, fn.id, fn."tipoDte", fn.folio, m.codigo
           FROM facturas_nacional fn
           JOIN monedas m ON m.id = fn."monedaId"
          WHERE fn."empresaId" = e."empresaId" AND fn."embarqueId" = e.id
            AND fn."eliminadoEn" IS NULL AND fn.estado IN ('ENVIADA_SII', 'APROBADA')
          LIMIT 1
     ) fac ON true
     LEFT JOIN LATERAL (
         SELECT fel."precioUnitario" AS precio, fel."precioUnitario" AS precio_origen
           FROM factura_exportacion_lineas fel
          WHERE fac.clase = 'EXP'
            AND fel."facturaExportacionId" = fac.id
            AND fel."especieId" = pl."especieId"
            AND (fel."variedadId" IS NULL OR fel."variedadId" = pl."variedadId")
            AND (fel."articuloId" IS NULL OR fel."articuloId" = pl."articuloId")
            AND (fel."calibreId" IS NULL OR fel."calibreId" = pl."calibreId")
            AND (fel."categoriaId" IS NULL OR fel."categoriaId" = pl."categoriaId")
            AND (fel."etiquetaId" IS NULL OR fel."etiquetaId" = pl."etiquetaId")
         UNION ALL
         SELECT fnl."precioUnitario", fnl."precioUnitarioOrigen"
           FROM factura_nacional_lineas fnl
          WHERE fac.clase = 'NAC'
            AND fnl."facturaNacionalId" = fac.id
            AND upper(btrim(fnl.descripcion)) = upper(concat_ws(' - ',
                  esp.descripcion, var.descripcion,
                  COALESCE(NULLIF(btrim(art."descripcionComercial"), ''), art.descripcion),
                  cal.descripcion, cat.descripcion))
          LIMIT 1
     ) facp ON true
  WHERE p."eliminadoEn" IS NULL
  ORDER BY e."numeroInstructivo", p."numeroPallet", pl.id;

ALTER TABLE public.th_gc
    OWNER TO fas_user;

GRANT SELECT ON TABLE public.th_gc TO fas_data;
GRANT ALL ON TABLE public.th_gc TO fas_user;

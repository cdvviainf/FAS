-- View: public.th_embarques
-- 2026-12-07: desc_puerto_destino sale del Puerto de Destino OFICIAL del
--   Embarque (embarques.puertoDestinoId, migración 20261207120000 — copiado del
--   Cierre al generar el Embarque y editable en la reserva), ya no del Cierre.
--   Misma columna/tipo/posición: basta CREATE OR REPLACE tras la migración.
-- 2026-12-07: nv_pais_destino sale también del País de Destino OFICIAL del
--   Embarque (embarques.paisDestinoId, migración 20261207130000). Se conserva el
--   nombre de la columna para no romper CREATE OR REPLACE ni los consumidores.
-- 2026-12-07: exportador, notify, consignatario, modalidad de venta, cláusula de
--   venta y tipo de flete salen de los campos OFICIALES del Embarque (migración
--   20261207140000_embarque_partes_comerciales), ya no del Cierre. Mismas
--   columnas: basta CREATE OR REPLACE tras la migración.
-- 2026-11-17: columnas nuevas AL FINAL (CREATE OR REPLACE exige conservar el
-- orden/tipo de las existentes; así no hace falta DROP y se mantienen los GRANT):
--   desc_temporada  temporadas.descripcion — temporada propia del Embarque
--                   (embarques.temporadaId, migración 20261116150000)
--   desc_empresa    empresas.razonSocial
--   desc_predio     predios.descripcion        (por línea de pallet)
--   csg             predios.codigoCsg          (por línea de pallet)
--   desc_planta     planta de la Recepción del pallet (Entidad tipo PLANTA)
--   desc_packing    packing de la línea de pallet (Entidad tipo PACKING)
-- Predio/CSG/planta/packing se agregan a la agrupación de `lineas`: una misma
-- especie/variedad/categoría/calibre se abre en una fila por cada combinación
-- distinta. Las líneas antiguas sin predio/packing quedan con esas columnas en NULL.
-- Requiere aplicada la migración 20261116150000_temporada_cabeceras.
--
-- 2026-11-18: productor del pallet (pallets.productorId → entidades), AL FINAL:
--   productor_codigo        entidades.codigo
--   productor_rut           entidades.identificador (RUT)
--   productor_razon_social  entidades.razonSocial (cae a descripcion)
-- Se agrega a la agrupación de `lineas` (un embarque con fruta de varios
-- productores se abre en una fila por productor).

-- 2026-11-26: Embarque.tipoBlId → tipoContenedorId (migración
-- 20261126120000_tipo_contenedor_embarque, que ELIMINA esta vista porque
-- depende de la columna quitada). Recrear con este script DESPUÉS del deploy:
--   reserva_tipo_bl → reserva_tipo_contenedor (misma posición; join a
--   tipos_contenedor, catálogo global). El Tipo de BL del Cierre sigue en nv_tipo_bl.

-- 2026-11-29: total_pallets FRACCIONAL. Antes era count(DISTINCT p.id) por fila:
-- un pallet mixto (varias variedades/calibres/productores) contaba 1 en CADA
-- fila donde aparecía, inflando la suma. Ahora cada línea aporta
-- cajas_línea / cajas_totales_del_pallet (pallet sin cajas: 1 / N° líneas), así
-- la suma de total_pallets por embarque = N° real de pallets.
-- El tipo cambia bigint → numeric, por eso DROP + CREATE (no OR REPLACE); los
-- GRANT se reaplican al final.

-- 2026-11-30: fecha_embalaje (pallet_lineas.fechaEmbalaje, como date), AL FINAL.
-- Se agrega a la agrupación de `lineas`: una misma especie/variedad/calibre/
-- productor se abre en una fila por cada fecha de embalaje distinta (total_cajas
-- y total_pallets siguen sumando bien). Líneas antiguas sin fecha → NULL.

-- 2026-12-03: csg con el MISMO criterio que el Packing List
-- (embarques.packing-list-emision.ts): las líneas de pallet SIN predio (cargas
-- previas al 2026-11-13 o creadas a mano) caen a los CSG de los predios vigentes
-- del productor del pallet (si tiene varios, distintos unidos por " / "). Antes
-- quedaban en NULL y el Packing List sí mostraba el CSG (Embarque 21, productor 602).
-- Igual para desc_predio: sin predio en la línea, las descripciones de los
-- predios vigentes del productor (distintas, unidas por " / ").
-- Las columnas no cambian de posición ni de tipo.

-- 2026-12-23: pesos de la fruta, AL FINAL (mismo criterio que la Guía de
-- Despacho y el bloque Aduana: cajas × kgNetoEnvase / kgBrutoEnvase del artículo
-- de embalaje de la línea de pallet):
--   peso_neto_unitario / peso_bruto_unitario  kg por caja (promedio ponderado por
--                       cajas: si la fila junta embalajes distintos, total / cajas)
--   peso_neto_total    / peso_bruto_total     kg de la fila
-- Artículos sin peso cargado no suman (fila con todos sin peso → NULL).
-- La agrupación de `lineas` no cambia (no se abre por embalaje).

DROP VIEW IF EXISTS public.th_embarques;

CREATE VIEW public.th_embarques
 AS
 WITH pallet_tot AS (
         SELECT pl0."palletId",
            sum(pl0.cajas)::numeric AS cajas_pallet,
            count(*)::numeric AS lineas_pallet
           FROM pallet_lineas pl0
          WHERE pl0."eliminadoEn" IS NULL
          GROUP BY pl0."palletId"
        ), csg_productor AS (
         SELECT pr0."empresaId",
            pr0."entidadId",
            string_agg(DISTINCT btrim(pr0."codigoCsg"), ' / '::text)
              FILTER (WHERE NULLIF(btrim(pr0."codigoCsg"), ''::text) IS NOT NULL) AS csg,
            string_agg(DISTINCT btrim(pr0.descripcion), ' / '::text)
              FILTER (WHERE NULLIF(btrim(pr0.descripcion), ''::text) IS NOT NULL) AS desc_predio
           FROM predios pr0
          WHERE pr0."eliminadoEn" IS NULL
          GROUP BY pr0."empresaId", pr0."entidadId"
        ), lineas AS (
         SELECT p."empresaId",
            p."embarqueId",
            esp.descripcion AS desc_especie,
            var.descripcion AS desc_variedad,
            cat.descripcion AS desc_categoria,
            cal.descripcion AS desc_calibre,
            sum(pl.cajas) AS total_cajas,
            round(sum(
                CASE
                    WHEN pt.cajas_pallet > 0 THEN pl.cajas::numeric / pt.cajas_pallet
                    ELSE 1::numeric / pt.lineas_pallet
                END), 4) AS total_pallets,
            CASE WHEN pre.id IS NOT NULL THEN pre.descripcion ELSE cpr.desc_predio END AS desc_predio,
            CASE WHEN pre.id IS NOT NULL THEN pre."codigoCsg" ELSE cpr.csg END AS csg,
            COALESCE(plt."razonSocial", plt.descripcion) AS desc_planta,
            COALESCE(pck."razonSocial", pck.descripcion) AS desc_packing,
            prod.codigo AS productor_codigo,
            prod.identificador AS productor_rut,
            COALESCE(prod."razonSocial", prod.descripcion) AS productor_razon_social,
            pl."fechaEmbalaje"::date AS fecha_embalaje,
            round(sum(pl.cajas::numeric * art."kgNetoEnvase"), 2) AS peso_neto_total,
            round(sum(pl.cajas::numeric * art."kgBrutoEnvase"), 2) AS peso_bruto_total,
            round(sum(pl.cajas::numeric * art."kgNetoEnvase")
                  / NULLIF(sum(pl.cajas) FILTER (WHERE art."kgNetoEnvase" IS NOT NULL), 0), 3) AS peso_neto_unitario,
            round(sum(pl.cajas::numeric * art."kgBrutoEnvase")
                  / NULLIF(sum(pl.cajas) FILTER (WHERE art."kgBrutoEnvase" IS NOT NULL), 0), 3) AS peso_bruto_unitario
           FROM pallets p
             JOIN pallet_lineas pl ON pl."palletId" = p.id AND pl."eliminadoEn" IS NULL
             JOIN pallet_tot pt ON pt."palletId" = p.id
             JOIN especies esp ON esp.id = pl."especieId"
             JOIN variedades var ON var.id = pl."variedadId"
             JOIN categorias cat ON cat.id = pl."categoriaId"
             JOIN calibres cal ON cal.id = pl."calibreId"
             LEFT JOIN articulos art ON art.id = pl."articuloId"
             LEFT JOIN predios pre ON pre.id = pl."predioId"
             LEFT JOIN entidades pck ON pck.id = pl."packingId"
             LEFT JOIN recepciones rec ON rec."empresaId" = p."empresaId" AND rec.id = p."recepcionId"
             LEFT JOIN entidades plt ON plt."empresaId" = rec."empresaId" AND plt.id = rec."plantaId"
             LEFT JOIN entidades prod ON prod."empresaId" = p."empresaId" AND prod.id = p."productorId"
             LEFT JOIN csg_productor cpr ON cpr."empresaId" = p."empresaId" AND cpr."entidadId" = p."productorId"
          WHERE p."eliminadoEn" IS NULL
          GROUP BY p."empresaId", p."embarqueId", esp.descripcion, var.descripcion, cat.descripcion, cal.descripcion,
                   pre.id, pre.descripcion, pre."codigoCsg", cpr.csg, cpr.desc_predio, plt.id, plt."razonSocial", plt.descripcion,
                   pck.id, pck."razonSocial", pck.descripcion,
                   prod.id, prod.codigo, prod.identificador, prod."razonSocial", prod.descripcion,
                   pl."fechaEmbalaje"::date
        ), guias_pallet AS (
         SELECT p."empresaId",
            p."embarqueId",
            string_agg(DISTINCT p."numeroGuiaDespacho", ', '::text) FILTER (WHERE p."numeroGuiaDespacho" IS NOT NULL) AS guias_pallet,
            string_agg(DISTINCT
                CASE
                    WHEN p."guiaEmitidaPorAgrosan" THEN 'Agrosan'::text
                    ELSE em."razonSocial"
                END, ', '::text) FILTER (WHERE p."guiaEmitidaPorAgrosan" OR em.id IS NOT NULL) AS emisores_guia
           FROM pallets p
             LEFT JOIN entidades em ON em."empresaId" = p."empresaId" AND em.id = p."emisorGuiaId"
          WHERE p."eliminadoEn" IS NULL
          GROUP BY p."empresaId", p."embarqueId"
        ), pl_activo AS (
         SELECT DISTINCT ON (embarque_packing_lists."empresaId", embarque_packing_lists."embarqueId") embarque_packing_lists."empresaId",
            embarque_packing_lists."embarqueId",
            embarque_packing_lists.estado,
            embarque_packing_lists."nombreArchivo",
            embarque_packing_lists."cargadoEn",
            ( SELECT string_agg(t.value, ', '::text) AS string_agg
                   FROM jsonb_array_elements_text(embarque_packing_lists.termografos) t(value)) AS termografos
           FROM embarque_packing_lists
          WHERE embarque_packing_lists."eliminadoEn" IS NULL
          ORDER BY embarque_packing_lists."empresaId", embarque_packing_lists."embarqueId", embarque_packing_lists."cargadoEn" DESC
        ), guia_dte AS (
         SELECT documentos_dte."empresaId",
            documentos_dte."origenId" AS embarque_id,
            documentos_dte.folio,
            documentos_dte.estado
           FROM documentos_dte
          WHERE documentos_dte."origenTipo" = 'embarque'::text AND documentos_dte."tipoDte" = 52 AND documentos_dte."eliminadoEn" IS NULL
        ), factura AS (
         SELECT DISTINCT ON (f."empresaId", f."embarqueId") f."empresaId",
            f."embarqueId",
            f.folio,
            f.tipo,
            f.estado,
            f."fechaDocumento"
           FROM ( SELECT facturas_exportacion."empresaId",
                    facturas_exportacion."embarqueId",
                    facturas_exportacion.folio,
                    'EXPORTACION'::text AS tipo,
                    facturas_exportacion.estado::text AS estado,
                    facturas_exportacion."fechaDocumento"
                   FROM facturas_exportacion
                  WHERE facturas_exportacion."eliminadoEn" IS NULL AND facturas_exportacion.estado::text <> 'ANULADA'::text
                UNION ALL
                 SELECT facturas_nacional."empresaId",
                    facturas_nacional."embarqueId",
                    facturas_nacional.folio,
                    'NACIONAL'::text AS text,
                    facturas_nacional.estado::text AS estado,
                    facturas_nacional."fechaDocumento"
                   FROM facturas_nacional
                  WHERE facturas_nacional."eliminadoEn" IS NULL AND facturas_nacional."embarqueId" IS NOT NULL AND facturas_nacional.estado::text <> 'ANULADA'::text) f
          ORDER BY f."empresaId", f."embarqueId", f.tipo
        )
 SELECT e."empresaId" AS empresa_id,
    e."numeroInstructivo" AS folio_embarque,
    nv.folio AS cod_cierre,
    COALESCE(cli."razonSocial", cli.descripcion) AS desc_cliente,
    pz.descripcion AS desc_puerto_embarque,
    pd.descripcion AS desc_puerto_destino,
    COALESCE(nav.descripcion, sr.naviera) AS desc_naviera,
    COALESCE(aga."razonSocial", aga.descripcion) AS desc_agente_aduana,
    COALESCE(emb."razonSocial", emb.descripcion) AS desc_embarcador,
    lin.desc_especie,
    lin.desc_variedad,
    lin.desc_categoria,
    lin.desc_calibre,
    COALESCE(e."numeroContenedorManual", sr."numeroContenedor") AS contenedor,
    COALESCE(e."numeroBookingManual", sr."numeroBooking") AS booking,
    COALESCE(e."naveManual", sr.nave) AS nave,
    COALESCE(e."numeroSelloManual", sr."numeroSello") AS sello,
    COALESCE(e."fechaZarpeManual", sr."fechaZarpe") AS fecha_embarque,
    e."estadoReserva" AS reserva_estado,
    e."reservaManual" AS reserva_es_manual,
    sr."referenciaFas" AS reserva_referencia,
    sr."estadoOrdenAgl" AS reserva_estado_orden_agl,
    sr."numeroBooking" AS reserva_numero_booking,
    sr.naviera AS reserva_naviera,
    sr.nave AS reserva_nave,
    sr."numeroContenedor" AS reserva_numero_contenedor,
    sr."numeroSello" AS reserva_numero_sello,
    sr."fechaZarpe" AS reserva_fecha_zarpe,
    sr."fechaRetiroPlanta" AS reserva_fecha_retiro_planta,
    sr."enviadoEn" AS reserva_enviada_en,
    sr."confirmadoEn" AS reserva_confirmada_en,
    e."fechaCompromiso" AS reserva_fecha_compromiso,
    e.temperatura AS reserva_temperatura,
    e.cbm AS reserva_cbm,
    tco.descripcion AS reserva_tipo_contenedor,
    e."voyageNumber" AS numero_viaje,
    e.deposito,
    e."awbBl" AS guia_despacho_awb_bl,
    e."cutoffDate" AS cutoff_date,
    e."tipoBultos" AS tipo_bultos,
    e."fechaArribo" AS fecha_arribo_embarcador,
    e."observacionesInstructivo" AS observaciones_instructivo,
    e."despachadoEn" AS fecha_despacho,
    pla.estado::text AS packing_list_estado,
    pla."nombreArchivo" AS packing_list_archivo,
    pla."cargadoEn" AS packing_list_fecha,
    gd.folio AS guia_despacho_folio,
    gd.estado::text AS guia_despacho_estado,
    gp.guias_pallet AS guias_por_pallet,
    gp.emisores_guia,
    COALESCE(tr."razonSocial", tr.descripcion) AS transportista,
    e."guiaChoferNombre" AS chofer_nombre,
    e."guiaChoferRut" AS chofer_rut,
    e."guiaPatenteCamion" AS patente_camion,
    e."guiaPatenteRemolque" AS patente_remolque,
    e."guiaDirOrigen" AS guia_dir_origen,
    e."guiaComunaOrigen" AS guia_comuna_origen,
    e."guiaDirDestino" AS guia_dir_destino,
    e."guiaComunaDestino" AS guia_comuna_destino,
    fa.folio AS factura_folio,
    fa.tipo AS factura_tipo,
    fa.estado AS factura_estado,
    fa."fechaDocumento" AS factura_fecha,
    lin.total_cajas,
    lin.total_pallets,
    nv."contratoNaviero",
    nv."tipoVenta",
    nv.fecha AS nv_fecha,
    COALESCE(expo."razonSocial", expo.descripcion) AS nv_exportador,
    ccon.nombre AS nv_comprador_contacto,
    COALESCE(noti."razonSocial", noti.descripcion) AS nv_notify,
    COALESCE(cons."razonSocial", cons.descripcion) AS nv_consignatario,
    tem.descripcion AS nv_tipo_embarque,
    mer.descripcion AS nv_mercado,
    pdes.descripcion AS nv_pais_destino,
    ndir.direccion AS nv_direccion,
    nv."direccionDetalle" AS nv_direccion_detalle,
    modv.descripcion AS nv_modalidad_venta,
    clv.descripcion AS nv_clausula_venta,
    tfle.descripcion AS nv_tipo_flete,
    tblnv.descripcion AS nv_tipo_bl,
    cpag.descripcion AS nv_condicion_pago,
    mon.descripcion AS nv_moneda,
    nv."cerradoEn" AS nv_cerrado_en,
    pla.termografos,
    -- 2026-11-17: columnas nuevas (al final, ver cabecera).
    temp.descripcion AS desc_temporada,
    emp."razonSocial" AS desc_empresa,
    lin.desc_predio,
    lin.csg,
    lin.desc_planta,
    lin.desc_packing,
    lin.productor_codigo,
    lin.productor_rut,
    lin.productor_razon_social,
    -- 2026-11-30
    lin.fecha_embalaje,
    -- 2026-12-23
    lin.peso_neto_unitario,
    lin.peso_bruto_unitario,
    lin.peso_neto_total,
    lin.peso_bruto_total
   FROM lineas lin
     JOIN embarques e ON e.id = lin."embarqueId" AND e."empresaId" = lin."empresaId"
     JOIN notas_venta nv ON nv."empresaId" = e."empresaId" AND nv.id = e."notaVentaId"
     JOIN empresas emp ON emp.id = e."empresaId"
     JOIN temporadas temp ON temp."empresaId" = e."empresaId" AND temp.id = e."temporadaId"
     LEFT JOIN solicitudes_reserva sr ON sr."empresaId" = e."empresaId" AND sr."embarqueId" = e.id
     LEFT JOIN puertos pz ON pz.id = e."puertoZarpeId"
     LEFT JOIN puertos pd ON pd.id = e."puertoDestinoId"
     LEFT JOIN entidades cli ON cli."empresaId" = nv."empresaId" AND cli.id = nv."clienteId"
     LEFT JOIN entidades nav ON nav."empresaId" = e."empresaId" AND nav.id = e."navieraId"
     LEFT JOIN entidades aga ON aga."empresaId" = e."empresaId" AND aga.id = e."agenteAduanaId"
     LEFT JOIN entidades emb ON emb."empresaId" = e."empresaId" AND emb.id = e."embarcadorId"
     LEFT JOIN entidades tr ON tr."empresaId" = e."empresaId" AND tr.id = e."guiaTransporteId"
     LEFT JOIN tipos_contenedor tco ON tco.id = e."tipoContenedorId"
     LEFT JOIN pl_activo pla ON pla."empresaId" = e."empresaId" AND pla."embarqueId" = e.id
     LEFT JOIN guia_dte gd ON gd."empresaId" = e."empresaId" AND gd.embarque_id = e.id
     LEFT JOIN guias_pallet gp ON gp."empresaId" = e."empresaId" AND gp."embarqueId" = e.id
     LEFT JOIN factura fa ON fa."empresaId" = e."empresaId" AND fa."embarqueId" = e.id
     LEFT JOIN entidades expo ON expo."empresaId" = e."empresaId" AND expo.id = e."exportadorId"
     LEFT JOIN entidad_contactos ccon ON ccon.id = nv."compradorContactoId"
     LEFT JOIN entidades noti ON noti."empresaId" = e."empresaId" AND noti.id = e."notifyId"
     LEFT JOIN entidades cons ON cons."empresaId" = e."empresaId" AND cons.id = e."consignatarioId"
     LEFT JOIN tipos_embarque tem ON tem.id = nv."tipoEmbarqueId"
     LEFT JOIN mercados mer ON mer."empresaId" = nv."empresaId" AND mer.id = nv."mercadoId"
     LEFT JOIN paises pdes ON pdes.id = e."paisDestinoId"
     LEFT JOIN entidad_direcciones ndir ON ndir.id = nv."direccionId"
     LEFT JOIN parametros modv ON modv."empresaId" = e."empresaId" AND modv.id = e."modalidadVentaId"
     LEFT JOIN clausulas_venta clv ON clv."empresaId" = e."empresaId" AND clv.id = e."clausulaVentaId"
     LEFT JOIN parametros tfle ON tfle."empresaId" = e."empresaId" AND tfle.id = e."tipoFleteId"
     LEFT JOIN parametros tblnv ON tblnv."empresaId" = nv."empresaId" AND tblnv.id = nv."tipoBlId"
     LEFT JOIN condiciones_pago cpag ON cpag."empresaId" = nv."empresaId" AND cpag.id = nv."condicionPagoId"
     LEFT JOIN monedas mon ON mon.id = nv."monedaId"
  WHERE e."despachadoEn" IS NOT NULL AND e."despachoAnuladoEn" IS NULL
  ORDER BY e."numeroInstructivo", lin.desc_especie, lin.desc_variedad, lin.desc_calibre,
           lin.desc_predio, lin.desc_planta, lin.desc_packing, lin.productor_codigo, lin.fecha_embalaje;

ALTER TABLE public.th_embarques
    OWNER TO fas_user;

GRANT SELECT ON TABLE public.th_embarques TO fas_data;
GRANT ALL ON TABLE public.th_embarques TO fas_user;

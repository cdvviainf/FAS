-- ============================================================================
-- VISTA EMBARQUES (ampliada). Reemplaza <NOMBRE_VISTA> por el nombre real de tu
-- vista actual (la que ya tienes). Cambios pedidos por el cliente:
--   • Se quitan los cod_* de maestros (cliente/puertos/naviera/agente/especie/
--     variedad/categoría/calibre) → solo descripciones.
--   • Se agregan TODOS los datos de Solicitud de Reserva.
--   • Se agregan los datos de cabecera del Instructivo que no están en la reserva.
--   • Se agregan los datos del despacho (Packing List + Guías).
--   • Se agrega el N° de Factura asociada (Exportación o Nacional).
-- ============================================================================
-- NOTA: como se quitan/reordenan columnas, hay que DROP + CREATE (no sirve
-- CREATE OR REPLACE). Si la vista tiene dependencias, usa DROP ... CASCADE con
-- cuidado (revisa qué depende antes).
DROP VIEW IF EXISTS <NOMBRE_VISTA>;
CREATE VIEW <NOMBRE_VISTA> AS
WITH lineas AS (
  -- Grilla por (embarque, especie, variedad, categoría, calibre): cajas y pallets.
  SELECT p."empresaId", p."embarqueId",
         esp.descripcion AS desc_especie,
         var.descripcion AS desc_variedad,
         cat.descripcion AS desc_categoria,
         cal.descripcion AS desc_calibre,
         sum(pl.cajas)        AS total_cajas,
         count(DISTINCT p.id) AS total_pallets
    FROM pallets p
    JOIN pallet_lineas pl ON pl."palletId" = p.id AND pl."eliminadoEn" IS NULL
    JOIN especies   esp ON esp.id = pl."especieId"
    JOIN variedades var ON var.id = pl."variedadId"
    JOIN categorias cat ON cat.id = pl."categoriaId"
    JOIN calibres   cal ON cal.id = pl."calibreId"
   WHERE p."eliminadoEn" IS NULL
   GROUP BY p."empresaId", p."embarqueId",
            esp.descripcion, var.descripcion, cat.descripcion, cal.descripcion
),
guias_pallet AS (
  -- Guías por pallet (externas / emitidas por Agrosan), agregadas por embarque.
  SELECT p."empresaId", p."embarqueId",
         string_agg(DISTINCT p."numeroGuiaDespacho", ', ')
           FILTER (WHERE p."numeroGuiaDespacho" IS NOT NULL) AS guias_pallet,
         string_agg(DISTINCT CASE WHEN p."guiaEmitidaPorAgrosan" THEN 'Agrosan'
                                  ELSE em."razonSocial" END, ', ')
           FILTER (WHERE p."guiaEmitidaPorAgrosan" OR em.id IS NOT NULL) AS emisores_guia
    FROM pallets p
    LEFT JOIN entidades em ON em."empresaId" = p."empresaId" AND em.id = p."emisorGuiaId"
   WHERE p."eliminadoEn" IS NULL
   GROUP BY p."empresaId", p."embarqueId"
),
pl_activo AS (
  -- Packing List activo por embarque (la última subida no eliminada).
  SELECT DISTINCT ON ("empresaId","embarqueId")
         "empresaId","embarqueId", estado, "nombreArchivo", "cargadoEn"
    FROM embarque_packing_lists
   WHERE "eliminadoEn" IS NULL
   ORDER BY "empresaId","embarqueId","cargadoEn" DESC
),
guia_dte AS (
  -- Guía de Despacho DTE 52 propia (emitida por la empresa).
  SELECT "empresaId", "origenId" AS embarque_id, folio, estado
    FROM documentos_dte
   WHERE "origenTipo" = 'embarque' AND "tipoDte" = 52 AND "eliminadoEn" IS NULL
),
factura AS (
  -- Factura asociada al embarque (Exportación o Nacional), activa y no anulada.
  SELECT DISTINCT ON ("empresaId","embarqueId") "empresaId","embarqueId", folio, tipo, estado, "fechaDocumento"
    FROM (
      SELECT "empresaId","embarqueId", folio, 'EXPORTACION'::text AS tipo, estado::text AS estado, "fechaDocumento"
        FROM facturas_exportacion WHERE "eliminadoEn" IS NULL AND estado::text <> 'ANULADA'
      UNION ALL
      SELECT "empresaId","embarqueId", folio, 'NACIONAL'::text, estado::text, "fechaDocumento"
        FROM facturas_nacional WHERE "eliminadoEn" IS NULL AND "embarqueId" IS NOT NULL AND estado::text <> 'ANULADA'
    ) f
   ORDER BY "empresaId","embarqueId", tipo
)
SELECT
    e."empresaId"               AS empresa_id,
    e."numeroInstructivo"       AS folio_embarque,
    nv.folio                    AS cod_cierre,
    -- ── Maestros (solo descripciones) ──
    COALESCE(cli."razonSocial", cli.descripcion) AS desc_cliente,
    pz.descripcion              AS desc_puerto_embarque,
    pd.descripcion              AS desc_puerto_destino,
    COALESCE(nav.descripcion, sr.naviera) AS desc_naviera,
    COALESCE(aga."razonSocial", aga.descripcion) AS desc_agente_aduana,
    COALESCE(emb."razonSocial", emb.descripcion) AS desc_embarcador,
    lin.desc_especie, lin.desc_variedad, lin.desc_categoria, lin.desc_calibre,

    -- ── Valores efectivos (manual o reserva) ──
    COALESCE(e."numeroContenedorManual", sr."numeroContenedor") AS contenedor,
    COALESCE(e."numeroBookingManual",    sr."numeroBooking")    AS booking,
    COALESCE(e."naveManual",             sr.nave)               AS nave,
    COALESCE(e."numeroSelloManual",      sr."numeroSello")      AS sello,
    COALESCE(e."fechaZarpeManual",       sr."fechaZarpe")       AS fecha_embarque,

    -- ── Solicitud de Reserva (todos los datos) ──
    e."estadoReserva"           AS reserva_estado,
    e."reservaManual"           AS reserva_es_manual,
    sr."referenciaFas"          AS reserva_referencia,
    sr."estadoOrdenAgl"         AS reserva_estado_orden_agl,
    sr."numeroBooking"          AS reserva_numero_booking,
    sr.naviera                  AS reserva_naviera,
    sr.nave                     AS reserva_nave,
    sr."numeroContenedor"       AS reserva_numero_contenedor,
    sr."numeroSello"            AS reserva_numero_sello,
    sr."fechaZarpe"             AS reserva_fecha_zarpe,
    sr."fechaRetiroPlanta"      AS reserva_fecha_retiro_planta,
    sr."enviadoEn"              AS reserva_enviada_en,
    sr."confirmadoEn"           AS reserva_confirmada_en,
    -- Info base de la reserva (sobre el embarque)
    e."fechaCompromiso"         AS reserva_fecha_compromiso,
    e.temperatura               AS reserva_temperatura,
    e.cbm                       AS reserva_cbm,
    tco.descripcion             AS reserva_tipo_contenedor,

    -- ── Cabecera del Instructivo (lo que no está en la reserva) ──
    e."voyageNumber"            AS numero_viaje,
    e.deposito                  AS deposito,
    e."awbBl"                   AS guia_despacho_awb_bl,
    e."cutoffDate"              AS cutoff_date,
    e."tipoBultos"              AS tipo_bultos,
    e."fechaArribo"             AS fecha_arribo_embarcador,
    e."observacionesInstructivo" AS observaciones_instructivo,

    -- ── Despacho: Packing List ──
    e."despachadoEn"            AS fecha_despacho,
    pla.estado::text            AS packing_list_estado,
    pla."nombreArchivo"         AS packing_list_archivo,
    pla."cargadoEn"             AS packing_list_fecha,

    -- ── Despacho: Guías ──
    gd.folio                    AS guia_despacho_folio,     -- DTE 52 propia
    gd.estado::text             AS guia_despacho_estado,
    gp.guias_pallet             AS guias_por_pallet,        -- guías externas/Agrosan
    gp.emisores_guia            AS emisores_guia,
    COALESCE(tr."razonSocial", tr.descripcion) AS transportista,
    e."guiaChoferNombre"        AS chofer_nombre,
    e."guiaChoferRut"           AS chofer_rut,
    e."guiaPatenteCamion"       AS patente_camion,
    e."guiaPatenteRemolque"     AS patente_remolque,
    e."guiaDirOrigen"           AS guia_dir_origen,
    e."guiaComunaOrigen"        AS guia_comuna_origen,
    e."guiaDirDestino"          AS guia_dir_destino,
    e."guiaComunaDestino"       AS guia_comuna_destino,

    -- ── Factura asociada ──
    fa.folio                    AS factura_folio,
    fa.tipo                     AS factura_tipo,
    fa.estado                   AS factura_estado,
    fa."fechaDocumento"         AS factura_fecha,

    -- ── Grilla ──
    lin.total_cajas,
    lin.total_pallets
  FROM lineas lin
  JOIN embarques e   ON e.id = lin."embarqueId" AND e."empresaId" = lin."empresaId"
  JOIN notas_venta nv ON nv."empresaId" = e."empresaId" AND nv.id = e."notaVentaId"
  LEFT JOIN solicitudes_reserva sr ON sr."empresaId" = e."empresaId" AND sr."embarqueId" = e.id
  LEFT JOIN puertos pz ON pz.id = e."puertoZarpeId"
  LEFT JOIN puertos pd ON pd.id = e."puertoDestinoId"
  LEFT JOIN entidades cli ON cli."empresaId" = nv."empresaId" AND cli.id = nv."clienteId"
  LEFT JOIN entidades nav ON nav."empresaId" = e."empresaId" AND nav.id = e."navieraId"
  LEFT JOIN entidades aga ON aga."empresaId" = e."empresaId" AND aga.id = e."agenteAduanaId"
  LEFT JOIN entidades emb ON emb."empresaId" = e."empresaId" AND emb.id = e."embarcadorId"
  LEFT JOIN entidades tr  ON tr."empresaId"  = e."empresaId" AND tr.id  = e."guiaTransporteId"
  LEFT JOIN tipos_contenedor tco ON tco.id = e."tipoContenedorId"
  LEFT JOIN pl_activo  pla ON pla."empresaId" = e."empresaId" AND pla."embarqueId" = e.id
  LEFT JOIN guia_dte   gd  ON gd."empresaId"  = e."empresaId" AND gd.embarque_id = e.id
  LEFT JOIN guias_pallet gp ON gp."empresaId" = e."empresaId" AND gp."embarqueId" = e.id
  LEFT JOIN factura    fa  ON fa."empresaId"  = e."empresaId" AND fa."embarqueId" = e.id
 WHERE e."despachadoEn" IS NOT NULL AND e."despachoAnuladoEn" IS NULL
 ORDER BY e."numeroInstructivo", lin.desc_especie, lin.desc_variedad, lin.desc_calibre;

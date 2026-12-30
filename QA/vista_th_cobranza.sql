-- ============================================================================
-- VISTA th_cobranza — información base de la Cobranza (cartera de clientes).
-- 2026-12-28.
--
-- Grano: UNA FILA POR CUOTA de Factura (Exportación DTE 110 + Nacional DTE
-- 33/34), igual que la pantalla de aplicación de pagos. Los datos de la factura
-- se repiten en cada cuota: para totales por factura sumar las columnas de
-- cuota (monto_cuota / monto_pagado / saldo_pendiente), NO monto_factura.
--
-- Universo = el mismo de Cobranza: facturas TIMBRADAS (estado SII ENVIADA_SII o
-- APROBADA) y no eliminadas. Quedan fuera BORRADOR, RECHAZADA y ANULADA
-- (anulada con Nota de Crédito: sale de la cartera). Se incluyen las cuotas
-- PAGADAS (historial); filtrar saldo_pendiente > 0 para la cartera abierta.
-- No filtra temporada (columna temporada para filtrar).
--
-- Montos en la MONEDA DE LA FACTURA (columna moneda). La pantalla convierte a
-- USD con el tipo de cambio del día; eso no se replica aquí.
--
-- Fecha Estimada de Pago (2026-12-24): la editada a mano en la cuota; si no,
-- fecha_vencimiento + Empresa.diasFechaEstimadaPago (default 7).
-- dias_vencido / tramo: solo con saldo > 0, contra la fecha de hoy.
-- monto_nc_reclamo: Notas de Crédito parciales (de reclamo) APROBADAS sobre la
-- factura — ya rebajadas de monto_cuota/saldo_pendiente; nivel factura.
-- fecha_ultimo_pago: último pago o saldo a favor aplicado a la factura.
--
-- mercado: el del Cierre Comercial del Embarque (vacío en facturas nacionales
-- sin Embarque, p. ej. desde Proforma de Materiales).
-- semana_fecha_estimada_pago: semana ISO 8601 (lunes a domingo; la semana 1 es
-- la que contiene el primer jueves del año). anio_semana_fecha_estimada_pago es
-- el año ISO de esa semana ('2026-W53'), que en los bordes de año puede no
-- coincidir con el año calendario.
--
-- tipo_venta: Exportación (DTE 110) o Nacional (DTE 33/34).
-- negocio (origen del negocio, 2026-12-28): Fruta = Factura de Exportación o
-- Factura Nacional de venta nacional de fruta (desde Embarque); Materiales =
-- desde Proforma de Materiales; Servicios a Productor = desde Proforma a
-- Productor; Otros = cualquier origen nuevo no clasificado.
-- especie: especies de la fruta facturada (varias separadas por coma). En
-- Exportación, de las líneas de la factura; en venta nacional de fruta, del
-- detalle del Cierre del Embarque. NULL en Materiales y Servicios a Productor.
--
-- Solo descripciones + medidas, sin IDs (2026-12-28); filtrar por la columna
-- empresa (razón social).
-- DROP + CREATE: se repone OWNER y GRANT al final.
-- ============================================================================
DROP VIEW IF EXISTS public.th_cobranza;

CREATE VIEW public.th_cobranza AS
WITH facturas AS (
    -- ─── Factura de Exportación (DTE 110) ───────────────────────────────────
    SELECT
        'EXPORTACION'::text          AS tipo,
        'Factura de Exportación'::text AS tipo_documento,
        f.id, f."empresaId", f."temporadaId", f.codigo, f."tipoDte", f.folio,
        f."fechaDocumento", f."fechaEmision", f.estado::text AS estado, f."estadoCobranza"::text AS estado_cobranza,
        f."clienteId", f."monedaId", f."tipoCambio", f."condicionPagoId", f."montoTotal",
        f."embarqueId",
        'Embarque'::text             AS origen,
        'Exportación'::text          AS tipo_venta,
        'Fruta'::text                AS negocio
      FROM facturas_exportacion f
     WHERE f."eliminadoEn" IS NULL
       AND f.estado::text IN ('ENVIADA_SII', 'APROBADA')
    UNION ALL
    -- ─── Factura Nacional (DTE 33/34) ───────────────────────────────────────
    SELECT
        'NACIONAL'::text,
        CASE f."tipoDte" WHEN 34 THEN 'Factura Exenta' ELSE 'Factura Nacional' END,
        f.id, f."empresaId", f."temporadaId", f.codigo, f."tipoDte", f.folio,
        f."fechaDocumento", f."fechaEmision", f.estado::text, f."estadoCobranza"::text,
        f."clienteId", f."monedaId", f."tipoCambio", f."condicionPagoId", f."montoTotal",
        f."embarqueId",
        CASE f."origenClase"::text
            WHEN 'PROFORMA_MATERIAL'  THEN 'Proforma de Materiales ' || COALESCE(pm.numero::text, '')
            WHEN 'PROFORMA_PRODUCTOR' THEN 'Proforma a Productor ' || COALESCE(pp.numero::text, '')
            WHEN 'VENTA_NACIONAL'     THEN 'Embarque (venta nacional)'
            ELSE f."origenClase"::text
        END,
        'Nacional'::text,
        CASE f."origenClase"::text
            WHEN 'VENTA_NACIONAL'     THEN 'Fruta'
            WHEN 'PROFORMA_MATERIAL'  THEN 'Materiales'
            WHEN 'PROFORMA_PRODUCTOR' THEN 'Servicios a Productor'
            ELSE 'Otros'
        END
      FROM facturas_nacional f
      LEFT JOIN proformas_material  pm ON pm.id = f."proformaMaterialId"
      LEFT JOIN proformas_productor pp ON pp."empresaId" = f."empresaId" AND pp.id = f."proformaProductorId"
     WHERE f."eliminadoEn" IS NULL
       AND f.estado::text IN ('ENVIADA_SII', 'APROBADA')
),
cuotas AS (
    SELECT 'EXPORTACION'::text AS tipo, c."facturaExportacionId" AS factura_id,
           c."numeroCuota", c."fechaReferencia"::text AS fecha_referencia, c."plazoDias",
           c."montoCuota", c."montoPagado", c."saldoPendiente", c.estado::text AS estado,
           c."fechaVencimiento", c."fechaEstimadaPago"
      FROM factura_exportacion_cuotas c
    UNION ALL
    SELECT 'NACIONAL'::text, c."facturaNacionalId",
           c."numeroCuota", c."fechaReferencia"::text, c."plazoDias",
           c."montoCuota", c."montoPagado", c."saldoPendiente", c.estado::text,
           c."fechaVencimiento", c."fechaEstimadaPago"
      FROM factura_nacional_cuotas c
),
nc AS (
    -- NC parciales (reclamo) aprobadas por factura.
    SELECT CASE WHEN n."facturaExportacionId" IS NOT NULL THEN 'EXPORTACION' ELSE 'NACIONAL' END AS tipo,
           COALESCE(n."facturaExportacionId", n."facturaNacionalId") AS factura_id,
           sum(n."montoTotal") AS monto
      FROM notas_credito n
     WHERE n."eliminadoEn" IS NULL
       AND n.estado::text = 'APROBADA'
       AND n.motivo::text <> 'ANULA_DOCUMENTO'
     GROUP BY 1, 2
),
ultimo_pago AS (
    SELECT tipo, factura_id, max(fecha) AS fecha
      FROM (
        SELECT CASE WHEN a."facturaExportacionId" IS NOT NULL THEN 'EXPORTACION' ELSE 'NACIONAL' END AS tipo,
               COALESCE(a."facturaExportacionId", a."facturaNacionalId") AS factura_id,
               p.fecha
          FROM pago_aplicacion_documento a
          JOIN pagos p ON p."empresaId" = a."empresaId" AND p.id = a."pagoId"
         WHERE p."eliminadoEn" IS NULL
        UNION ALL
        SELECT CASE WHEN s."facturaExportacionId" IS NOT NULL THEN 'EXPORTACION' ELSE 'NACIONAL' END,
               COALESCE(s."facturaExportacionId", s."facturaNacionalId"),
               s.fecha
          FROM saldo_a_favor_aplicacion s
          JOIN saldos_a_favor_cliente sf ON sf."empresaId" = s."empresaId" AND sf.id = s."saldoAFavorId"
         WHERE sf."eliminadoEn" IS NULL
      ) x
     GROUP BY 1, 2
)
SELECT
    emp."razonSocial"               AS empresa,
    temp.descripcion                AS temporada,
    f.tipo_venta,
    f.negocio,
    f.tipo_documento,
    f."tipoDte"                     AS tipo_dte,
    f.codigo                        AS factura_codigo,
    f.folio                         AS folio_sii,
    f."fechaDocumento"::date        AS fecha_documento,
    f."fechaEmision"::date          AS fecha_emision,
    CASE f.estado WHEN 'ENVIADA_SII' THEN 'Enviada al SII' WHEN 'APROBADA' THEN 'Aprobada' ELSE f.estado END AS estado_sii,
    CASE f.estado_cobranza
        WHEN 'SIN_CUOTAS' THEN 'Sin cuotas'
        WHEN 'PENDIENTE'  THEN 'Pendiente'
        WHEN 'PARCIAL'    THEN 'Parcial'
        WHEN 'PAGADA'     THEN 'Pagada'
        WHEN 'VENCIDA'    THEN 'Vencida'
        ELSE f.estado_cobranza
    END                             AS estado_cobranza_factura,
    cli.codigo                      AS cliente_codigo,
    cli.descripcion                 AS cliente,
    cli."razonSocial"               AS cliente_razon_social,
    cli."taxId"                     AS cliente_tax_id,
    pais.descripcion                AS cliente_pais,
    mon.codigo                      AS moneda,
    f."tipoCambio"                  AS tipo_cambio_factura,
    cp.descripcion                  AS condicion_pago,
    f.origen,
    emb."numeroInstructivo"         AS embarque,
    nv.folio                        AS cierre_folio,
    mer.descripcion                 AS mercado,
    esp.especie,
    f."montoTotal"                  AS monto_factura,
    COALESCE(nc.monto, 0)           AS monto_nc_reclamo,
    up.fecha::date                  AS fecha_ultimo_pago,
    c."numeroCuota"                 AS numero_cuota,
    count(*) OVER (PARTITION BY f.tipo, f.id) AS total_cuotas,
    CASE c.fecha_referencia
        WHEN 'FACTURA'          THEN 'Factura'
        WHEN 'ZARPE'            THEN 'Zarpe'
        WHEN 'ENVIO_DOCUMENTOS' THEN 'Envío de documentos'
        WHEN 'ARRIBO'           THEN 'Arribo'
        WHEN 'PROFORMA'         THEN 'Proforma'
        ELSE c.fecha_referencia
    END                             AS fecha_referencia,
    c."plazoDias"                   AS plazo_dias,
    c."fechaVencimiento"::date      AS fecha_vencimiento,
    fe.fecha                        AS fecha_estimada_pago,
    extract(week FROM fe.fecha)::int AS semana_fecha_estimada_pago, -- week = semana ISO 8601 en Postgres
    to_char(fe.fecha, 'IYYY-"W"IW') AS anio_semana_fecha_estimada_pago,
    CASE WHEN c."fechaEstimadaPago" IS NOT NULL THEN 'S' ELSE 'N' END AS fecha_estimada_manual,
    c."montoCuota"                  AS monto_cuota,
    c."montoPagado"                 AS monto_pagado,
    c."saldoPendiente"              AS saldo_pendiente,
    CASE c.estado
        WHEN 'PENDIENTE' THEN 'Pendiente'
        WHEN 'PARCIAL'   THEN 'Parcial'
        WHEN 'PAGADA'    THEN 'Pagada'
        WHEN 'VENCIDA'   THEN 'Vencida'
        ELSE c.estado
    END                             AS estado_cuota,
    CASE WHEN c."saldoPendiente" > 0 AND c."fechaVencimiento"::date < current_date
         THEN current_date - c."fechaVencimiento"::date ELSE 0 END AS dias_vencido,
    CASE
        WHEN c."saldoPendiente" <= 0                                 THEN 'Pagada'
        WHEN c."fechaVencimiento" IS NULL                            THEN 'Sin vencimiento'
        WHEN c."fechaVencimiento"::date >= current_date              THEN 'Por vencer'
        WHEN current_date - c."fechaVencimiento"::date <= 30         THEN 'Vencida 1-30'
        WHEN current_date - c."fechaVencimiento"::date <= 60         THEN 'Vencida 31-60'
        WHEN current_date - c."fechaVencimiento"::date <= 90         THEN 'Vencida 61-90'
        ELSE 'Vencida +90'
    END                             AS tramo_antiguedad
  FROM facturas f
  JOIN cuotas    c    ON c.tipo = f.tipo AND c.factura_id = f.id
  JOIN empresas  emp  ON emp.id = f."empresaId"
  JOIN temporadas temp ON temp."empresaId" = f."empresaId" AND temp.id = f."temporadaId"
  JOIN entidades cli  ON cli."empresaId" = f."empresaId" AND cli.id = f."clienteId"
  JOIN monedas   mon  ON mon.id = f."monedaId"
  LEFT JOIN paises pais ON pais.id = cli."paisId"
  LEFT JOIN condiciones_pago cp ON cp."empresaId" = f."empresaId" AND cp.id = f."condicionPagoId"
  LEFT JOIN embarques emb ON emb."empresaId" = f."empresaId" AND emb.id = f."embarqueId"
  LEFT JOIN notas_venta nv ON nv."empresaId" = emb."empresaId" AND nv.id = emb."notaVentaId"
  LEFT JOIN mercados mer ON mer."empresaId" = nv."empresaId" AND mer.id = nv."mercadoId"
  LEFT JOIN nc          ON nc.tipo = f.tipo AND nc.factura_id = f.id
  LEFT JOIN ultimo_pago up ON up.tipo = f.tipo AND up.factura_id = f.id
  -- Especie(s): líneas de la Factura de Exportación; en venta nacional de fruta,
  -- detalle del Cierre del Embarque. NULL en Materiales / Servicios a Productor.
  LEFT JOIN LATERAL (
      SELECT string_agg(DISTINCT e.descripcion, ', ' ORDER BY e.descripcion) AS especie
        FROM especies e
       WHERE e.id IN (
             SELECT l."especieId" FROM factura_exportacion_lineas l
              WHERE f.tipo = 'EXPORTACION' AND l."facturaExportacionId" = f.id
             UNION
             SELECT d."especieId" FROM notas_venta_detalle d
              WHERE f.tipo = 'NACIONAL' AND f.negocio = 'Fruta' AND d."notaVentaId" = nv.id
       )
  ) esp ON true
  -- Fecha Estimada de Pago: manual de la cuota, o vencimiento + días de la empresa.
  CROSS JOIN LATERAL (
      SELECT COALESCE(c."fechaEstimadaPago",
                      c."fechaVencimiento"::date + COALESCE(emp."diasFechaEstimadaPago", 7)) AS fecha
  ) fe
 ORDER BY emp."razonSocial", cli.descripcion, c."fechaVencimiento" NULLS LAST, f.codigo, c."numeroCuota";

ALTER TABLE public.th_cobranza
    OWNER TO fas_user;

GRANT SELECT ON TABLE public.th_cobranza TO fas_data;
GRANT ALL ON TABLE public.th_cobranza TO fas_user;

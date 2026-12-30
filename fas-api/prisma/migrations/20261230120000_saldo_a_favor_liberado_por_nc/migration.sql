-- Saldo a favor liberado por la anulación de una factura con Nota de Crédito
-- (2026-12-30, cobranza.md CB17). Al timbrar la NC de anulación, lo pagado a la
-- factura (pagos + saldos a favor aplicados, en la moneda de la factura) pasa a
-- un saldo a favor del cliente ligado a la NC.

ALTER TABLE "saldos_a_favor_cliente" ADD COLUMN "notaCreditoOrigenId" INTEGER;

ALTER TABLE "saldos_a_favor_cliente"
  ADD CONSTRAINT "saldos_a_favor_cliente_empresaId_notaCreditoOrigenId_fkey"
  FOREIGN KEY ("empresaId", "notaCreditoOrigenId") REFERENCES "notas_credito"("empresaId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- A lo más un saldo vigente por NC.
CREATE UNIQUE INDEX "saldos_a_favor_cliente_nota_credito_origen_key"
  ON "saldos_a_favor_cliente"("empresaId", "notaCreditoOrigenId")
  WHERE "notaCreditoOrigenId" IS NOT NULL AND "eliminadoEn" IS NULL;

-- Backfill: facturas ya ANULADAS con NC de anulación aprobada que tenían pagos
-- o saldos a favor aplicados (caso PAG0009 → FEX00012). Mismo cálculo que el
-- código: Σ montoAplicado de pagos vigentes + Σ monto de saldos vigentes.
WITH facturas_anuladas AS (
    (SELECT DISTINCT ON (n."empresaId", n."facturaExportacionId")
           n.id AS nc_id, n."empresaId", 'EXPORTACION'::text AS tipo, f.id AS factura_id,
           f."temporadaId", f."clienteId", f."monedaId"
      FROM notas_credito n
      JOIN facturas_exportacion f ON f."empresaId" = n."empresaId" AND f.id = n."facturaExportacionId"
     WHERE n."eliminadoEn" IS NULL AND n.estado::text = 'APROBADA' AND n.motivo::text = 'ANULA_DOCUMENTO'
       AND f.estado::text = 'ANULADA'
     ORDER BY n."empresaId", n."facturaExportacionId", n.id)
    UNION ALL
    (SELECT DISTINCT ON (n."empresaId", n."facturaNacionalId")
           n.id, n."empresaId", 'NACIONAL'::text, f.id,
           f."temporadaId", f."clienteId", f."monedaId"
      FROM notas_credito n
      JOIN facturas_nacional f ON f."empresaId" = n."empresaId" AND f.id = n."facturaNacionalId"
     WHERE n."eliminadoEn" IS NULL AND n.estado::text = 'APROBADA' AND n.motivo::text = 'ANULA_DOCUMENTO'
       AND f.estado::text = 'ANULADA'
     ORDER BY n."empresaId", n."facturaNacionalId", n.id)
),
totales AS (
    SELECT fa.*,
           COALESCE((SELECT sum(a."montoAplicado")
                       FROM pago_aplicacion_documento a
                       JOIN pagos p ON p."empresaId" = a."empresaId" AND p.id = a."pagoId" AND p."eliminadoEn" IS NULL
                      WHERE a."empresaId" = fa."empresaId"
                        AND CASE fa.tipo WHEN 'EXPORTACION' THEN a."facturaExportacionId" ELSE a."facturaNacionalId" END = fa.factura_id), 0)
         + COALESCE((SELECT sum(s.monto)
                       FROM saldo_a_favor_aplicacion s
                       JOIN saldos_a_favor_cliente sf ON sf."empresaId" = s."empresaId" AND sf.id = s."saldoAFavorId" AND sf."eliminadoEn" IS NULL
                      WHERE s."empresaId" = fa."empresaId"
                        AND CASE fa.tipo WHEN 'EXPORTACION' THEN s."facturaExportacionId" ELSE s."facturaNacionalId" END = fa.factura_id), 0) AS total
      FROM facturas_anuladas fa
)
INSERT INTO "saldos_a_favor_cliente"
    ("empresaId", "temporadaId", "clienteId", "monedaId", "montoOriginal", "montoDisponible",
     "notaCreditoOrigenId", "fecha", "creadoPorId", "creadoEn")
SELECT t."empresaId", t."temporadaId", t."clienteId", t."monedaId", round(t.total, 2), round(t.total, 2),
       t.nc_id, now(), 'migracion-20261230-saldo-liberado-nc', now()
  FROM totales t
 WHERE t.total >= 0.01
   AND NOT EXISTS (SELECT 1 FROM "saldos_a_favor_cliente" x
                    WHERE x."empresaId" = t."empresaId" AND x."notaCreditoOrigenId" = t.nc_id AND x."eliminadoEn" IS NULL);

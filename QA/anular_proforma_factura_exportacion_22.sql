-- ============================================================================
-- Anular la Proforma de la Factura de Exportación id 22
-- (pantalla facturacion/exportacion/factura/22). 2026-12-28.
--
-- Replica lo que hace la aplicación, en el mismo orden:
--   1) "Anular" Factura (factura-exportacion.repository.anularFactura):
--        estado = 'ANULADA', eliminadoEn = now(), eliminadoPor
--      La app SOLO lo permite si la factura NO está timbrada
--      (estado distinto de ENVIADA_SII / APROBADA). Una timbrada existe en el
--      SII: se anula con Nota de Crédito (DTE 112) desde la app, nunca por BD.
--   2) "Anular" Proforma (proforma.repository.anularProforma):
--        estado = 'ANULADA', eliminadoEn = now(), eliminadoPor
--
-- Soft delete: no se borra nada. Las cuotas de la factura quedan como están
-- (la cobranza ya excluye facturas eliminadas/anuladas).
--
-- USO: ejecutar el PASO 1 (solo lectura) y revisar. Recién después el PASO 2,
-- que termina en ROLLBACK; cambiarlo a COMMIT cuando el resultado sea el
-- esperado.
-- ============================================================================

-- ─── PASO 1: diagnóstico (solo lectura) ─────────────────────────────────────
SELECT f.id, f.codigo, f.estado, f.folio, f."estadoCobranza", f."eliminadoEn",
       f."embarqueId", e."numeroInstructivo" AS embarque,
       p.id AS proforma_id, p.codigo AS proforma, p.estado AS proforma_estado, p."eliminadoEn" AS proforma_eliminada
  FROM facturas_exportacion f
  JOIN embarques e ON e."empresaId" = f."empresaId" AND e.id = f."embarqueId"
  JOIN proformas p ON p.id = f."proformaId"
 WHERE f.id = 22;

-- Otras facturas vigentes del mismo Embarque (deberían no existir):
SELECT f2.id, f2.codigo, f2.estado, f2.folio
  FROM facturas_exportacion f
  JOIN facturas_exportacion f2 ON f2."empresaId" = f."empresaId" AND f2."embarqueId" = f."embarqueId" AND f2.id <> f.id
 WHERE f.id = 22 AND f2."eliminadoEn" IS NULL AND f2.estado::text <> 'ANULADA';

-- Notas de Crédito sobre la factura:
SELECT n.id, n.codigo, n.estado, n.folio, n.motivo
  FROM notas_credito n
 WHERE n."facturaExportacionId" = 22 AND n."eliminadoEn" IS NULL;

-- Documento DTE (borrador temporal en LibreDTE) de la factura. Este script NO
-- lo toca, igual que la app: un temporal no tiene folio ni validez tributaria.
-- Si hay folio aquí, la factura está timbrada → NO seguir (usar Nota de Crédito).
SELECT d.id, d.estado, d."libredteCodigoTemporal", d.folio, d."estadoSii", d."creadoEn"
  FROM documentos_dte d
 WHERE d."origenTipo" = 'factura-exportacion' AND d."origenId" = 22;

-- ─── PASO 2: anulación (transaccional) ──────────────────────────────────────
BEGIN;

-- 2.1 Factura: solo si NO está timbrada (misma regla que la app).
UPDATE facturas_exportacion
   SET estado = 'ANULADA', "eliminadoEn" = now(), "eliminadoPor" = 'soporte-bd 2026-12-28'
 WHERE id = 22
   AND "eliminadoEn" IS NULL
   AND estado::text NOT IN ('ENVIADA_SII', 'APROBADA', 'ANULADA');
-- Esperado: UPDATE 1. Si da UPDATE 0, la factura está timbrada o ya anulada:
-- hacer ROLLBACK y revisar el PASO 1.

-- 2.2 Proforma de esa factura: solo si sigue EMITIDA.
UPDATE proformas p
   SET estado = 'ANULADA', "eliminadoEn" = now(), "eliminadoPor" = 'soporte-bd 2026-12-28'
  FROM facturas_exportacion f
 WHERE f.id = 22
   AND p.id = f."proformaId"
   AND p."eliminadoEn" IS NULL
   AND p.estado::text = 'EMITIDA';
-- Esperado: UPDATE 1.

-- Verificación:
SELECT f.codigo, f.estado, f."eliminadoEn", p.codigo AS proforma, p.estado AS proforma_estado, p."eliminadoEn" AS proforma_eliminada
  FROM facturas_exportacion f
  JOIN proformas p ON p.id = f."proformaId"
 WHERE f.id = 22;

ROLLBACK;  -- cambiar a COMMIT cuando la verificación sea la esperada

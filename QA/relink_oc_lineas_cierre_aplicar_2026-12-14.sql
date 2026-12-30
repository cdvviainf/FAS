-- Aplicado en producción el 2026-12-14 (orden expresa de Christian).
-- Mapeo resultante de la vista previa de QA/relink_oc_lineas_cierre.sql:
-- línea OC → línea del Cierre. Todo o nada: si no son exactamente 7, ROLLBACK.
\set ON_ERROR_STOP on
BEGIN;

WITH mapeo(linea_id, detalle_id) AS (
  VALUES (17, 26), (35, 35), (42, 42), (43, 40), (50, 45), (62, 56), (63, 56)
),
upd AS (
  UPDATE orden_compra_linea l
     SET "notaVentaDetalleId" = m.detalle_id
    FROM mapeo m
   WHERE l.id = m.linea_id
     AND l."notaVentaDetalleId" IS NULL
     AND l."eliminadoEn" IS NULL
  RETURNING l.id, l."ordenCompraId", l."notaVentaDetalleId", l.cajas
)
SELECT * FROM upd ORDER BY id;

DO $$
BEGIN
  IF (SELECT count(*) FROM orden_compra_linea
       WHERE (id, "notaVentaDetalleId") IN ((17,26),(35,35),(42,42),(43,40),(50,45),(62,56),(63,56))) <> 7 THEN
    RAISE EXCEPTION 'No se vincularon exactamente las 7 líneas esperadas — se revierte';
  END IF;
END $$;

COMMIT;

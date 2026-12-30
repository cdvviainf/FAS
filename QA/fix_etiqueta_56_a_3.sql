-- ============================================================================
-- FIX — Etiqueta AGROSAN duplicada: id 56 (código "AGROSAN") fue anulada por
-- "rollback-carga-masiva" el 2026-10-01 pero siguió referenciada (5 líneas de
-- OC, 23 líneas de pallet, …). La vigente es la id 3 (ETQ003 "AGROSAN").
--
-- Síntoma: la Recepción de la OC-2026-0019 (y de cualquier OC con la 56)
-- rechaza "KIWIS / HAYWARD / CAT 1 / Plastico 10 Kg Granel [AGROSAN] … no está
-- en la Orden de Compra": el motor resuelve "AGROSAN" a la 3 (la 56 está
-- anulada) y la línea de la OC tiene la 56.
--
-- Arreglo: reapuntar a la 3 todas las referencias a la 56 (las 8 FKs a
-- etiquetas). Nada se borra: la 56 ya está anulada (soft delete).
-- articulo_etiquetas: índice único (articuloId, etiquetaId) y sin eliminadoEn →
-- si el artículo ya tiene la 3, su fila con la 56 se deja (no hay borrado
-- físico); es inocua.
--
-- ⚠️ Correr primero el BLOQUE A (solo SELECT). El BLOQUE B va en TRANSACCIÓN y
--    termina SIN COMMIT: revisar la verificación y recién ahí COMMIT.
-- ============================================================================


-- ██████████████████████ BLOQUE A — DIAGNÓSTICO (solo SELECT) ██████████████████████
SELECT id, "empresaId", codigo, descripcion, bloqueado, "eliminadoEn", "eliminadoPor"
  FROM etiquetas WHERE id IN (3, 56);
-- Deben ser de la MISMA empresa, la 3 vigente (eliminadoEn NULL, bloqueado false).

SELECT 'articulos.etiquetaId' AS referencia, count(*) FROM articulos WHERE "etiquetaId" = 56
UNION ALL SELECT 'articulo_etiquetas', count(*) FROM articulo_etiquetas WHERE "etiquetaId" = 56
UNION ALL SELECT 'articulo_etiquetas (ya tiene la 3: se deja)', count(*) FROM articulo_etiquetas x
           WHERE x."etiquetaId" = 56 AND EXISTS (SELECT 1 FROM articulo_etiquetas y WHERE y."articuloId" = x."articuloId" AND y."etiquetaId" = 3)
UNION ALL SELECT 'orden_compra_linea', count(*) FROM orden_compra_linea WHERE "etiquetaId" = 56
UNION ALL SELECT 'notas_venta_detalle', count(*) FROM notas_venta_detalle WHERE "etiquetaId" = 56
UNION ALL SELECT 'instructivo_embalaje_detalle', count(*) FROM instructivo_embalaje_detalle WHERE "etiquetaId" = 56
UNION ALL SELECT 'pallet_lineas', count(*) FROM pallet_lineas WHERE "etiquetaId" = 56
UNION ALL SELECT 'proforma_lineas', count(*) FROM proforma_lineas WHERE "etiquetaId" = 56
UNION ALL SELECT 'factura_exportacion_lineas', count(*) FROM factura_exportacion_lineas WHERE "etiquetaId" = 56;


-- ██████████████████████ BLOQUE B — CORRECCIÓN (TRANSACCIÓN) ██████████████████████
BEGIN;

-- Guarda: misma empresa y la 3 vigente; si no, aborta.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM etiquetas a JOIN etiquetas b ON b."empresaId" = a."empresaId"
     WHERE a.id = 3 AND b.id = 56 AND a."eliminadoEn" IS NULL AND NOT a.bloqueado
  ) THEN
    RAISE EXCEPTION 'Etiquetas 3 y 56 no son de la misma empresa o la 3 no está vigente: no se corrige';
  END IF;
END $$;

UPDATE articulos                     SET "etiquetaId" = 3 WHERE "etiquetaId" = 56;
UPDATE articulo_etiquetas x          SET "etiquetaId" = 3
 WHERE x."etiquetaId" = 56
   AND NOT EXISTS (SELECT 1 FROM articulo_etiquetas y WHERE y."articuloId" = x."articuloId" AND y."etiquetaId" = 3);
UPDATE orden_compra_linea            SET "etiquetaId" = 3 WHERE "etiquetaId" = 56;
UPDATE notas_venta_detalle           SET "etiquetaId" = 3 WHERE "etiquetaId" = 56;
UPDATE instructivo_embalaje_detalle  SET "etiquetaId" = 3 WHERE "etiquetaId" = 56;
UPDATE pallet_lineas                 SET "etiquetaId" = 3 WHERE "etiquetaId" = 56;
UPDATE proforma_lineas               SET "etiquetaId" = 3 WHERE "etiquetaId" = 56;
UPDATE factura_exportacion_lineas    SET "etiquetaId" = 3 WHERE "etiquetaId" = 56;

-- Verificación: todo en 0, salvo articulo_etiquetas de artículos que ya tenían la 3.
SELECT 'articulos.etiquetaId' AS referencia, count(*) FROM articulos WHERE "etiquetaId" = 56
UNION ALL SELECT 'articulo_etiquetas (restantes, ya tenían la 3)', count(*) FROM articulo_etiquetas WHERE "etiquetaId" = 56
UNION ALL SELECT 'orden_compra_linea', count(*) FROM orden_compra_linea WHERE "etiquetaId" = 56
UNION ALL SELECT 'notas_venta_detalle', count(*) FROM notas_venta_detalle WHERE "etiquetaId" = 56
UNION ALL SELECT 'instructivo_embalaje_detalle', count(*) FROM instructivo_embalaje_detalle WHERE "etiquetaId" = 56
UNION ALL SELECT 'pallet_lineas', count(*) FROM pallet_lineas WHERE "etiquetaId" = 56
UNION ALL SELECT 'proforma_lineas', count(*) FROM proforma_lineas WHERE "etiquetaId" = 56
UNION ALL SELECT 'factura_exportacion_lineas', count(*) FROM factura_exportacion_lineas WHERE "etiquetaId" = 56;

-- Si la verificación está OK:  COMMIT;   si no:  ROLLBACK;

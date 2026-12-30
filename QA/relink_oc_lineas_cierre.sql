-- Re-vincular líneas de OC con la línea de su Cierre Comercial (2026-12-14).
--
-- Caso: OC armada a mano y Cierre asociado después en la cabecera → líneas con
-- "notaVentaDetalleId" NULL → el Cierre queda "Pendiente" en Estado OC y su
-- disponible no las descuenta. Misma regla que el vínculo de la aplicación
-- (ordenes-compra.repository.ts diferenciasConLineaCierre / autoVincular):
--   * coincidencia EXACTA: especie, variedad, categoría (la del Cierre no
--     nula), artículo, tipo de pallet; calibres de la línea de OC ⊆ los de la
--     línea del Cierre;
--   * UNA sola línea del Cierre candidata (las ambiguas quedan fuera);
--   * cabe en el disponible (cajas del Cierre − comprometido por OC vigentes),
--     acumulando por id de línea si varias líneas de OC caen en la misma.
-- Se permite en cualquier estado de la OC (también RECEPCIONADA).
--
-- Variedad: se compara contra notas_venta_detalle."variedadId". Sirve antes y
-- después de la migración 20261214120000 (la columna legado conserva el valor
-- en todas las líneas existentes; solo las líneas creadas después la dejan NULL).
--
-- Uso: correr la sección 1 (vista previa) y revisar; la sección 2 aplica.

-- ─── 1. Vista previa ────────────────────────────────────────────────────────
WITH sueltas AS (
  SELECT l.id AS linea_id, l."ordenCompraId", oc.numero, oc.estado, oc."notaVentaId",
         l."especieId", l."variedadId", l."categoriaId", l."articuloId", l."tipoPalletId", COALESCE(l.cajas, 0) AS cajas
    FROM orden_compra_linea l
    JOIN ordenes_compra oc ON oc.id = l."ordenCompraId"
   WHERE l."eliminadoEn" IS NULL AND oc."eliminadoEn" IS NULL
     AND l."notaVentaDetalleId" IS NULL
     AND oc."notaVentaId" IS NOT NULL
     AND oc.modalidad = 'CAJAS'
),
candidatos AS (
  SELECT s.linea_id, d.id AS detalle_id
    FROM sueltas s
    JOIN notas_venta_detalle d
      ON d."notaVentaId" = s."notaVentaId" AND d."eliminadoEn" IS NULL
     AND d."especieId" = s."especieId"
     AND d."variedadId" = s."variedadId"
     AND d."categoriaId" IS NOT NULL AND d."categoriaId" = s."categoriaId"
     AND d."articuloId" = s."articuloId"
     AND d."tipoPalletId" IS NOT DISTINCT FROM s."tipoPalletId"
     AND NOT EXISTS (
           SELECT 1 FROM orden_compra_linea_calibre lc
            WHERE lc."ordenCompraLineaId" = s.linea_id
              AND NOT EXISTS (SELECT 1 FROM notas_venta_detalle_calibre dc
                               WHERE dc."notaVentaDetalleId" = d.id AND dc."calibreId" = lc."calibreId"))
),
unicos AS (
  SELECT linea_id, MIN(detalle_id) AS detalle_id
    FROM candidatos GROUP BY linea_id HAVING COUNT(*) = 1
),
disponible AS (
  SELECT d.id AS detalle_id,
         d.cajas - COALESCE((SELECT SUM(l2.cajas) FROM orden_compra_linea l2
                               JOIN ordenes_compra o2 ON o2.id = l2."ordenCompraId"
                              WHERE l2."notaVentaDetalleId" = d.id AND l2."eliminadoEn" IS NULL AND o2."eliminadoEn" IS NULL), 0) AS disp
    FROM notas_venta_detalle d
),
propuesta AS (
  SELECT s.*, u.detalle_id, disp.disp,
         SUM(s.cajas) OVER (PARTITION BY u.detalle_id ORDER BY s.linea_id) AS acumulado,
         (SELECT COUNT(*) FROM candidatos c WHERE c.linea_id = s.linea_id) AS n_candidatos
    FROM sueltas s
    LEFT JOIN unicos u ON u.linea_id = s.linea_id
    LEFT JOIN disponible disp ON disp.detalle_id = u.detalle_id
)
SELECT p.numero, p.estado, nv.folio AS cierre, p.linea_id, p.cajas, p.detalle_id, p.disp, p.acumulado,
       CASE
         WHEN p.n_candidatos = 0 THEN 'SIN CANDIDATA (no calza exacto)'
         WHEN p.n_candidatos > 1 THEN 'AMBIGUA (' || p.n_candidatos || ' candidatas)'
         WHEN p.acumulado > p.disp THEN 'SIN DISPONIBLE'
         ELSE 'SE VINCULA'
       END AS resultado
  FROM propuesta p
  JOIN notas_venta nv ON nv.id = p."notaVentaId"
 ORDER BY p.numero, p.linea_id;

-- ─── 2. Aplicar ─────────────────────────────────────────────────────────────
-- BEGIN;
-- WITH sueltas AS ( ...mismas CTE que arriba hasta "propuesta"... )
-- (ver bloque ejecutable abajo, descomentar para aplicar)

/*
BEGIN;

WITH sueltas AS (
  SELECT l.id AS linea_id, oc."notaVentaId",
         l."especieId", l."variedadId", l."categoriaId", l."articuloId", l."tipoPalletId", COALESCE(l.cajas, 0) AS cajas
    FROM orden_compra_linea l
    JOIN ordenes_compra oc ON oc.id = l."ordenCompraId"
   WHERE l."eliminadoEn" IS NULL AND oc."eliminadoEn" IS NULL
     AND l."notaVentaDetalleId" IS NULL
     AND oc."notaVentaId" IS NOT NULL
     AND oc.modalidad = 'CAJAS'
),
candidatos AS (
  SELECT s.linea_id, d.id AS detalle_id
    FROM sueltas s
    JOIN notas_venta_detalle d
      ON d."notaVentaId" = s."notaVentaId" AND d."eliminadoEn" IS NULL
     AND d."especieId" = s."especieId"
     AND d."variedadId" = s."variedadId"
     AND d."categoriaId" IS NOT NULL AND d."categoriaId" = s."categoriaId"
     AND d."articuloId" = s."articuloId"
     AND d."tipoPalletId" IS NOT DISTINCT FROM s."tipoPalletId"
     AND NOT EXISTS (
           SELECT 1 FROM orden_compra_linea_calibre lc
            WHERE lc."ordenCompraLineaId" = s.linea_id
              AND NOT EXISTS (SELECT 1 FROM notas_venta_detalle_calibre dc
                               WHERE dc."notaVentaDetalleId" = d.id AND dc."calibreId" = lc."calibreId"))
),
unicos AS (
  SELECT linea_id, MIN(detalle_id) AS detalle_id
    FROM candidatos GROUP BY linea_id HAVING COUNT(*) = 1
),
disponible AS (
  SELECT d.id AS detalle_id,
         d.cajas - COALESCE((SELECT SUM(l2.cajas) FROM orden_compra_linea l2
                               JOIN ordenes_compra o2 ON o2.id = l2."ordenCompraId"
                              WHERE l2."notaVentaDetalleId" = d.id AND l2."eliminadoEn" IS NULL AND o2."eliminadoEn" IS NULL), 0) AS disp
    FROM notas_venta_detalle d
),
propuesta AS (
  SELECT s.linea_id, u.detalle_id, disp.disp,
         SUM(s.cajas) OVER (PARTITION BY u.detalle_id ORDER BY s.linea_id) AS acumulado
    FROM sueltas s
    JOIN unicos u ON u.linea_id = s.linea_id
    JOIN disponible disp ON disp.detalle_id = u.detalle_id
)
UPDATE orden_compra_linea l
   SET "notaVentaDetalleId" = p.detalle_id
  FROM propuesta p
 WHERE l.id = p.linea_id
   AND p.acumulado <= p.disp
   AND l."notaVentaDetalleId" IS NULL
RETURNING l.id, l."ordenCompraId", l."notaVentaDetalleId", l.cajas;

-- Revisar el RETURNING; si cuadra con la vista previa:
COMMIT;   -- o ROLLBACK;
*/

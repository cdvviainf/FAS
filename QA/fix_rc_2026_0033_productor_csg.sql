-- Corrección RC-2026-0033 (OC-2026-0026, COMERCIAL LA TRAVESIA SPA) — 2026-11-19
-- El CSG 90522 está en Predios de 2 productores (Herrera id 10 / predio 10 y
-- La Travesía id 28 / predio 43). La carga tomó el de Herrera: 16 pallets
-- (18 líneas) quedaron a nombre de Herrera. La guía 6756 de esos pallets la
-- emite La Travesía. Sin DTE, documentos emitidos ni reclamos asociados.
-- Embarque MA0020 (id 24) despachado el 2026-11-18: solo cambia el productor.
BEGIN;

UPDATE pallet_lineas pl
   SET "predioId" = 43
  FROM pallets p
 WHERE p.id = pl."palletId"
   AND p."recepcionId" = 33
   AND p."productorId" = 10
   AND p."eliminadoEn" IS NULL
   AND pl."predioId" = 10;
-- esperado: UPDATE 18

UPDATE pallets
   SET "productorId" = 28
 WHERE "recepcionId" = 33
   AND "productorId" = 10
   AND "eliminadoEn" IS NULL;
-- esperado: UPDATE 16

-- Verificación: todo RC-2026-0033 debe quedar en La Travesía (28).
SELECT p."productorId", pl."predioId", count(DISTINCT p.id) pallets, count(*) lineas
  FROM pallets p JOIN pallet_lineas pl ON pl."palletId" = p.id
 WHERE p."recepcionId" = 33 AND p."eliminadoEn" IS NULL
 GROUP BY 1, 2;
-- esperado: (28, 43, 16, 18) y (28, 42, 4, 4)

COMMIT;

-- Diagnóstico (solo lectura): CSG del productor 602 en el Embarque 21.
-- Esperado: líneas con predio_id NULL (la vista antigua dejaba csg en NULL;
-- el Packing List cae a los predios del productor).
SELECT e.id AS embarque_id, e."numeroInstructivo", p."numeroPallet", pl.id AS linea_id,
       pl."predioId" AS predio_id, pre."codigoCsg" AS csg_linea,
       prod.codigo AS productor,
       (SELECT string_agg(DISTINCT btrim(pr0."codigoCsg"), ' / ')
          FROM predios pr0
         WHERE pr0."empresaId" = p."empresaId" AND pr0."entidadId" = p."productorId"
           AND pr0."eliminadoEn" IS NULL AND NULLIF(btrim(pr0."codigoCsg"), '') IS NOT NULL) AS csg_predios_productor
  FROM embarques e
  JOIN pallets p ON p."embarqueId" = e.id AND p."eliminadoEn" IS NULL
  JOIN pallet_lineas pl ON pl."palletId" = p.id
  LEFT JOIN predios pre ON pre.id = pl."predioId"
  JOIN entidades prod ON prod."empresaId" = p."empresaId" AND prod.id = p."productorId"
 WHERE (e."numeroInstructivo" LIKE '%21' OR e.id = 21)
   AND prod.codigo = '602'
 ORDER BY e.id, p."numeroPallet", pl.id;

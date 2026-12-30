-- Diagnóstico (SOLO LECTURA) — RUT sin puntos + Packing aparte (2026-12-17).
-- Ejecutar con: PGOPTIONS="-c default_transaction_read_only=on" psql ...
-- No modifica nada.

-- 1) Entidades chilenas cuyo RUT no está en forma canónica (con puntos,
--    espacios, k minúscula o ceros a la izquierda).
SELECT e."empresaId", e.id, e.codigo, e.descripcion, e.identificador,
       regexp_replace(upper(regexp_replace(e.identificador, '[.[:space:]]', '', 'g')), '^0+(?=[0-9])', '') AS rut_normalizado
FROM entidades e
JOIN paises p ON p.id = e."paisId"
WHERE e."eliminadoEn" IS NULL
  AND p."esPaisNacional" = true
  AND e.identificador IS NOT NULL
  AND e.identificador <> regexp_replace(upper(regexp_replace(e.identificador, '[.[:space:]]', '', 'g')), '^0+(?=[0-9])', '')
ORDER BY e."empresaId", e.codigo;

-- 2) RUT que quedan DUPLICADOS al normalizar, entre entidades que NO son
--    Packing (los Packing pueden repetir RUT). Resolver antes de normalizar.
WITH n AS (
  SELECT e."empresaId", e.id, e.codigo, e.descripcion, e.identificador, e.tipos,
         regexp_replace(upper(regexp_replace(e.identificador, '[.[:space:]]', '', 'g')), '^0+(?=[0-9])', '') AS rut
  FROM entidades e
  JOIN paises p ON p.id = e."paisId"
  WHERE e."eliminadoEn" IS NULL AND p."esPaisNacional" = true AND e.identificador IS NOT NULL
    AND NOT ('PACKING' = ANY(e.tipos))
)
SELECT n.*
FROM n
WHERE (n."empresaId", n.rut) IN (SELECT "empresaId", rut FROM n GROUP BY "empresaId", rut HAVING count(*) > 1)
ORDER BY n."empresaId", n.rut, n.id;

-- 3) Entidades que hoy son Productor y Packing a la vez: ya no se pueden
--    editar hasta separarlas (marcar Packing en el Productor crea un Packing
--    aparte con su mismo RUT; luego quitar el tipo PACKING de la original).
--    Ojo: si ya tiene pallets con ella como packing, coordinar antes de separar.
SELECT e."empresaId", e.id, e.codigo, e.descripcion, e.identificador, e.csp, e.tipos,
       (SELECT count(*) FROM pallet_lineas pl WHERE pl."packingId" = e.id) AS lineas_pallet_como_packing
FROM entidades e
WHERE e."eliminadoEn" IS NULL
  AND 'PRODUCTOR' = ANY(e.tipos) AND 'PACKING' = ANY(e.tipos)
ORDER BY e."empresaId", e.codigo;

-- 4) Packings sin Nombre SAG o sin CSP (se pedirán al editarlos).
SELECT e."empresaId", e.id, e.codigo, e.descripcion, e.csp, e."nombreSag"
FROM entidades e
WHERE e."eliminadoEn" IS NULL AND 'PACKING' = ANY(e.tipos)
  AND (coalesce(trim(e.csp), '') = '' OR coalesce(trim(e."nombreSag"), '') = '')
ORDER BY e."empresaId", e.codigo;

-- Normaliza el RUT de las entidades chilenas a la forma canónica (2026-12-17):
-- sin puntos ni espacios, K mayúscula, sin ceros a la izquierda ("10.870.659-7"
-- → "10870659-7"). Requiere la migración 20261217130000_productor_packings
-- desplegada (no depende de ella, pero va con el mismo cambio).
--
-- ANTES: ejecutar QA/diagnostico_rut_y_productor_packing.sql (consulta 2). Si
-- hay duplicados entre entidades que no son Packing, resolverlos primero: este
-- script NO se detiene ante duplicados (la unicidad la valida la aplicación).
--
-- Solo con orden expresa. Transacción: revisar el conteo y hacer COMMIT o ROLLBACK.
BEGIN;

UPDATE entidades e
SET identificador = regexp_replace(upper(regexp_replace(e.identificador, '[.[:space:]]', '', 'g')), '^0+(?=[0-9])', ''),
    "actualizadoEn" = now(),
    "actualizadoPor" = 'script:normalizar_rut_entidades'
FROM paises p
WHERE p.id = e."paisId"
  AND p."esPaisNacional" = true
  AND e."eliminadoEn" IS NULL
  AND e.identificador IS NOT NULL
  AND e.identificador <> regexp_replace(upper(regexp_replace(e.identificador, '[.[:space:]]', '', 'g')), '^0+(?=[0-9])', '');

-- Revisar "UPDATE n" y luego:
-- COMMIT;   -- o ROLLBACK;

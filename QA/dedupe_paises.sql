-- ============================================================================
-- Dedupe de Países duplicados (2026-11-04)
-- Regla: cuando un país aparece dos veces (misma descripción), se ELIMINA el que
-- tiene código de más de 3 caracteres (ej. "HONDURAS") y se CONSERVA el de código
-- ISO de 3 o menos (ej. "HND").
--
-- OJO: `paises` es geografía GLOBAL — NO tiene empresaId. El dedup es por
-- descripción a nivel global.
--
-- Se usa SOFT-DELETE (eliminadoEn) — igual que el sistema: las Facturas/Embarques/
-- Direcciones que apunten al país eliminado siguen válidas (la fila no se borra).
-- Solo se anula un país >3 chars cuando EXISTE su gemelo <=3 (los que no tienen
-- gemelo, como "ISLAS GUADALOUPE", quedan intactos).
-- ============================================================================

-- 1) PREVIEW — qué se va a anular y qué queda. Revisa esto ANTES de ejecutar el paso 3.
SELECT dup.id                AS id_a_eliminar,
       dup.codigo            AS codigo_a_eliminar,
       dup.descripcion,
       keep.codigo           AS codigo_que_queda,
       keep.id               AS id_que_queda
FROM paises dup
JOIN paises keep
  ON keep."eliminadoEn" IS NULL
 AND char_length(keep.codigo) <= 3
 AND upper(trim(keep.descripcion)) = upper(trim(dup.descripcion))
 AND keep.id <> dup.id
WHERE dup."eliminadoEn" IS NULL
  AND char_length(dup.codigo) > 3
ORDER BY dup.descripcion;

-- 2) OPCIONAL — traspasar al que queda la Descripción Extranjera y el Código SII
--    (Aduana) del duplicado, si al que queda le faltan (en la captura, el de código
--    largo trae "Desc. Extranjera" y el ISO no). Ejecuta esto ANTES del paso 3 si
--    quieres no perder esos datos.
UPDATE paises keep
SET "descripcionExtranjera" = COALESCE(keep."descripcionExtranjera", dup."descripcionExtranjera"),
    "codigoAduana"          = COALESCE(keep."codigoAduana", dup."codigoAduana")
FROM paises dup
WHERE dup."eliminadoEn" IS NULL
  AND char_length(dup.codigo) > 3
  AND char_length(keep.codigo) <= 3
  AND upper(trim(keep.descripcion)) = upper(trim(dup.descripcion))
  AND keep.id <> dup.id;

-- 3) ANULAR (soft-delete) los duplicados de código largo.
UPDATE paises dup
SET "eliminadoEn" = now(),
    "eliminadoPor" = 'dedupe-paises'
FROM paises keep
WHERE keep."eliminadoEn" IS NULL
  AND char_length(keep.codigo) <= 3
  AND upper(trim(keep.descripcion)) = upper(trim(dup.descripcion))
  AND keep.id <> dup.id
  AND dup."eliminadoEn" IS NULL
  AND char_length(dup.codigo) > 3;

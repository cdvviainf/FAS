-- Prefijo de empresa en el N° de Embarque (2026-12-15)
--   AGDRY        → AGD-MA0000
--   AGROSAN LLC  → LLC-MA0000
--
-- El N° de Embarque (embarques."numeroInstructivo") se arma con el prefijo de
-- Configuración → Prefijos de Código (modelo 'embarque', por Tipo de Embarque y
-- POR EMPRESA) + correlativo. Este script:
--   1. Antepone 'AGD-' / 'LLC-' al prefijo configurado de cada Tipo de Embarque
--      de esas empresas (MA → AGD-MA). Desde ahí los Embarques nuevos nacen así.
--   2. Renombra los Embarques existentes de esas empresas (incluidos los
--      eliminados: el correlativo los considera para no repetir números), y
--      continúa la numeración: el siguiente de AGDry será AGD-MA{max+1}.
--   3. Renombra los Instructivos por planta ("{N° Embarque}-{n}").
--
-- NO se tocan: la referencia ya enviada a AGL360 (solicitudes_reserva."referenciaFas"
-- queda guardada tal cual y el webhook la busca por ese valor) ni los textos
-- históricos ya impresos (PDF emitidos, glosas de DTE timbrados).
--
-- Requiere desplegar antes el fix del webhook AGL360 (REGEX_REFERENCIA_FAS
-- acepta N° de Embarque con letras/guion) — si no, las reservas NUEVAS de
-- estas empresas no reciben la confirmación de AGL360.
--
-- Idempotente: solo cambia lo que aún no tiene el prefijo.
-- Uso: correr la sección 1 (vista previa); si está OK, la sección 2 completa.

-- ═══════════════════════ 1. VISTA PREVIA (solo lectura) ═══════════════════════
WITH emp AS (
  SELECT id, codigo, CASE codigo WHEN 'AGDRY' THEN 'AGD-' WHEN 'AGROSAN LLC' THEN 'LLC-' END AS pre
  FROM empresas WHERE codigo IN ('AGDRY', 'AGROSAN LLC')
)
SELECT 'prefijo' AS que, e.codigo AS empresa, p.prefijo AS actual, e.pre || p.prefijo AS nuevo
FROM prefijos_codigo p JOIN emp e ON e.id = p."empresaId"
WHERE p.modelo = 'embarque' AND p."eliminadoEn" IS NULL AND p.prefijo NOT LIKE e.pre || '%'
UNION ALL
SELECT 'embarque' || CASE WHEN x."eliminadoEn" IS NOT NULL THEN ' (eliminado)' ELSE '' END, e.codigo, x."numeroInstructivo", e.pre || x."numeroInstructivo"
FROM embarques x JOIN emp e ON e.id = x."empresaId"
WHERE x."numeroInstructivo" NOT LIKE e.pre || '%'
UNION ALL
SELECT 'instructivo planta', e.codigo, h.codigo, e.pre || h.codigo
FROM instructivos_hijos h JOIN emp e ON e.id = h."empresaId"
WHERE h.codigo NOT LIKE e.pre || '%'
ORDER BY 1, 2, 3;

-- ═══════════════════════════════ 2. APLICAR ═══════════════════════════════════
BEGIN;

CREATE TEMP TABLE _emp ON COMMIT DROP AS
SELECT id, CASE codigo WHEN 'AGDRY' THEN 'AGD-' WHEN 'AGROSAN LLC' THEN 'LLC-' END AS pre
FROM empresas WHERE codigo IN ('AGDRY', 'AGROSAN LLC');

UPDATE prefijos_codigo p
SET prefijo = e.pre || p.prefijo, "actualizadoEn" = now(), "actualizadoPor" = 'script-prefijo-embarques-2026-12-15'
FROM _emp e
WHERE e.id = p."empresaId" AND p.modelo = 'embarque' AND p."eliminadoEn" IS NULL
  AND p.prefijo NOT LIKE e.pre || '%';

UPDATE embarques x
SET "numeroInstructivo" = e.pre || x."numeroInstructivo"
FROM _emp e
WHERE e.id = x."empresaId" AND x."numeroInstructivo" NOT LIKE e.pre || '%';

UPDATE instructivos_hijos h
SET codigo = e.pre || h.codigo
FROM _emp e
WHERE e.id = h."empresaId" AND h.codigo NOT LIKE e.pre || '%';

-- Control: debe devolver 0 filas.
SELECT x.id, x."numeroInstructivo"
FROM embarques x JOIN _emp e ON e.id = x."empresaId"
WHERE x."numeroInstructivo" NOT LIKE e.pre || '%';

COMMIT;

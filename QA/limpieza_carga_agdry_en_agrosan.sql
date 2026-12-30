-- ============================================================================
-- LIMPIEZA: carga masiva de AGDRY que se escribió por error en AGROSAN
-- ----------------------------------------------------------------------------
-- Contexto: se cargó el archivo de maestros de AGDRY estando activa la empresa
-- AGROSAN. Resultado: AGDRY quedó vacío y AGROSAN tiene su data + la de AGDRY.
-- Este script BORRA de AGROSAN solo lo que se insertó en esa carga, acotando a la
-- VENTANA EXACTA DE LA RÁFAGA de carga: 2026-11-03 18:47:30 .. 18:48:10. La carga
-- metió ~300 filas en segundos (77 puertos a las 18:47:43-45), así que ese bloque
-- de segundos aísla la carga y NO toca la actividad propia de Agrosan de otras
-- horas (ej. artículo 261 SER001 a las 13:45, o la solicitud de las 18:57).
-- `paises` es GLOBAL (sin empresaId) y se acota solo por creadoEn.
--
-- ⚠️  ANTES DE EJECUTAR:
--   1) Ventana fija a la ráfaga: BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'.
--      Si el BLOQUE A muestra conteos MAYORES a lo esperado, estréchala (la ráfaga
--      de puertos fue 18:47:43-45; puedes bajar a 18:47:40 .. 18:47:50).
--   2) Corre PRIMERO el BLOQUE A (diagnóstico). Los conteos deben dar EXACTO lo
--      cargado: paises 42, especies 15, etiquetas 3, grupos_variedad 15,
--      variedades ~24-29, categorias 34, calibres 41, mercados 8, puertos 77,
--      entidades 35, predios 3, articulos 1. La consulta A.2 lista los maestros
--      cargados que YA están referenciados por documentos de Agrosan (enganches).
--   3) El BLOQUE B va en una TRANSACCIÓN. La parte de mercados SALTA los que estén
--      referenciados por una solicitud (ej. mercado 46 ← solicitud SI-...-0011 de
--      las 18:57) para no romper la FK; esos quedan listados para resolver aparte
--      (ver BLOQUE C). Revisa la verificación y recién ahí COMMIT (o ROLLBACK).
--
-- Nota: los correlativos de prefijos_codigo avanzaron con la carga; no se
-- revierten (quedan huecos inofensivos en la numeración).
-- ============================================================================


-- ████████████████████████████  BLOQUE A — DIAGNÓSTICO (solo SELECT) ████████████████████████████
-- Ejecuta esto primero. No modifica nada.

WITH agr AS (SELECT id FROM empresas WHERE codigo = 'AGROSAN')
SELECT 'paises (GLOBAL)'   AS tabla, count(*) AS filas, min("creadoEn") AS primera, max("creadoEn") AS ultima
  FROM paises WHERE "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'especies',        count(*), min("creadoEn"), max("creadoEn") FROM especies        WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'etiquetas',       count(*), min("creadoEn"), max("creadoEn") FROM etiquetas       WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'grupos_variedad', count(*), min("creadoEn"), max("creadoEn") FROM grupos_variedad WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'variedades',      count(*), min("creadoEn"), max("creadoEn") FROM variedades      WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'categorias',      count(*), min("creadoEn"), max("creadoEn") FROM categorias      WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'calibres',        count(*), min("creadoEn"), max("creadoEn") FROM calibres        WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'mercados',        count(*), min("creadoEn"), max("creadoEn") FROM mercados        WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'puertos',         count(*), min("creadoEn"), max("creadoEn") FROM puertos         WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'mercado_paises',  count(*), min("creadoEn"), max("creadoEn") FROM mercado_paises  WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'entidades',       count(*), min("creadoEn"), max("creadoEn") FROM entidades       WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'predios',         count(*), min("creadoEn"), max("creadoEn") FROM predios         WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'articulos',       count(*), min("creadoEn"), max("creadoEn") FROM articulos       WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'recetas',         count(*), min("creadoEn"), max("creadoEn") FROM recetas         WHERE "empresaId" = (SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
ORDER BY tabla;

-- A.2) ENGANCHES: mercados cargados que YA están referenciados por una Solicitud
-- de Inspección real de Agrosan (como el mercado 46 ← SI-2025-2026-0011, 18:57).
-- Estos NO se pueden borrar sin resolver primero la solicitud (ver BLOQUE C).
-- Confirma de paso que son continentes (AGDRY), no países (Agrosan).
WITH agr AS (SELECT id FROM empresas WHERE codigo = 'AGROSAN')
SELECT m.id AS mercado_id, m.codigo, m.descripcion, m."creadoEn",
       s.id AS solicitud_id, s.codigo AS solicitud_codigo, s.estado
  FROM mercados m
  JOIN solicitudes_inspeccion s ON s."mercadoId" = m.id AND s."empresaId" = m."empresaId"
 WHERE m."empresaId" = (SELECT id FROM agr)
   AND m."creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
 ORDER BY m.id;


-- ████████████████████████████  BLOQUE B — LIMPIEZA (DELETE en transacción) ████████████████████████████
-- Revisa el BLOQUE A antes. Esto es borrado FÍSICO. Orden: hijos → padres.

BEGIN;

-- Resuelve el id de AGROSAN una sola vez.
-- (Si tu cliente SQL no soporta variables, reemplaza (SELECT id FROM empresas WHERE codigo='AGROSAN')
--  por el id numérico directamente.)

-- 1) Detalles de recetas (hijos de recetas cargadas)
DELETE FROM receta_detalles
 WHERE "recetaId" IN (SELECT id FROM recetas WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10');

-- 2) Recetas
DELETE FROM recetas
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 3) Contactos y direcciones de las entidades cargadas (hijos; se borran por padre)
DELETE FROM entidad_contactos
 WHERE "entidadId" IN (SELECT id FROM entidades WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10');
DELETE FROM entidad_direcciones
 WHERE "entidadId" IN (SELECT id FROM entidades WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10');

-- 4) Predios (hijos de entidades)
DELETE FROM predios
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 5) Artículos (referencian etiquetas y especies)
DELETE FROM articulos
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 6) Variedades, calibres, categorías, grupos de variedad (referencian especies / grupos)
DELETE FROM variedades
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';
DELETE FROM calibres
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';
DELETE FROM categorias
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';
DELETE FROM grupos_variedad
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 7) Puertos y mercado_paises (referencian paises / mercados)
DELETE FROM mercado_paises
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';
DELETE FROM puertos
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 8) Mercados — SALTA los que una Solicitud de Inspección real ya referencia
--    (ej. mercado 46). Esos quedan para el BLOQUE C (re-apuntar/anular la
--    solicitud y recién borrarlos). Si aparece otra FK sobre mercados, agrega esa
--    tabla al NOT IN de abajo con el mismo patrón.
DELETE FROM mercados
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN')
   AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
   AND id NOT IN (SELECT "mercadoId" FROM solicitudes_inspeccion WHERE "mercadoId" IS NOT NULL);

-- 9) Etiquetas (ya sin artículos que las referencien)
DELETE FROM etiquetas
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 10) Especies (ya sin variedades/calibres/categorías/grupos/artículos que las referencien)
DELETE FROM especies
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 11) Entidades (ya sin predios/direcciones/contactos)
DELETE FROM entidades
 WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN') AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- 12) Países (GLOBAL — ya sin entidades/puertos cargados que los referencien)
DELETE FROM paises
 WHERE "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- Verificación post-borrado. Debe dar 0 en TODAS, salvo 'mercados', que puede
-- quedar en >0 = los mercados cargados que una solicitud real aún referencia
-- (se saltaron a propósito; se resuelven en el BLOQUE C).
WITH agr AS (SELECT id FROM empresas WHERE codigo='AGROSAN')
SELECT 'paises' AS tabla, count(*) FROM paises WHERE "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'especies',   count(*) FROM especies   WHERE "empresaId"=(SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'variedades', count(*) FROM variedades WHERE "empresaId"=(SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'entidades',  count(*) FROM entidades  WHERE "empresaId"=(SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'articulos',  count(*) FROM articulos  WHERE "empresaId"=(SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'puertos',    count(*) FROM puertos    WHERE "empresaId"=(SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10'
UNION ALL SELECT 'mercados (quedan = enganchados)', count(*) FROM mercados WHERE "empresaId"=(SELECT id FROM agr) AND "creadoEn" BETWEEN '2026-11-03 18:47:30' AND '2026-11-03 18:48:10';

-- Si todo cuadra (0 salvo los mercados enganchados conocidos):
--   COMMIT;
-- Si algo no cuadra o aparece una FK inesperada:
--   ROLLBACK;


-- ████████████████████████████  BLOQUE C — MERCADOS ENGANCHADOS (manual) ████████████████████████████
-- Para cada mercado cargado que una Solicitud de Inspección real ya usa (lo lista
-- A.2 / la verificación de arriba). Hay que decidir por solicitud:
--
--   OPCIÓN 1 — Re-apuntar la solicitud a un mercado CORRECTO de Agrosan y borrar
--   el mercado cargado. Reemplaza <ID_MERCADO_AGROSAN> por el mercado real que
--   corresponda (de los PAÍSES propios de Agrosan) y <ID_MERCADO_CARGADO> por el
--   cargado (ej. 46):
--
--     UPDATE solicitudes_inspeccion
--        SET "mercadoId" = <ID_MERCADO_AGROSAN>
--      WHERE "empresaId" = (SELECT id FROM empresas WHERE codigo='AGROSAN')
--        AND "mercadoId" = <ID_MERCADO_CARGADO>;
--     DELETE FROM mercados WHERE id = <ID_MERCADO_CARGADO>;
--
--   OPCIÓN 2 — Si esa solicitud es de prueba y se puede anular (soft delete),
--   anúlala primero y luego borra el mercado:
--
--     UPDATE solicitudes_inspeccion SET "eliminadoEn" = now()
--      WHERE id = <ID_SOLICITUD>;
--     DELETE FROM mercados WHERE id = <ID_MERCADO_CARGADO>;
--
-- (Haz esto dentro de una transacción también, y revisa antes de COMMIT.)

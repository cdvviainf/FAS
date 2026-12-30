-- ============================================================================
-- Cambio de Productor: OC-2026-0045, OC-2026-0047 y OC-2026-0056
--   Export Trade SPA  →  Los Hornos            (2026-12-30)
--
-- Las OC ya tienen Recepciones y parte de sus pallets están despachados. El
-- productor vive en varios lugares; este script corrige los que dependen de la
-- OC, en una sola transacción:
--   1) ordenes_compra.entidadProductorId          (la OC)
--   2) pallets.productorId                        (pallets de sus Recepciones,
--                                                  incluidos los despachados)
--   3) pallet_lineas.predioId                     (CSG: el predio debe ser del
--                                                  productor del pallet → se
--                                                  reapunta al predio de Los
--                                                  Hornos con el MISMO código CSG)
-- La Recepción no guarda productor (lo toma de la OC).
--
-- NO toca (se revisan en el PASO 1 y se deciden aparte):
--   - Solicitudes de Inspección / Instructivos de Embalaje vinculados a la OC
--     (son documentos del productor; ver bloque OPCIONAL al final).
--   - Emisor de la Guía del pallet (pallets.emisorGuiaId), si es Export Trade
--     (ver bloque OPCIONAL).
--   - Solicitudes de Pago / Cuenta Corriente: si existen sobre estas OC, el
--     script SE DETIENE (los movimientos de cuenta corriente ya están en la
--     cuenta de Export Trade y requieren un tratamiento contable aparte).
--   - Documentos ya emitidos (PDF de OC, Packing List, Guías): son históricos;
--     al regenerarlos saldrán con Los Hornos.
--
-- USO (pgAdmin, Query Tool sobre fas_db):
--   PASO 1 (solo lectura) → revisar.
--   PASO 2 termina en ROLLBACK; cambiar a COMMIT cuando los NOTICE (pestaña
--   Messages) y la verificación sean los esperados.
-- Soft delete: no se borra nada.
-- ============================================================================

-- ─── PASO 1: diagnóstico (solo lectura) ─────────────────────────────────────

-- 1.a Las OC, su empresa y su productor actual.
SELECT oc.id, oc.numero, oc.estado, emp."razonSocial" AS empresa,
       ent.codigo AS productor_codigo, ent.descripcion AS productor, ent."razonSocial"
  FROM ordenes_compra oc
  JOIN empresas  emp ON emp.id = oc."empresaId"
  JOIN entidades ent ON ent."empresaId" = oc."empresaId" AND ent.id = oc."entidadProductorId"
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056')
   AND oc."eliminadoEn" IS NULL
 ORDER BY oc.numero;

-- 1.b Candidatos a "Los Hornos" (debe salir UNO, activo y con tipo PRODUCTOR,
--     en la misma empresa de las OC).
SELECT e.id, e."empresaId", e.codigo, e.descripcion, e."razonSocial", e.activo, e.tipos
  FROM entidades e
 WHERE e."eliminadoEn" IS NULL
   AND (e.descripcion ILIKE '%hornos%' OR e."razonSocial" ILIKE '%hornos%');

-- 1.c Recepciones y pallets afectados (despachados = con Embarque).
SELECT oc.numero, r.numero AS recepcion, r.estado AS recepcion_estado,
       count(p.id)                                   AS pallets,
       count(p.id) FILTER (WHERE p."embarqueId" IS NOT NULL) AS pallets_en_embarque,
       count(p.id) FILTER (WHERE p."productorId" <> oc."entidadProductorId") AS pallets_con_otro_productor
  FROM ordenes_compra oc
  JOIN recepciones r ON r."ordenCompraId" = oc.id AND r."eliminadoEn" IS NULL
  LEFT JOIN pallets p ON p."recepcionId" = r.id AND p."eliminadoEn" IS NULL
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL
 GROUP BY oc.numero, r.numero, r.estado
 ORDER BY oc.numero, r.numero;

-- 1.d CSG usados por esos pallets y su equivalente en Los Hornos (mismo código
--     CSG). Si "predio_los_hornos" sale vacío, el PASO 2 se detiene: hay que
--     crear ese CSG en Los Hornos (Productores → Predios) o definir otro.
SELECT pr.codigo AS predio, pr."codigoCsg", pr."nombreCsg", dueno.descripcion AS dueno_actual,
       count(*) AS lineas,
       (SELECT string_agg(lh.codigo || ' / ' || COALESCE(lh."codigoCsg", '—'), ', ')
          FROM predios lh
          JOIN entidades h ON h."empresaId" = lh."empresaId" AND h.id = lh."entidadId"
         WHERE lh."eliminadoEn" IS NULL AND lh."empresaId" = pr."empresaId"
           AND (h.descripcion ILIKE '%hornos%' OR h."razonSocial" ILIKE '%hornos%')
           AND lh."codigoCsg" = pr."codigoCsg") AS predio_los_hornos
  FROM ordenes_compra oc
  JOIN recepciones   r  ON r."ordenCompraId" = oc.id AND r."eliminadoEn" IS NULL
  JOIN pallets       p  ON p."recepcionId" = r.id AND p."eliminadoEn" IS NULL
  JOIN pallet_lineas pl ON pl."palletId" = p.id AND pl."eliminadoEn" IS NULL
  JOIN predios       pr ON pr.id = pl."predioId"
  JOIN entidades  dueno ON dueno."empresaId" = pr."empresaId" AND dueno.id = pr."entidadId"
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL
 GROUP BY pr.id, pr.codigo, pr."codigoCsg", pr."nombreCsg", dueno.descripcion, pr."empresaId";

-- 1.e Emisor de la Guía de los pallets (si es Export Trade, ver OPCIONAL B).
SELECT oc.numero, eg.descripcion AS emisor_guia, count(*) AS pallets
  FROM ordenes_compra oc
  JOIN recepciones r ON r."ordenCompraId" = oc.id AND r."eliminadoEn" IS NULL
  JOIN pallets     p ON p."recepcionId" = r.id AND p."eliminadoEn" IS NULL
  LEFT JOIN entidades eg ON eg."empresaId" = p."empresaId" AND eg.id = p."emisorGuiaId"
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL
 GROUP BY oc.numero, eg.descripcion
 ORDER BY oc.numero;

-- 1.f Solicitudes de Inspección e Instructivos de Embalaje vinculados (ver OPCIONAL A).
SELECT oc.numero, 'Solicitud de Inspección' AS documento, si.codigo AS numero_doc, e.descripcion AS productor_doc
  FROM ordenes_compra oc
  JOIN oc_solicitudes_inspeccion x ON x."ordenCompraId" = oc.id
  JOIN solicitudes_inspeccion si ON si.id = x."solicitudInspeccionId" AND si."eliminadoEn" IS NULL
  LEFT JOIN entidades e ON e."empresaId" = si."empresaId" AND e.id = si."entidadProductorId"
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL
UNION ALL
SELECT oc.numero, 'Instructivo de Embalaje', ie.numero::text, e.descripcion
  FROM ordenes_compra oc
  JOIN oc_instructivos_embalaje x ON x."ordenCompraId" = oc.id
  JOIN instructivos_embalaje ie ON ie.id = x."instructivoId" AND ie."eliminadoEn" IS NULL
  LEFT JOIN entidades e ON e."empresaId" = ie."empresaId" AND e.id = ie."entidadProductorId"
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL;

-- 1.g Solicitudes de Pago sobre estas OC (si sale algo, el PASO 2 se detiene).
SELECT oc.numero, sp.numero AS solicitud_pago, sp.estado, spl."montoSolicitado", spl."movimientoCcId"
  FROM ordenes_compra oc
  JOIN solicitud_pago_lineas spl ON spl."ordenCompraId" = oc.id
  JOIN solicitudes_pago sp ON sp.id = spl."solicitudPagoId"
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL
   AND sp."anuladoEn" IS NULL;

-- ─── PASO 2: cambio (transaccional) ─────────────────────────────────────────
BEGIN;

DO $$
DECLARE
    v_empresa   int;
    v_export    int;
    v_hornos    int;
    v_n         int;
    v_sin_csg   text;
BEGIN
    -- Las 3 OC deben existir, ser de UNA empresa y tener hoy a Export Trade.
    SELECT count(*), min(oc."empresaId"), min(oc."entidadProductorId")
      INTO v_n, v_empresa, v_export
      FROM ordenes_compra oc
      JOIN entidades e ON e."empresaId" = oc."empresaId" AND e.id = oc."entidadProductorId"
     WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056')
       AND oc."eliminadoEn" IS NULL
       AND (e.descripcion ILIKE '%export trade%' OR e."razonSocial" ILIKE '%export trade%');
    IF v_n <> 3 THEN
        RAISE EXCEPTION 'Se esperaban 3 OC con productor Export Trade y hay %. Revisar el PASO 1.a', v_n;
    END IF;
    IF (SELECT count(DISTINCT oc."entidadProductorId") FROM ordenes_compra oc
         WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL
           AND oc."empresaId" = v_empresa) <> 1 THEN
        RAISE EXCEPTION 'Las OC no comparten el mismo productor/empresa. Revisar el PASO 1.a';
    END IF;

    -- Los Hornos: uno solo, activo, PRODUCTOR, en la misma empresa.
    SELECT count(*), min(e.id) INTO v_n, v_hornos
      FROM entidades e
     WHERE e."empresaId" = v_empresa AND e."eliminadoEn" IS NULL AND e.activo
       AND 'PRODUCTOR' = ANY (e.tipos::text[])
       AND (e.descripcion ILIKE '%hornos%' OR e."razonSocial" ILIKE '%hornos%');
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'Se esperaba 1 productor activo "Los Hornos" en la empresa % y hay %. Revisar el PASO 1.b', v_empresa, v_n;
    END IF;

    -- Sin Solicitudes de Pago vigentes sobre estas OC.
    IF EXISTS (SELECT 1 FROM solicitud_pago_lineas spl
                 JOIN solicitudes_pago sp ON sp.id = spl."solicitudPagoId" AND sp."anuladoEn" IS NULL
                 JOIN ordenes_compra oc ON oc.id = spl."ordenCompraId"
                WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."empresaId" = v_empresa) THEN
        RAISE EXCEPTION 'Hay Solicitudes de Pago sobre estas OC (PASO 1.g): requieren tratamiento aparte de la Cuenta Corriente';
    END IF;

    -- Tabla de trabajo: pallets de las Recepciones de las OC.
    CREATE TEMP TABLE _pallets ON COMMIT DROP AS
    SELECT p.id
      FROM ordenes_compra oc
      JOIN recepciones r ON r."ordenCompraId" = oc.id AND r."eliminadoEn" IS NULL
      JOIN pallets     p ON p."recepcionId" = r.id AND p."eliminadoEn" IS NULL
     WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056')
       AND oc."empresaId" = v_empresa AND oc."eliminadoEn" IS NULL;

    -- CSG: cada predio de Export Trade usado debe tener su par en Los Hornos.
    CREATE TEMP TABLE _predio_map ON COMMIT DROP AS
    SELECT DISTINCT pr.id AS predio_viejo,
           (SELECT lh.id FROM predios lh
             WHERE lh."empresaId" = v_empresa AND lh."entidadId" = v_hornos AND lh."eliminadoEn" IS NULL
               AND lh."codigoCsg" = pr."codigoCsg"
             ORDER BY lh.id LIMIT 1) AS predio_nuevo,
           pr."codigoCsg"
      FROM pallet_lineas pl
      JOIN predios pr ON pr.id = pl."predioId"
     WHERE pl."palletId" IN (SELECT id FROM _pallets) AND pl."eliminadoEn" IS NULL
       AND pr."entidadId" <> v_hornos;
    SELECT string_agg(COALESCE("codigoCsg", '(sin código CSG)'), ', ') INTO v_sin_csg
      FROM _predio_map WHERE predio_nuevo IS NULL;
    IF v_sin_csg IS NOT NULL THEN
        RAISE EXCEPTION 'Los Hornos no tiene estos CSG: %. Crearlos en Productores → Predios (o definir el reemplazo) y volver a ejecutar', v_sin_csg;
    END IF;

    -- 1) OC
    UPDATE ordenes_compra
       SET "entidadProductorId" = v_hornos, "actualizadoEn" = now(), "actualizadoPor" = 'soporte-bd 2026-12-30'
     WHERE numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056')
       AND "empresaId" = v_empresa AND "eliminadoEn" IS NULL AND "entidadProductorId" = v_export;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'OC actualizadas: % (esperado 3)', v_n;

    -- 2) Pallets
    UPDATE pallets SET "productorId" = v_hornos
     WHERE id IN (SELECT id FROM _pallets) AND "productorId" = v_export;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'Pallets actualizados: %', v_n;

    -- 3) CSG de las líneas
    UPDATE pallet_lineas pl SET "predioId" = m.predio_nuevo
      FROM _predio_map m
     WHERE pl."predioId" = m.predio_viejo
       AND pl."palletId" IN (SELECT id FROM _pallets) AND pl."eliminadoEn" IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'Líneas de pallet con CSG reapuntado: %', v_n;

    -- ── OPCIONAL A: Solicitudes de Inspección / Instructivos de la OC ──────
    -- Descomentar si también eran de Los Hornos (PASO 1.f).
    -- UPDATE solicitudes_inspeccion SET "entidadProductorId" = v_hornos
    --  WHERE "entidadProductorId" = v_export AND id IN (
    --        SELECT x."solicitudInspeccionId" FROM oc_solicitudes_inspeccion x
    --          JOIN ordenes_compra oc ON oc.id = x."ordenCompraId"
    --         WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."empresaId" = v_empresa);
    -- UPDATE instructivos_embalaje SET "entidadProductorId" = v_hornos
    --  WHERE "entidadProductorId" = v_export AND id IN (
    --        SELECT x."instructivoId" FROM oc_instructivos_embalaje x
    --          JOIN ordenes_compra oc ON oc.id = x."ordenCompraId"
    --         WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."empresaId" = v_empresa);

    -- ── OPCIONAL B: Emisor de la Guía = Export Trade → Los Hornos ──────────
    -- Descomentar solo si la guía la emitió realmente Los Hornos (PASO 1.e).
    -- UPDATE pallets SET "emisorGuiaId" = v_hornos
    --  WHERE id IN (SELECT id FROM _pallets) AND "emisorGuiaId" = v_export;
END $$;

-- Verificación: productor de las OC y de sus pallets después del cambio.
SELECT oc.numero, eo.descripcion AS productor_oc, ep.descripcion AS productor_pallet,
       count(p.id) AS pallets, count(p.id) FILTER (WHERE p."embarqueId" IS NOT NULL) AS en_embarque
  FROM ordenes_compra oc
  JOIN entidades eo ON eo."empresaId" = oc."empresaId" AND eo.id = oc."entidadProductorId"
  JOIN recepciones r ON r."ordenCompraId" = oc.id AND r."eliminadoEn" IS NULL
  JOIN pallets p ON p."recepcionId" = r.id AND p."eliminadoEn" IS NULL
  JOIN entidades ep ON ep."empresaId" = p."empresaId" AND ep.id = p."productorId"
 WHERE oc.numero IN ('OC-2026-0045', 'OC-2026-0047', 'OC-2026-0056') AND oc."eliminadoEn" IS NULL
 GROUP BY oc.numero, eo.descripcion, ep.descripcion
 ORDER BY oc.numero;

ROLLBACK;  -- cambiar a COMMIT cuando los NOTICE y la verificación sean los esperados

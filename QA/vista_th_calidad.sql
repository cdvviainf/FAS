-- View: public.th_calidad
-- 2026-11-30: vista de Solicitudes de Inspección para reportería.
--
-- Granularidad: UNA FILA POR LÍNEA de la solicitud (solicitud_inspeccion_lineas:
-- especie + embalaje + variedad), que es donde se registra el veredicto y los
-- defectos/mediciones del cierre. Categorías, calibres, países, defectos y
-- mediciones (varios por línea) van como texto separado por '; ' o ', '.
--
-- Defectos de calidad vs condición: se clasifican por el Grupo de Defecto
-- (mantenedor por empresa). Grupo cuya descripción empieza con "Condic" →
-- defectos_condicion; cualquier otro grupo → defectos_calidad.
-- Formato: "<Defecto>: <valor>%" (PORCENTAJE) o "<Defecto>: <valor>" (UNIDADES).
--
-- Indicadores de madurez: características del grupo MADUREZ (Firmeza, Brix...).
-- Las del grupo OTRAS (Temperatura...) van aparte en otras_mediciones.
-- Formato según modo: UNICO "<valor> <unidad>", RANGO "<desde>–<hasta> <unidad>",
-- MULTIPLE "<promedio> <unidad> (prom. N)", TEXTO el texto.
--
-- Cierres históricos (antes del cierre por línea, 2026-11-03) guardaron
-- defectos/mediciones sin línea (solicitudLineaId NULL): se muestran en todas
-- las líneas de su solicitud. Veredicto: el de la línea; si la línea no tiene,
-- el de la solicitud cuando está cerrada (APROBADA/RECHAZADA/OBJETADA).

DROP VIEW IF EXISTS public.th_calidad;

CREATE VIEW public.th_calidad
 AS
 WITH def AS (
         SELECT d."solicitudId",
            d."solicitudLineaId",
            gd.descripcion ILIKE 'condic%' AS es_condicion,
            def.descripcion || ': ' ||
                replace(trim_scale(d.valor)::text, '.', ',') ||
                CASE WHEN def."tipoMedida" = 'PORCENTAJE' THEN '%' ELSE '' END AS texto,
            gd.descripcion AS grupo,
            def.descripcion AS defecto
           FROM solicitud_inspeccion_defectos d
             JOIN grupos_defecto gd ON gd.id = d."grupoDefectoId"
             JOIN defectos def ON def.id = d."defectoId"
        ), mad AS (
         SELECT m."solicitudId",
            m."solicitudLineaId",
            c.grupo::text AS grupo,
            c.descripcion || ': ' ||
                CASE
                    WHEN c."tipoDato" = 'TEXTO' THEN COALESCE(m."valorTexto", '')
                    WHEN c."modoValor" = 'RANGO' THEN
                        replace(trim_scale(m."valorNumerico")::text, '.', ',') || '–' ||
                        replace(trim_scale(m."valorNumericoHasta")::text, '.', ',')
                    WHEN c."modoValor" = 'MULTIPLE' THEN
                        replace(trim_scale(m."valorNumerico")::text, '.', ',')
                    ELSE replace(trim_scale(m."valorNumerico")::text, '.', ',')
                END ||
                CASE WHEN c."tipoDato" <> 'TEXTO' AND um.codigo IS NOT NULL THEN ' ' || um.codigo ELSE '' END ||
                CASE WHEN c."modoValor" = 'MULTIPLE' AND c."tipoDato" <> 'TEXTO'
                     THEN ' (prom. ' || COALESCE(cardinality(m.valores), 0) || ')' ELSE '' END AS texto,
            c.descripcion AS caracteristica
           FROM solicitud_inspeccion_madurez m
             JOIN caracteristicas_madurez c ON c.id = m."caracteristicaId"
             LEFT JOIN unidades_medida um ON um."empresaId" = c."empresaId" AND um.id = c."unidadId"
        )
 SELECT s."empresaId" AS empresa_id,
    emp."razonSocial" AS desc_empresa,
    temp.descripcion AS desc_temporada,
    s.codigo AS numero_solicitud,
    s."creadoEn" AS fecha_solicitud,
    s."fechaHora" AS fecha_visita,
    s."fechaCierre" AS fecha_cierre,
    s.estado::text AS estado_solicitud,
    prod.codigo AS productor_codigo,
    prod.identificador AS productor_rut,
    COALESCE(prod."razonSocial", prod.descripcion) AS productor_razon_social,
    CASE s."tipoInspeccion"
        WHEN 'PRODUCTO_TERMINADO' THEN 'Producto Terminado'
        WHEN 'PROCESO' THEN 'Proceso'
    END AS tipo_inspeccion,
    COALESCE(plt."razonSocial", plt.descripcion) AS desc_planta,
    dir.direccion AS direccion_visita,
    com.descripcion AS comuna_visita,
    mer.descripcion AS desc_mercado,
    ( SELECT string_agg(pa.descripcion, ', ' ORDER BY pa.descripcion)
           FROM solicitud_inspeccion_paises sp
             JOIN paises pa ON pa.id = sp."paisId"
          WHERE sp."solicitudId" = s.id) AS desc_paises,
    COALESCE(cli."razonSocial", cli.descripcion) AS desc_cliente,
    esp.descripcion AS desc_especie,
    var.descripcion AS desc_variedad,
    art.descripcion AS desc_embalaje,
    ( SELECT string_agg(cal.descripcion, ', ' ORDER BY cal.orden, cal.descripcion)
           FROM solicitud_inspeccion_linea_calibres lc
             JOIN calibres cal ON cal.id = lc."calibreId"
          WHERE lc."lineaId" = l.id) AS desc_calibres,
    ( SELECT string_agg(cat.descripcion, ', ' ORDER BY cat.descripcion)
           FROM solicitud_inspeccion_linea_categorias lca
             JOIN categorias cat ON cat.id = lca."categoriaId"
          WHERE lca."lineaId" = l.id) AS desc_categorias,
    l."cantidadPallets" AS cantidad_pallets,
    ( SELECT string_agg(d.texto, '; ' ORDER BY d.grupo, d.defecto)
           FROM def d
          WHERE d."solicitudId" = s.id AND NOT d.es_condicion
            AND (d."solicitudLineaId" = l.id OR d."solicitudLineaId" IS NULL)) AS defectos_calidad,
    ( SELECT string_agg(d.texto, '; ' ORDER BY d.grupo, d.defecto)
           FROM def d
          WHERE d."solicitudId" = s.id AND d.es_condicion
            AND (d."solicitudLineaId" = l.id OR d."solicitudLineaId" IS NULL)) AS defectos_condicion,
    ( SELECT string_agg(m.texto, '; ' ORDER BY m.caracteristica)
           FROM mad m
          WHERE m."solicitudId" = s.id AND m.grupo = 'MADUREZ'
            AND (m."solicitudLineaId" = l.id OR m."solicitudLineaId" IS NULL)) AS indicadores_madurez,
    ( SELECT string_agg(m.texto, '; ' ORDER BY m.caracteristica)
           FROM mad m
          WHERE m."solicitudId" = s.id AND m.grupo <> 'MADUREZ'
            AND (m."solicitudLineaId" = l.id OR m."solicitudLineaId" IS NULL)) AS otras_mediciones,
    COALESCE(l."estadoCierre"::text,
        CASE WHEN s.estado::text IN ('APROBADA', 'RECHAZADA', 'OBJETADA') THEN s.estado::text END) AS veredicto,
    s."comentariosCierre" AS comentarios_inspector,
    s."servicioTercero" AS servicio_tercero
   FROM solicitudes_inspeccion s
     JOIN empresas emp ON emp.id = s."empresaId"
     JOIN temporadas temp ON temp."empresaId" = s."empresaId" AND temp.id = s."temporadaId"
     JOIN entidades prod ON prod."empresaId" = s."empresaId" AND prod.id = s."entidadProductorId"
     LEFT JOIN solicitud_inspeccion_lineas l ON l."solicitudId" = s.id
     LEFT JOIN especies esp ON esp.id = l."especieId"
     LEFT JOIN variedades var ON var.id = l."variedadId"
     LEFT JOIN articulos art ON art.id = l."articuloId"
     LEFT JOIN entidades plt ON plt."empresaId" = s."empresaId" AND plt.id = s."plantaId"
     LEFT JOIN entidad_direcciones dir ON dir.id = s."direccionId"
     LEFT JOIN comunas com ON com.id = dir."comunaId"
     LEFT JOIN mercados mer ON mer."empresaId" = s."empresaId" AND mer.id = s."mercadoId"
     LEFT JOIN entidades cli ON cli."empresaId" = s."empresaId" AND cli.id = s."clienteId"
  WHERE s."eliminadoEn" IS NULL
  ORDER BY s.codigo, l.id;

ALTER TABLE public.th_calidad
    OWNER TO fas_user;

GRANT SELECT ON TABLE public.th_calidad TO fas_data;
GRANT ALL ON TABLE public.th_calidad TO fas_user;

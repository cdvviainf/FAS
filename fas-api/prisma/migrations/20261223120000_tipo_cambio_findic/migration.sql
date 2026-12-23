-- findic.cl como fuente de tipo de cambio (2026-12-23): mindicador.cl dejó de
-- responder y la Factura Nacional caía al respaldo local (paridad de días
-- anteriores). Se agrega TC_FINDIC activa con prioridad 2 (antes que
-- mindicador, prioridad 3) en cada empresa. Sin cambios de schema.
INSERT INTO "integraciones" ("empresaId", "codigo", "descripcion", "url", "activo", "prioridad", "creadoEn", "creadoPor")
SELECT e."id", 'TC_FINDIC', 'Tipo de cambio — findic.cl (dólar/euro observado)', NULL, true, 2, CURRENT_TIMESTAMP, 'sistema'
FROM "empresas" e
WHERE e."eliminadoEn" IS NULL
ON CONFLICT ("empresaId", "codigo") DO NOTHING;

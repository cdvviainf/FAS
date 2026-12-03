-- Otros Indicadores (2026-12-03): los indicadores del grupo OTRAS (Temperatura…)
-- pasan a su propia pantalla y permiso, separados de "Indicadores de Madurez".
-- Misma tabla (caracteristicas_madurez, por columna grupo); sin cambio de datos.
-- Los perfiles heredan el nivel que hoy tienen en Indicadores de Madurez, así
-- nadie pierde acceso a lo que ya administraba ni a la captura en el cierre.
INSERT INTO "items_menu" ("codigo", "nombre", "grupo", "seccion", "ruta", "esAccion", "tipo", "orden")
VALUES
  ('CONFIG_OTROS_INDICADORES', 'Otros Indicadores', 'Configuración', 'Calidad', '/dashboard/configuracion/otros-indicadores', false, 'PANTALLA', 8426)
ON CONFLICT ("codigo") DO UPDATE SET
  "nombre" = EXCLUDED."nombre",
  "grupo" = EXCLUDED."grupo",
  "seccion" = EXCLUDED."seccion",
  "ruta" = EXCLUDED."ruta",
  "esAccion" = EXCLUDED."esAccion",
  "tipo" = EXCLUDED."tipo",
  "orden" = EXCLUDED."orden";

INSERT INTO "perfil_accesos" ("perfilId", "itemMenuId", "nivel")
SELECT pa."perfilId", destino."id", pa."nivel"
FROM "perfil_accesos" pa
JOIN "items_menu" origen ON origen."id" = pa."itemMenuId" AND origen."codigo" = 'CONFIG_CARACTERISTICAS_MADUREZ'
JOIN "items_menu" destino ON destino."codigo" = 'CONFIG_OTROS_INDICADORES'
ON CONFLICT ("perfilId", "itemMenuId") DO NOTHING;

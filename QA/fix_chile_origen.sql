-- Bug 2: el select "Puerto Embarque" (contexto=origen) sale vacío porque Chile
-- quedó con puedeSerOrigen=false tras recargar el catálogo de Países.
-- Marcar Chile como país de origen (codigo real = 'CHL').

UPDATE paises SET "puedeSerOrigen" = true WHERE codigo = 'CHL';

-- Verificación 1: Chile quedó como origen
SELECT codigo, descripcion, "puedeSerOrigen", "esPaisNacional" FROM paises WHERE codigo = 'CHL';

-- Verificación 2: ¿qué puertos quedarían disponibles como ORIGEN?
-- (deben existir puertos cuyo país tenga puedeSerOrigen=true; si Chile no tiene
--  puertos cargados, el select seguirá vacío aunque la marca esté puesta)
SELECT p.codigo, p.descripcion AS puerto, pa.descripcion AS pais, pa."puedeSerOrigen"
FROM puertos p JOIN paises pa ON pa.id = p."paisId"
WHERE p."eliminadoEn" IS NULL AND pa."puedeSerOrigen" = true
ORDER BY pa.descripcion, p.descripcion;

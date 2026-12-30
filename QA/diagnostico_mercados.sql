-- DIAGNÓSTICO: estado actual de Grupos de Mercado / Mercados / País
-- Correr en la BD de Coolify y pegar las 6 salidas. No modifica nada.

-- 1) Empresas (para saber a cuál pertenecen los grupos de la imagen)
SELECT id, codigo, nombre FROM empresas WHERE "eliminadoEn" IS NULL ORDER BY id;

-- 2) Grupos de Mercado actuales (incluye cuál es TODOS)
SELECT id, "empresaId", codigo, descripcion, bloqueado, "eliminadoEn"
FROM grupos_mercado
ORDER BY "empresaId", codigo;

-- 3) Mercados actuales y bajo qué grupo cuelgan
SELECT m.id, m."empresaId", m.codigo, m.descripcion,
       m."grupoMercadoId", g.descripcion AS grupo, m."eliminadoEn"
FROM mercados m
LEFT JOIN grupos_mercado g ON g.id = m."grupoMercadoId"
ORDER BY m."empresaId", g.descripcion, m.codigo;

-- 4) Asociaciones País ↔ Mercado existentes (cuántos países por mercado)
SELECT mp."empresaId", mp."mercadoId", m.descripcion AS mercado,
       count(*) AS paises,
       string_agg(p.descripcion, ', ' ORDER BY p.descripcion) AS lista_paises
FROM mercado_paises mp
JOIN mercados m ON m.id = mp."mercadoId"
JOIN paises  p ON p.id = mp."paisId"
GROUP BY mp."empresaId", mp."mercadoId", m.descripcion
ORDER BY mp."empresaId", m.descripcion;

-- 5) Catálogo de países (para construir las nuevas asociaciones)
SELECT id, codigo, descripcion FROM paises ORDER BY descripcion;

-- 6) ¿Hay datos operativos que referencien mercados? (bloquean borrado físico)
SELECT 'nota_venta'           AS tabla, count(*) FROM notas_venta                  WHERE "mercadoId" IS NOT NULL
UNION ALL SELECT 'orden_compra',        count(*) FROM ordenes_compra               WHERE "destinoMercadoId" IS NOT NULL
UNION ALL SELECT 'solicitud_inspeccion',count(*) FROM solicitudes_inspeccion       WHERE "mercadoId" IS NOT NULL
UNION ALL SELECT 'instructivo_detalle', count(*) FROM instructivo_embalaje_detalle WHERE "mercadoId" IS NOT NULL;

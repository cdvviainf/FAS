-- Diagnóstico (SOLO LECTURA, 2026-11-30): ¿por qué el Cierre Comercial en AGDry
-- quedó sin exportador? El exportador por defecto es la Entidad con tipo
-- EXPORTADORA de la empresa activa cuyo RUT (identificador) coincide con el RUT
-- de la empresa; como respaldo, con la misma razón social.

-- 1) RUT y razón social de las empresas.
SELECT id, "razonSocial", rut FROM empresas ORDER BY id;

-- 2) Entidades EXPORTADORA activas por empresa (¿existe la de AGDry y su RUT calza?).
SELECT e."empresaId", e.id, e.codigo, e.descripcion, e."razonSocial", e.identificador,
       upper(regexp_replace(e.identificador, '[.\-\s]', '', 'g')) AS rut_norm,
       upper(regexp_replace(emp.rut, '[.\-\s]', '', 'g'))          AS rut_empresa_norm
FROM entidades e
JOIN empresas emp ON emp.id = e."empresaId"
WHERE 'EXPORTADORA' = ANY (e.tipos) AND e."eliminadoEn" IS NULL AND e.activo
ORDER BY e."empresaId", e.id;

-- 3) Cierres Comerciales sin exportador, por empresa.
SELECT nv."empresaId", nv.id, nv.folio, nv.fecha
FROM notas_venta nv
WHERE nv."exportadorId" IS NULL AND nv."eliminadoEn" IS NULL
ORDER BY nv."empresaId", nv.folio;

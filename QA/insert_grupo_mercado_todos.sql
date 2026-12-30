-- ============================================================================
-- Insertar GrupoMercado "TODOS" en AGDRY y AGROSAN LLC
-- GrupoMercado es por empresa (tenant). El seed solo creó "GM" para AGROSAN, así
-- que AGDRY y LLC no tienen ningún grupo de mercado → sus Mercados no podrían
-- referenciar uno. Esto crea "TODOS" en ambas. Idempotente (no duplica si ya existe).
-- ============================================================================

-- 0) DESBLOQUEO (bug): índice único viejo sobre (codigo) SOLO en grupos_mercado,
--    de antes de multiempresa, que impide que dos empresas tengan el mismo código
--    de grupo. Se borra (el correcto por (empresaId, codigo) ya existe y queda).
--    Idéntico a la migración 20261103160000_drop_stale_global_codigo_indexes.
DROP INDEX IF EXISTS "grupos_mercado_codigo_activo_idx";

-- 1) CONFIRMA primero qué empresas van a recibir el grupo (revisa el resultado):
SELECT id, codigo, "razonSocial"
  FROM empresas
 WHERE codigo = 'AGDRY' OR "razonSocial" ILIKE '%LLC%';

-- 2) Inserta "TODOS" donde no exista (AGDRY + la(s) empresa(s) con LLC en la razón
--    social). Si el SELECT de arriba mostró un codigo distinto para LLC, puedes
--    cambiar el filtro a: e.codigo IN ('AGDRY', '<CODIGO_LLC>').
INSERT INTO grupos_mercado ("empresaId", codigo, descripcion, bloqueado, "creadoEn", "creadoPor")
SELECT e.id, 'TODOS', 'Todos', false, now(), 'sistema'
  FROM empresas e
 WHERE (e.codigo = 'AGDRY' OR e."razonSocial" ILIKE '%LLC%')
   AND NOT EXISTS (
     SELECT 1 FROM grupos_mercado g
      WHERE g."empresaId" = e.id
        AND g.codigo = 'TODOS'
        AND g."eliminadoEn" IS NULL
   );

-- 3) Verifica lo insertado:
SELECT g.id, e.codigo AS empresa, g.codigo, g.descripcion, g."creadoEn"
  FROM grupos_mercado g
  JOIN empresas e ON e.id = g."empresaId"
 WHERE g.codigo = 'TODOS'
   AND (e.codigo = 'AGDRY' OR e."razonSocial" ILIKE '%LLC%')
 ORDER BY e.codigo;

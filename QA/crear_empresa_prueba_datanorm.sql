-- Empresa de prueba para la carga asistida con DataNorm (Docs/carga-asistida/fas-integracion.md).
-- Crea "Agrosan Prueba" (código AGRO-PRUEBA) y le copia desde AGROSAN lo necesario
-- para recepcionar en prueba sin tocar empresas productivas:
--   temporadas, prefijos de código, especies, grupos de variedad, variedades,
--   categorías, calibres, etiquetas, notas de calidad/condición, tipos de pallet,
--   unidades de medida, artículos tipo EMBALAJE, monedas por empresa (si aplica),
--   template de carga BASE (+ campos), entidades PRODUCTOR/PLANTA/PACKING con sus
--   direcciones y predios, y el acceso de los usuarios que hoy tienen AGROSAN.
-- NO copia OC, Instructivos, Recepciones, Stock ni la integración EXTRACCION
-- (esa se configura a mano en Configuración → Integraciones de la empresa nueva).
--
-- Copia genérica: las columnas y FKs se leen del catálogo de Postgres, así que
-- el script sigue sirviendo si los modelos ganan columnas. Una FK hacia una tabla
-- tenant que no se copia queda en NULL (o el INSERT falla si es obligatoria: en
-- ese caso, agregar esa tabla a la lista de abajo).
--
-- Idempotente a nivel empresa: si AGRO-PRUEBA ya existe, aborta sin cambios.
-- Ejecutar SIEMPRE dentro de la transacción y revisar el SELECT final antes del COMMIT.
-- Producción: solo con orden expresa (feedback-produccion-solo-con-orden-expresa).

BEGIN;

CREATE TEMP TABLE _mapa (tabla text NOT NULL, viejo int NOT NULL, nuevo int NOT NULL, PRIMARY KEY (tabla, viejo)) ON COMMIT DROP;

-- Copia las filas de p_tabla que cumplen p_where (alias s) cambiando empresaId,
-- remapeando las FK hacia tablas ya copiadas y registrando viejo → nuevo id.
CREATE FUNCTION pg_temp.copiar(p_tabla text, p_where text, p_destino int) RETURNS int AS $$
DECLARE
  v_cols text := '';
  v_exprs text := '';
  v_col record;
  v_ref text;
  v_expr text;
  v_tiene_id boolean;
  v_n int;
BEGIN
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = p_tabla AND column_name = 'id')
    INTO v_tiene_id;

  FOR v_col IN
    SELECT c.column_name, c.is_nullable
    FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = p_tabla AND c.column_name <> 'id' AND c.is_generated = 'NEVER'
    ORDER BY c.ordinal_position
  LOOP
    v_expr := format('s.%I', v_col.column_name);
    IF v_col.column_name = 'empresaId' THEN
      v_expr := p_destino::text;
    ELSIF v_col.column_name = 'creadoPor' THEN
      v_expr := quote_literal('qa-empresa-prueba');
    ELSE
      -- ¿Esta columna es parte de una FK hacia el id de otra tabla (no empresas)?
      SELECT ref.relname INTO v_ref
      FROM pg_constraint k
      JOIN pg_class tab ON tab.oid = k.conrelid
      JOIN pg_class ref ON ref.oid = k.confrelid
      JOIN LATERAL unnest(k.conkey, k.confkey) AS par(col_local, col_ref) ON true
      JOIN pg_attribute al ON al.attrelid = k.conrelid AND al.attnum = par.col_local
      JOIN pg_attribute ar ON ar.attrelid = k.confrelid AND ar.attnum = par.col_ref
      WHERE k.contype = 'f' AND tab.relname = p_tabla AND al.attname = v_col.column_name
        AND ar.attname = 'id' AND ref.relname <> 'empresas'
      LIMIT 1;

      IF v_ref IS NOT NULL THEN
        IF v_ref = p_tabla THEN
          v_expr := 'NULL'; -- auto-referencia (ej. calibre equivalente): se omite
        ELSIF EXISTS (SELECT 1 FROM _mapa WHERE tabla = v_ref) THEN
          v_expr := format('(SELECT m.nuevo FROM _mapa m WHERE m.tabla = %L AND m.viejo = s.%I)', v_ref, v_col.column_name);
        ELSIF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = v_ref AND column_name = 'empresaId') THEN
          v_expr := 'NULL'; -- tabla tenant no copiada
        END IF; -- tabla global (país, comuna, usuario…): se conserva
      END IF;
    END IF;
    v_cols := v_cols || CASE WHEN v_cols = '' THEN '' ELSE ', ' END || format('%I', v_col.column_name);
    v_exprs := v_exprs || CASE WHEN v_exprs = '' THEN '' ELSE ', ' END || v_expr;
  END LOOP;

  IF v_tiene_id THEN
    EXECUTE format(
      'WITH src AS (SELECT s.* FROM %1$I s WHERE %2$s ORDER BY s.id),
            ins AS (INSERT INTO %1$I (%3$s) SELECT %4$s FROM src s ORDER BY s.id RETURNING id),
            a AS (SELECT id, row_number() OVER (ORDER BY id) rn FROM src),
            b AS (SELECT id, row_number() OVER (ORDER BY id) rn FROM ins)
       INSERT INTO _mapa (tabla, viejo, nuevo) SELECT %5$L, a.id, b.id FROM a JOIN b USING (rn)',
      p_tabla, p_where, v_cols, v_exprs, p_tabla);
    SELECT count(*) INTO v_n FROM _mapa WHERE tabla = p_tabla;
  ELSE
    EXECUTE format('INSERT INTO %1$I (%2$s) SELECT %3$s FROM %1$I s WHERE %4$s', p_tabla, v_cols, v_exprs, p_where);
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  RAISE NOTICE '% → % fila(s)', p_tabla, v_n;
  RETURN v_n;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  v_origen int;
  v_destino int;
  v_base text;
BEGIN
  SELECT id INTO v_origen FROM empresas WHERE codigo = 'AGROSAN';
  IF v_origen IS NULL THEN RAISE EXCEPTION 'No existe la empresa AGROSAN'; END IF;
  IF EXISTS (SELECT 1 FROM empresas WHERE codigo = 'AGRO-PRUEBA') THEN
    RAISE EXCEPTION 'La empresa AGRO-PRUEBA ya existe: no se copia nada';
  END IF;

  INSERT INTO empresas (codigo, "razonSocial", "creadoPor")
  VALUES ('AGRO-PRUEBA', 'Agrosan Prueba', 'qa-empresa-prueba')
  RETURNING id INTO v_destino;
  INSERT INTO _mapa VALUES ('empresas', v_origen, v_destino);

  v_base := format('s."empresaId" = %s AND s."eliminadoEn" IS NULL', v_origen);

  -- Maestros (el orden importa: primero los referenciados).
  PERFORM pg_temp.copiar('temporadas', v_base, v_destino);
  PERFORM pg_temp.copiar('prefijos_codigo', v_base, v_destino);
  PERFORM pg_temp.copiar('especies', v_base, v_destino);
  PERFORM pg_temp.copiar('grupos_variedad', v_base, v_destino);
  PERFORM pg_temp.copiar('variedades', v_base, v_destino);
  PERFORM pg_temp.copiar('categorias', v_base, v_destino);
  PERFORM pg_temp.copiar('calibres', v_base, v_destino);
  PERFORM pg_temp.copiar('etiquetas', v_base, v_destino);
  PERFORM pg_temp.copiar('notas_calidad', v_base, v_destino);
  PERFORM pg_temp.copiar('notas_condicion', v_base, v_destino);
  PERFORM pg_temp.copiar('tipos_pallet', v_base, v_destino);
  PERFORM pg_temp.copiar('unidades_medida', v_base, v_destino);
  PERFORM pg_temp.copiar('articulos', format('s."empresaId" = %s AND s.tipo = ''EMBALAJE'' AND s.activo', v_origen), v_destino);

  -- Template de carga BASE (Recepción) y sus campos.
  PERFORM pg_temp.copiar('templates_carga', v_base || ' AND s.codigo = ''BASE''', v_destino);
  PERFORM pg_temp.copiar('templates_carga_campos',
    's."templateCargaId" IN (SELECT viejo FROM _mapa WHERE tabla = ''templates_carga'')', v_destino);

  -- Entidades productor / planta / packing con sus direcciones y predios.
  PERFORM pg_temp.copiar('entidades',
    v_base || ' AND s.tipos && ARRAY[''PRODUCTOR'', ''PLANTA'', ''PACKING'']::"TipoEntidad"[]', v_destino);
  PERFORM pg_temp.copiar('entidad_direcciones',
    's."eliminadoEn" IS NULL AND s."entidadId" IN (SELECT viejo FROM _mapa WHERE tabla = ''entidades'')', v_destino);
  PERFORM pg_temp.copiar('predios',
    v_base || ' AND s."entidadId" IN (SELECT viejo FROM _mapa WHERE tabla = ''entidades'')', v_destino);

  -- Acceso: los usuarios que hoy entran a AGROSAN también ven la empresa de prueba.
  PERFORM pg_temp.copiar('usuario_empresas', format('s."empresaId" = %s', v_origen), v_destino);
END $$;

-- Verificación: cantidades copiadas por tabla (comparar con AGROSAN).
SELECT tabla, count(*) AS filas FROM _mapa GROUP BY tabla ORDER BY tabla;
SELECT id, codigo, "razonSocial" FROM empresas WHERE codigo = 'AGRO-PRUEBA';

-- COMMIT;   -- o ROLLBACK;

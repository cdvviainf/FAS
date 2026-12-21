// Reglas de validación ("calce") entre documentos, configurables por empresa
// (2026-12-20, Docs/empresas.md "Reglas de validación"). Lógica pura, sin BD.
//
// Cada validación tiene campos configurables (activo/inactivo). Un campo
// inactivo NO cambia el criterio de los demás: simplemente no se compara (en
// ninguno de los dos lados). Especie y Artículo no son configurables: se
// validan siempre. Sin configuración (empresa sin filas) todo está activo,
// que es el comportamiento previo.

export const VALIDACIONES_CALCE = {
  RECEPCION_OC: {
    descripcion: 'Recepción de Compra ↔ Orden de Compra',
    campos: ['VARIEDAD', 'CATEGORIA', 'CALIBRE', 'ETIQUETA', 'CANTIDADES'],
  },
  RECEPCION_INSTRUCTIVO: {
    descripcion: 'Recepción de Proceso ↔ Instructivo de Embalaje',
    campos: ['VARIEDAD', 'CATEGORIA', 'CALIBRE'],
  },
  PACKING_PRODUCTOR: {
    descripcion: 'Packing de la carga ↔ Packings del Productor',
    campos: ['PACKING'],
  },
  OC_CIERRE: {
    descripcion: 'Orden de Compra ↔ Cierre Comercial',
    campos: ['VARIEDAD', 'CATEGORIA', 'TIPO_PALLET', 'CALIBRE', 'DISPONIBLE'],
  },
  PALLETS_CIERRE: {
    descripcion: 'Selección de pallets del Embarque ↔ Cierre Comercial',
    campos: ['VARIEDAD', 'CATEGORIA', 'CALIBRE', 'NOTA_CALIDAD', 'NOTA_CONDICION', 'CALIFICADO'],
  },
  PACKING_LIST_STOCK: {
    descripcion: 'Packing List ↔ Stock reservado',
    campos: ['PRODUCTOR', 'VARIEDAD', 'CATEGORIA', 'CALIBRE'],
  },
} as const

export type ValidacionCalce = keyof typeof VALIDACIONES_CALCE
export type CampoCalce<V extends ValidacionCalce = ValidacionCalce> = (typeof VALIDACIONES_CALCE)[V]['campos'][number]

/** Campos que se validan siempre (se muestran marcados y bloqueados). */
export const CAMPOS_CALCE_FIJOS = ['ESPECIE', 'ARTICULO'] as const

export const ETIQUETAS_CAMPO_CALCE: Record<string, string> = {
  ESPECIE: 'Especie',
  ARTICULO: 'Artículo',
  VARIEDAD: 'Variedad',
  CATEGORIA: 'Categoría',
  CALIBRE: 'Calibre',
  ETIQUETA: 'Etiqueta',
  CANTIDADES: 'Cantidades (pallets y cajas)',
  PACKING: 'Packing asociado al Productor',
  TIPO_PALLET: 'Tipo de pallet',
  DISPONIBLE: 'Cajas dentro del disponible del Cierre',
  NOTA_CALIDAD: 'Nota de Calidad "hasta"',
  NOTA_CONDICION: 'Nota de Condición "hasta"',
  CALIFICADO: 'Pallet calificado (Completo + notas activas)',
  PRODUCTOR: 'Productor',
}

/** Reglas efectivas de una empresa: conjunto de "VALIDACION.CAMPO" inactivos. */
export interface ReglasCalce {
  readonly inactivos: ReadonlySet<string>
}

export const REGLAS_CALCE_POR_DEFECTO: ReglasCalce = { inactivos: new Set() }

export function esCampoCalceValido(validacion: string, campo: string): boolean {
  const v = (VALIDACIONES_CALCE as Record<string, { campos: readonly string[] }>)[validacion]
  return !!v && v.campos.includes(campo)
}

/**
 * ¿Se valida `campo` en `validacion`? Sin reglas (undefined) → sí: las
 * funciones de comparación mantienen el comportamiento previo si el llamador
 * no pasa configuración.
 */
export function campoActivo<V extends ValidacionCalce>(reglas: ReglasCalce | undefined, validacion: V, campo: CampoCalce<V>): boolean {
  return !reglas || !reglas.inactivos.has(`${validacion}.${campo}`)
}

export function reglasDesdeFilas(filas: Array<{ validacion: string; campo: string; activo: boolean }>): ReglasCalce {
  const inactivos = new Set<string>()
  for (const f of filas) if (!f.activo && esCampoCalceValido(f.validacion, f.campo)) inactivos.add(`${f.validacion}.${f.campo}`)
  return { inactivos }
}

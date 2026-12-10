import { z } from 'zod'

// Estado "Eliminado" en los listados de OC, Cierre Comercial y Embarques
// (2026-12-10): los registros con soft delete se muestran en el listado con
// ese estado (solo vista en pantalla). Es OPT-IN: los mismos endpoints
// alimentan selectores (Recepción, Proforma, Stock...) que nunca deben ver
// eliminados, así que sin `incluirEliminados=true` ni `estado=ELIMINADO` el
// comportamiento es el de siempre (eliminadoEn: null).
export const ESTADO_ELIMINADO = 'ELIMINADO'

// `?estado=A,B,ELIMINADO` (multiselect) → ['A', 'B', 'ELIMINADO'].
export function listaEstadosSchema<T extends string>(valores: readonly [T, ...T[]]) {
  return z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v),
    z.array(z.enum([...valores, ESTADO_ELIMINADO] as [T | typeof ESTADO_ELIMINADO, ...(T | typeof ESTADO_ELIMINADO)[]])).max(20).optional(),
  )
}

// Booleano de query string sin z.coerce.boolean() ("false" → true).
export const incluirEliminadosSchema = z.enum(['true', 'false']).optional().transform((v) => v === 'true')

export interface FiltroEstados<T extends string> {
  // Estados de registros vigentes pedidos (sin ELIMINADO).
  vigentes: T[]
  pideEliminados: boolean
  // true si no se filtró por estado.
  sinFiltro: boolean
}

export function separarEstados<T extends string>(estados: (T | typeof ESTADO_ELIMINADO)[] | undefined): FiltroEstados<T> {
  const lista = estados ?? []
  return {
    vigentes: lista.filter((e): e is T => e !== ESTADO_ELIMINADO),
    pideEliminados: lista.includes(ESTADO_ELIMINADO),
    sinFiltro: lista.length === 0,
  }
}

// Condición sobre eliminadoEn + estado para el `where` de un listado.
// `whereVigentes(estados)` traduce los estados de vigentes a su condición
// (columna o calculada); se aplica solo a registros no eliminados.
export function whereEstadosConEliminados<T extends string>(
  estados: (T | typeof ESTADO_ELIMINADO)[] | undefined,
  incluirEliminados: boolean,
  whereVigentes: (estados: T[]) => object,
): object {
  const { vigentes, pideEliminados, sinFiltro } = separarEstados<T>(estados)
  if (sinFiltro) return incluirEliminados ? {} : { eliminadoEn: null }
  const ramas: object[] = []
  if (vigentes.length > 0) ramas.push({ eliminadoEn: null, ...whereVigentes(vigentes) })
  if (pideEliminados) ramas.push({ eliminadoEn: { not: null } })
  return ramas.length === 1 ? ramas[0] : { OR: ramas }
}

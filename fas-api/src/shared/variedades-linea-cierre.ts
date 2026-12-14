// Variedades de una línea del Cierre Comercial (2026-12-14): N:M
// NotaVentaDetalleVariedad o "Todas" (variedadesTodas = true, dinámico:
// cualquier variedad de la especie, incluidas las creadas después).
// Regla única de calce para OC, Embarque/Packing List y Proforma.

export interface VariedadesLineaCierre {
  variedadesTodas: boolean
  variedades: { variedadId: number }[]
}

// Select/include Prisma de las variedades VIGENTES de la línea (soft delete).
export const variedadesLineaCierreSelect = {
  variedadesTodas: true,
  variedades: { where: { eliminadoEn: null }, select: { variedadId: true }, orderBy: { variedadId: 'asc' as const } },
} as const

export const variedadesLineaCierreInclude = {
  variedades: {
    where: { eliminadoEn: null },
    select: { variedadId: true, variedad: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } } },
    orderBy: { variedadId: 'asc' as const },
  },
} as const

// null = "Todas".
export function variedadIdsDeLinea(l: VariedadesLineaCierre): number[] | null {
  return l.variedadesTodas ? null : l.variedades.map((v) => v.variedadId)
}

export function lineaCierreAdmiteVariedad(l: VariedadesLineaCierre, variedadId: number): boolean {
  return l.variedadesTodas || l.variedades.some((v) => v.variedadId === variedadId)
}

// El nuevo conjunto cubre al anterior (para editar una línea con cajas
// comprometidas: se pueden agregar variedades, no quitar).
export function variedadesCubren(nuevo: { variedadesTodas: boolean; variedadIds: number[] }, actual: VariedadesLineaCierre): boolean {
  if (nuevo.variedadesTodas) return true
  if (actual.variedadesTodas) return false
  const set = new Set(nuevo.variedadIds)
  return actual.variedades.every((v) => set.has(v.variedadId))
}

// Texto para grillas/PDF: "Todas" o la lista de variedades.
export function textoVariedadesLinea(
  variedadesTodas: boolean,
  variedades: string[],
  idioma: 'ES' | 'EN' = 'ES',
): string {
  if (variedadesTodas) return idioma === 'EN' ? 'All' : 'Todas'
  return variedades.join(', ')
}

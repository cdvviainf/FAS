// Variedades de una línea del Cierre Comercial (2026-12-14): lista o "Todas"
// (dinámico: cualquier variedad de la especie). Mismo criterio que
// fas-api/src/shared/variedades-linea-cierre.ts.
export interface VariedadesLinea {
  variedadesTodas: boolean
  variedades: { variedadId: number; variedad: { descripcion: string } }[]
}

export function textoVariedades(l: VariedadesLinea): string {
  if (l.variedadesTodas) return 'Todas'
  return l.variedades.map((v) => v.variedad.descripcion).join(', ')
}

export function lineaAdmiteVariedad(l: VariedadesLinea, variedadId: number): boolean {
  return l.variedadesTodas || l.variedades.some((v) => v.variedadId === variedadId)
}

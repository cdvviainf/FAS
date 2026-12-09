import type { Prisma } from '@prisma/client'

// Buscador estándar de los listados de Compras y Ventas (2026-12-09): la
// entidad asociada (Productor, Cliente, Planta) se busca por código, nombre
// o razón social, sin distinguir mayúsculas.
export function buscarEntidad(q: string): Prisma.EntidadWhereInput {
  return {
    OR: [
      { codigo: { contains: q, mode: 'insensitive' } },
      { descripcion: { contains: q, mode: 'insensitive' } },
      { razonSocial: { contains: q, mode: 'insensitive' } },
    ],
  }
}

// Texto contenido, sin distinguir mayúsculas (N° de documento tipo texto).
export function contiene(q: string) {
  return { contains: q, mode: 'insensitive' as const }
}

// Folio/N° numérico: solo si el texto buscado es un entero válido.
export function enteroBuscado(q: string): number | null {
  if (!/^\d{1,9}$/.test(q)) return null
  return Number(q)
}

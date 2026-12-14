// Varias variedades por línea del Cierre (2026-12-14): un pallet calza con la
// línea si su variedad está en la lista, o con cualquiera si es "Todas" (null).
import { describe, expect, it } from 'vitest'
import { palletCalzaConDetalleNV, precioNVParaLineaPallet } from '../src/modules/ventas/embarques/embarques.comparacion.js'

const pallet = (variedadId: number) => [{ especieId: 1, variedadId, categoriaId: 5, articuloId: 7, calibreId: 9 }]
const lineaNV = (variedadIds: number[] | null) => ({
  especieId: 1, variedadIds, categoriaId: 5, articuloId: 7, calibres: [{ calibreId: 9 }], precio: 12,
})

describe('calce pallet ↔ línea del Cierre con varias variedades', () => {
  it('calza si la variedad del pallet está en la lista de la línea', () => {
    expect(palletCalzaConDetalleNV(pallet(2), [lineaNV([2, 3])])).toBe(true)
    expect(palletCalzaConDetalleNV(pallet(3), [lineaNV([2, 3])])).toBe(true)
    expect(palletCalzaConDetalleNV(pallet(4), [lineaNV([2, 3])])).toBe(false)
  })

  it('"Todas" (null) calza con cualquier variedad de la especie', () => {
    expect(palletCalzaConDetalleNV(pallet(99), [lineaNV(null)])).toBe(true)
    expect(palletCalzaConDetalleNV([{ ...pallet(99)[0], especieId: 2 }], [lineaNV(null)])).toBe(false)
  })

  it('el precio de la Proforma sale de la línea cuya lista contiene la variedad', () => {
    const detalle = [{ ...lineaNV([2]), precio: 10 }, { ...lineaNV([3, 4]), precio: 15 }]
    expect(precioNVParaLineaPallet(pallet(4)[0], detalle)).toBe(15)
    expect(precioNVParaLineaPallet(pallet(5)[0], detalle)).toBeNull()
  })
})

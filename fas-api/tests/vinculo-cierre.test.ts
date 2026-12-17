import { describe, expect, it } from 'vitest'
import {
  asignarLineasACierre,
  resumenMotivos,
  type DetalleCierreParaVinculo,
  type LineaOcParaVinculo,
} from '../src/modules/compras/ordenes-compra/vinculo-cierre.js'

const linea = (id: number, overrides: Partial<LineaOcParaVinculo> = {}): LineaOcParaVinculo => ({
  id, especieId: 1, variedadId: 10, categoriaId: 20, articuloId: 30,
  tipoPalletId: 40, cajas: 100, calibres: [{ calibreId: 50 }], ...overrides,
})

const detalle = (id: number, overrides: Partial<DetalleCierreParaVinculo> = {}): DetalleCierreParaVinculo => ({
  id, especieId: 1, categoriaId: 20, articuloId: 30, tipoPalletId: 40,
  variedadesTodas: false, variedades: [{ variedadId: 10 }],
  calibres: [{ calibreId: 50 }, { calibreId: 51 }], ...overrides,
})

describe('asignarLineasACierre — cierres que se pueden utilizar (2026-12-17)', () => {
  it('OC sin líneas queda utilizable y sin motivos', () => {
    expect(asignarLineasACierre([], [], new Map())).toEqual({ asignacion: new Map(), motivos: [] })
  })

  it('Cierre sin líneas informa el motivo específico', () => {
    expect(asignarLineasACierre([linea(1)], [], new Map()).motivos).toEqual(['el Cierre no tiene líneas'])
  })

  it('asigna por completo un calce exacto con disponible suficiente', () => {
    const resultado = asignarLineasACierre([linea(1)], [detalle(101)], new Map([[101, 100]]))
    expect([...resultado.asignacion]).toEqual([[1, 101]])
    expect(resultado.motivos).toEqual([])
  })

  it('usa las diferencias de la línea del Cierre más cercana en el motivo de no calce', () => {
    const resultado = asignarLineasACierre(
      [linea(1, { categoriaId: 99, calibres: [{ calibreId: 999 }] })],
      [detalle(101, { especieId: 2 }), detalle(102)],
      new Map([[101, 100], [102, 100]]),
    )
    expect(resultado.motivos).toEqual(['línea 1 no calza (categoría, calibres)'])
  })

  it('suma dos líneas de OC sobre la misma línea del Cierre cuando ambas caben', () => {
    const resultado = asignarLineasACierre(
      [linea(1, { cajas: 60 }), linea(2, { cajas: 40 })], [detalle(101)], new Map([[101, 100]]),
    )
    expect([...resultado.asignacion]).toEqual([[1, 101], [2, 101]])
    expect(resultado.motivos).toEqual([])
  })

  it('informa el remanente cuando la suma sobre una línea del Cierre no cabe', () => {
    const resultado = asignarLineasACierre(
      [linea(1, { cajas: 60 }), linea(2, { cajas: 50 })], [detalle(101)], new Map([[101, 100]]),
    )
    expect(resultado.motivos).toEqual(['línea 2 sin disponible (necesita 50 cajas, quedan 40)'])
  })

  it('prioriza la línea con menos alternativas y usa best fit, evitando el fallo de un greedy ingenuo', () => {
    const flexible = linea(1, { cajas: 60, variedadId: 10 })
    const restringida = linea(2, { cajas: 70, variedadId: 11 })
    const soloFlexible = detalle(101, { variedades: [{ variedadId: 10 }] })
    const compartida = detalle(102, { variedades: [{ variedadId: 10 }, { variedadId: 11 }] })
    const resultado = asignarLineasACierre(
      [flexible, restringida], [soloFlexible, compartida], new Map([[101, 60], [102, 70]]),
    )
    expect(resultado.motivos).toEqual([])
    expect(resultado.asignacion.get(1)).toBe(101)
    expect(resultado.asignacion.get(2)).toBe(102)
  })

  it('acepta variedad Todas o una variedad del set y calibres OC subconjunto de los del Cierre', () => {
    const lineas = [
      linea(1, { variedadId: 999, calibres: [{ calibreId: 50 }] }),
      linea(2, { variedadId: 11, calibres: [{ calibreId: 50 }, { calibreId: 51 }] }),
    ]
    const detalles = [
      detalle(101, { variedadesTodas: true, variedades: [] }),
      detalle(102, { variedades: [{ variedadId: 10 }, { variedadId: 11 }] }),
    ]
    const resultado = asignarLineasACierre(lineas, detalles, new Map([[101, 100], [102, 100]]))
    expect(resultado.motivos).toEqual([])
    expect(resultado.asignacion.size).toBe(2)
  })
})

describe('resumenMotivos', () => {
  it.each([
    [[], null],
    [['uno'], 'uno'],
    [['uno', 'dos'], 'uno; dos'],
    [['uno', 'dos', 'tres', 'cuatro'], 'uno; dos y 2 más'],
  ])('resume %j', (motivos, esperado) => {
    expect(resumenMotivos(motivos)).toBe(esperado)
  })
})

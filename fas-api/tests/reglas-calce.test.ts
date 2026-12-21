import { describe, expect, it } from 'vitest'
import {
  campoActivo,
  esCampoCalceValido,
  reglasDesdeFilas,
  type ReglasCalce,
} from '../src/shared/reglas-calce.js'
import {
  compararInstructivoConExcel,
  compararLineasOcConExcel,
} from '../src/modules/compras/recepciones/recepciones.comparacion.js'
import {
  asignarLineasACierre,
  diferenciasConLineaCierre,
} from '../src/modules/compras/ordenes-compra/vinculo-cierre.js'
import {
  compararDetallePalletsConStock,
  lineaAdmiteNotas,
  palletCalzaConDetalleNV,
  palletSeleccionable,
  precioNVParaLineaPallet,
} from '../src/modules/ventas/embarques/embarques.comparacion.js'

const inactiva = (validacion: string, campo: string): ReglasCalce => ({
  inactivos: new Set([`${validacion}.${campo}`]),
})

describe('catálogo de reglas de calce', () => {
  it('sin reglas mantiene todo activo y descarta filas inválidas', () => {
    expect(campoActivo(undefined, 'RECEPCION_OC', 'VARIEDAD')).toBe(true)
    expect(esCampoCalceValido('RECEPCION_OC', 'VARIEDAD')).toBe(true)
    expect(esCampoCalceValido('RECEPCION_OC', 'ESPECIE')).toBe(false)
    expect(esCampoCalceValido('INEXISTENTE', 'VARIEDAD')).toBe(false)
    expect(reglasDesdeFilas([
      { validacion: 'RECEPCION_OC', campo: 'VARIEDAD', activo: false },
      { validacion: 'RECEPCION_OC', campo: 'CATEGORIA', activo: true },
      { validacion: 'RECEPCION_OC', campo: 'ESPECIE', activo: false },
    ]).inactivos).toEqual(new Set(['RECEPCION_OC.VARIEDAD']))
  })
})

describe('RECEPCION_OC', () => {
  const linea = { especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, etiquetaId: 5, cantidadPallets: 1, cajas: 10, calibres: [{ calibreId: 6 }] }
  const fila = { fila: 2, numeroPallet: 'P1', especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, calibreId: 6, calibreLabel: 'L', etiquetaId: 5, etiquetaLabel: 'E', cajas: 10, comboLabel: 'combo', comboKey: '1-2-3-4' }

  it.each([
    ['VARIEDAD', { variedadId: 20 }],
    ['CATEGORIA', { categoriaId: 30 }],
    ['CALIBRE', { calibreId: 60, calibreLabel: 'XL' }],
    ['ETIQUETA', { etiquetaId: 50, etiquetaLabel: 'Otra' }],
  ])('sin reglas detecta %s y al inactivarlo deja de compararlo', (campo, cambio) => {
    const distinta = { ...fila, ...cambio }
    expect(compararLineasOcConExcel([linea], [distinta]).errores.length).toBeGreaterThan(0)
    expect(compararLineasOcConExcel([linea], [distinta], inactiva('RECEPCION_OC', campo)).errores).toEqual([])
  })

  it('CANTIDADES conserva las advertencias por defecto y las elimina al inactivarse', () => {
    const distinta = { ...fila, cajas: 7 }
    expect(compararLineasOcConExcel([linea], [distinta]).advertencias).toHaveLength(1)
    expect(compararLineasOcConExcel([linea], [distinta], inactiva('RECEPCION_OC', 'CANTIDADES')).advertencias).toEqual([])
  })

  it('especie y artículo siguen siendo obligatorios aunque haya reglas', () => {
    const reglas = { inactivos: new Set(['RECEPCION_OC.VARIEDAD', 'RECEPCION_OC.CATEGORIA', 'RECEPCION_OC.CALIBRE', 'RECEPCION_OC.ETIQUETA']) }
    expect(compararLineasOcConExcel([linea], [{ ...fila, especieId: 99 }], reglas).errores).not.toEqual([])
    expect(compararLineasOcConExcel([linea], [{ ...fila, articuloId: 99 }], reglas).errores).not.toEqual([])
  })
})

describe('RECEPCION_INSTRUCTIVO', () => {
  const detalle = [{ especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, calibres: [{ calibreId: 5 }] }]
  const fila = { numeroPallet: 'P1', especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, calibreId: 5 }

  it.each([['VARIEDAD', { variedadId: 20 }], ['CATEGORIA', { categoriaId: 30 }], ['CALIBRE', { calibreId: 50 }]])(
    'omite %s solo cuando está inactivo', (campo, cambio) => {
      expect(compararInstructivoConExcel(detalle, [{ ...fila, ...cambio }])).toHaveLength(1)
      expect(compararInstructivoConExcel(detalle, [{ ...fila, ...cambio }], inactiva('RECEPCION_INSTRUCTIVO', campo))).toEqual([])
    },
  )
})

describe('OC_CIERRE', () => {
  const linea = { id: 1, especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, tipoPalletId: 5, cajas: 10, calibres: [{ calibreId: 6 }] }
  const detalle = { id: 10, especieId: 1, variedadesTodas: false, variedades: [{ variedadId: 2 }], categoriaId: 3, articuloId: 4, tipoPalletId: 5, calibres: [{ calibreId: 6 }] }

  it.each([
    ['VARIEDAD', { variedadId: 20 }],
    ['CATEGORIA', { categoriaId: 30 }],
    ['TIPO_PALLET', { tipoPalletId: 50 }],
    ['CALIBRE', { calibres: [{ calibreId: 60 }] }],
  ])('diferenciasConLineaCierre omite %s cuando está inactivo', (campo, cambio) => {
    const distinta = { ...linea, ...cambio }
    expect(diferenciasConLineaCierre(distinta, detalle)).not.toEqual([])
    expect(diferenciasConLineaCierre(distinta, detalle, inactiva('OC_CIERRE', campo))).toEqual([])
  })

  it('DISPONIBLE bloquea por defecto y permite asignar al inactivarse', () => {
    expect(asignarLineasACierre([linea], [detalle], new Map([[10, 5]])).motivos[0]).toContain('sin disponible')
    expect(asignarLineasACierre([linea], [detalle], new Map([[10, 5]]), inactiva('OC_CIERRE', 'DISPONIBLE')).asignacion.get(1)).toBe(10)
  })
})

describe('PALLETS_CIERRE', () => {
  const lp = { especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, calibreId: 5 }
  const nv = { especieId: 1, variedadIds: [2], categoriaId: 3, articuloId: 4, calibres: [{ calibreId: 5 }], calidadHastaOrden: 2, condicionHastaOrden: 2 }

  it.each([['VARIEDAD', { variedadId: 20 }], ['CATEGORIA', { categoriaId: 30 }], ['CALIBRE', { calibreId: 50 }]])(
    'palletCalzaConDetalleNV omite %s cuando está inactivo', (campo, cambio) => {
      expect(palletCalzaConDetalleNV([{ ...lp, ...cambio }], [nv])).toBe(false)
      expect(palletCalzaConDetalleNV([{ ...lp, ...cambio }], [nv], undefined, inactiva('PALLETS_CIERRE', campo))).toBe(true)
    },
  )

  it.each([['NOTA_CALIDAD', { calidadOrden: null, condicionOrden: 1 }], ['NOTA_CONDICION', { calidadOrden: 1, condicionOrden: null }]])(
    'lineaAdmiteNotas omite %s cuando está inactivo', (campo, notas) => {
      expect(lineaAdmiteNotas(nv, notas)).toBe(false)
      const reglas = inactiva('PALLETS_CIERRE', campo)
      expect(lineaAdmiteNotas(nv, notas, reglas)).toBe(true)
    },
  )

  it('precioNVParaLineaPallet conserva el calce previo y respeta campos inactivos', () => {
    expect(precioNVParaLineaPallet({ ...lp, variedadId: 20 }, [{ ...nv, precio: 12 }])).toBeNull()
    expect(precioNVParaLineaPallet({ ...lp, variedadId: 20 }, [{ ...nv, precio: 12 }], undefined, inactiva('PALLETS_CIERRE', 'VARIEDAD'))).toBe(12)
  })

  it('CALIFICADO conserva el requisito previo y permite incompletos sin notas al inactivarse', () => {
    const pallet = { completo: false, notaCalidadId: null, notaCondicionId: null }
    expect(palletSeleccionable(pallet)).toBe(false)
    expect(palletSeleccionable(pallet, inactiva('PALLETS_CIERRE', 'CALIFICADO'))).toBe(true)
  })
})

describe('PACKING_LIST_STOCK', () => {
  const fila = { fila: 2, numeroPallet: 'P1', especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, calibreId: 5, cajas: 10, productorId: 6, comboLabel: 'combo' }
  const stock = [{ numeroPallet: 'P1', productorId: 6, lineas: [{ especieId: 1, variedadId: 2, categoriaId: 3, articuloId: 4, calibreId: 5, cajas: 10 }] }]

  it.each([['PRODUCTOR', { productorId: 60 }], ['VARIEDAD', { variedadId: 20 }], ['CATEGORIA', { categoriaId: 30 }], ['CALIBRE', { calibreId: 50 }]])(
    'omite %s al comparar el Packing List con Stock', (campo, cambio) => {
      const filas = new Map([['P1', [{ ...fila, ...cambio }]]])
      expect(compararDetallePalletsConStock(filas, stock)).not.toEqual([])
      expect(compararDetallePalletsConStock(filas, stock, inactiva('PACKING_LIST_STOCK', campo))).toEqual([])
    },
  )

  it('especie y artículo nunca se apagan', () => {
    const reglas = { inactivos: new Set(['PACKING_LIST_STOCK.VARIEDAD', 'PACKING_LIST_STOCK.CATEGORIA', 'PACKING_LIST_STOCK.CALIBRE']) }
    expect(compararDetallePalletsConStock(new Map([['P1', [{ ...fila, especieId: 99 }]]]), stock, reglas)).not.toEqual([])
    expect(compararDetallePalletsConStock(new Map([['P1', [{ ...fila, articuloId: 99 }]]]), stock, reglas)).not.toEqual([])
  })
})

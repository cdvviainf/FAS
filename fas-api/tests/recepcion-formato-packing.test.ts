// Columna Packing del formato base de Recepción (2026-12-15): dropdown con
// todos los Packing activos; si la planta es Packing, además se precarga.
import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { generarFormatoBase } from '../src/modules/config/templates-carga/templates-carga.excel.js'
import { CAMPOS_POR_TIPO } from '../src/modules/config/templates-carga/templates-carga.types.js'

const template = {
  codigo: 'REC-TEST',
  tipo: 'RECEPCION',
  descripcion: 'Recepción test',
  tieneCabecera: true,
  filaCabecera: 2,
  filaPrimerRegistro: 3,
  campos: CAMPOS_POR_TIPO.RECEPCION.map((campo) => ({ campo, columna: `Col ${campo}` })),
}
const colPacking = CAMPOS_POR_TIPO.RECEPCION.indexOf('PACKING') + 1
const packings = ['CSP1 - Packing Norte', 'CSP2 - Packing Sur', 'Packing Sin CSP']

async function leer(guia: Parameters<typeof generarFormatoBase>[1]) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load((await generarFormatoBase(template as Parameters<typeof generarFormatoBase>[0], guia)) as ArrayBuffer)
  const ws = wb.worksheets[0]
  const listas = wb.getWorksheet('Listas')!
  const celda = ws.getCell(3, colPacking)
  const rango = String(celda.dataValidation?.formulae?.[0] ?? '')
  const letra = /\$([A-Z]+)\$1/.exec(rango)![1]
  const valores: string[] = []
  listas.getColumn(letra).eachCell((c) => valores.push(String(c.value)))
  return { celda, valores }
}

describe('formato base Recepción — columna Packing', () => {
  it('sin planta Packing: celda vacía con dropdown de todos los Packing', async () => {
    const { celda, valores } = await leer({ filas: 5, guia: { PACKING: { opciones: packings } } })
    expect(colPacking).toBeGreaterThan(0)
    expect(celda.value ?? null).toBeNull()
    expect(celda.dataValidation?.type).toBe('list')
    expect(valores).toEqual(packings)
  })

  it('planta Packing: precarga su valor y el dropdown mantiene la lista completa', async () => {
    const { celda, valores } = await leer({ filas: 5, guia: { PACKING: { precarga: 'CSP2 - Packing Sur', opciones: packings } } })
    expect(celda.value).toBe('CSP2 - Packing Sur')
    expect(valores).toEqual(packings)
  })
})

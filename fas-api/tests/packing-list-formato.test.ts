// Formato base del Packing List guiado (2026-12-03): sin N° de pallet, cajas ni
// fecha prellenados; los campos con un solo valor entre los pallets del
// Embarque se precargan y los multivalor quedan con dropdown.
import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { generarFormatoBase } from '../src/modules/config/templates-carga/templates-carga.excel.js'
import {
  construirGuiaFormatoPackingList,
  type PalletParaFormatoPackingList,
} from '../src/modules/ventas/embarques/embarques.packing-list-formato.js'
import {
  cargarPrimeraHoja,
  resolverMapeoColumnas,
  leerFilasPackingList,
} from '../src/modules/ventas/embarques/embarques.excel.js'
import { CAMPOS_POR_TIPO } from '../src/modules/config/templates-carga/templates-carga.types.js'

const linea = (over: Partial<PalletParaFormatoPackingList['lineas'][number]> = {}): PalletParaFormatoPackingList['lineas'][number] => ({
  cajas: 40,
  fechaEmbalaje: new Date(Date.UTC(2026, 10, 20)),
  especie: { descripcion: 'Cereza' },
  variedad: { descripcion: 'Lapins' },
  categoria: { descripcion: 'Extra' },
  calibre: { descripcion: 'JJ' },
  articulo: { codigo: 'EMB-5KG' },
  etiqueta: { descripcion: 'Agrosan' },
  predio: { codigoCsg: '114802', nombreCsg: 'Fundo El Roble' },
  ...over,
})

const pallets: PalletParaFormatoPackingList[] = [
  {
    numeroPallet: 'P-001',
    numeroGuiaDespacho: null,
    guiaEmitidaPorAgrosan: false,
    termografo: null,
    temperatura: null,
    emisorGuia: null,
    productor: { codigo: 'PRO/0001', predios: [{ codigoCsg: '114802', nombreCsg: 'Fundo El Roble' }] },
    lineas: [linea(), linea({ calibre: { descripcion: 'JJJ' }, cajas: 20 })],
  },
  {
    numeroPallet: 'P-002',
    numeroGuiaDespacho: '5531',
    guiaEmitidaPorAgrosan: false,
    termografo: 'TG-77',
    temperatura: -0.5,
    emisorGuia: { codigo: 'PLA/0002', razonSocial: 'Planta Sur SpA' },
    // Línea sin predio ni etiqueta ni fecha (carga histórica): cae al primer
    // predio con CSG del productor; etiqueta y fecha quedan vacías.
    productor: { codigo: 'PRO/0002', predios: [{ codigoCsg: null, nombreCsg: null }, { codigoCsg: '9001', nombreCsg: null }] },
    lineas: [linea({ predio: null, etiqueta: null, fechaEmbalaje: null })],
  },
  {
    numeroPallet: 'P-003',
    numeroGuiaDespacho: null,
    guiaEmitidaPorAgrosan: true,
    termografo: null,
    temperatura: null,
    emisorGuia: null,
    productor: { codigo: 'PRO/0003', predios: [] },
    lineas: [linea({ predio: null })],
  },
]

const template = {
  codigo: 'PL-TEST',
  tipo: 'PACKING_LIST',
  descripcion: 'Packing List test',
  tieneCabecera: true,
  filaCabecera: 2,
  filaPrimerRegistro: 3,
  campos: CAMPOS_POR_TIPO.PACKING_LIST.map((campo) => ({ campo, columna: `Col ${campo}` })),
}

describe('construirGuiaFormatoPackingList', () => {
  it('precarga los campos con un solo valor y deja dropdown en los multivalor', () => {
    const { lineas, guia } = construirGuiaFormatoPackingList(pallets)
    expect(lineas).toBe(4)
    expect(guia.ESPECIE).toEqual({ precarga: 'Cereza' })
    expect(guia.VARIEDAD).toEqual({ precarga: 'Lapins' })
    expect(guia.ARTICULO).toEqual({ precarga: 'EMB-5KG' })
    expect(guia.CALIBRE).toEqual({ opciones: ['JJ', 'JJJ'] })
    // Productor: CSG de la línea, o el primer predio con CSG, o el código de la Entidad.
    expect(guia.PRODUCTOR).toEqual({ opciones: ['114802 - Fundo El Roble', '9001', 'PRO/0003'] })
    // Las líneas sin etiqueta no suman opción.
    expect(guia.ETIQUETA).toEqual({ precarga: 'Agrosan' })
    // Nunca se guían N° de pallet, cajas ni fecha.
    expect(guia).not.toHaveProperty('NUMERO_PALLET')
    expect(guia).not.toHaveProperty('CAJAS')
    expect(guia).not.toHaveProperty('FECHA_EMBALAJE')
  })

  it('especies distintas → sin precarga, solo dropdown', () => {
    const mixto: PalletParaFormatoPackingList[] = [
      { ...pallets[0], lineas: [linea(), linea({ especie: { descripcion: 'Uva' } })] },
    ]
    expect(construirGuiaFormatoPackingList(mixto).guia.ESPECIE).toEqual({ opciones: ['Cereza', 'Uva'] })
  })
})

describe('generarFormatoBase guiado (Packing List)', () => {
  it('no prellena pallet/cajas/fecha; precarga únicos y valida multivalor', async () => {
    const { lineas, guia } = construirGuiaFormatoPackingList(pallets)
    const buffer = await generarFormatoBase(template, {
      filas: lineas,
      guia: { ...guia, EMISOR_GUIA: { opciones: ['PLA/0002 - Planta Sur SpA', 'Agrosan'] }, FECHA_EMBALAJE: { formatoFecha: true } },
      hojaInfo: { nombre: 'Embarque', filas: [['N° Instructivo', 'MAR-123']] },
    })

    const hoja = await cargarPrimeraHoja(Buffer.from(buffer as ArrayBuffer))
    expect(hoja.name).toBe('Datos')
    const { indicePorCampo, errores } = resolverMapeoColumnas(hoja, template)
    expect(errores).toEqual([])
    // Sin N° de pallet el lector no toma ninguna fila (rechaza el archivo vacío).
    expect(() => leerFilasPackingList(hoja, template, indicePorCampo)).toThrow(/no tiene filas/)

    const celda = (campo: string, fila = 3) => hoja.getCell(fila, indicePorCampo.get(campo)!)
    for (const campo of ['NUMERO_PALLET', 'CAJAS', 'FECHA_EMBALAJE', 'TERMOGRAFO', 'NUMERO_GUIA']) {
      expect(celda(campo).value ?? null).toBeNull()
    }
    expect(celda('ESPECIE', 6).value).toBe('Cereza')
    expect(celda('ESPECIE').dataValidation?.type).toBe('list')
    expect(celda('CALIBRE').value ?? null).toBeNull()
    expect(celda('CALIBRE').dataValidation?.type).toBe('list')
    expect(celda('PRODUCTOR').dataValidation?.type).toBe('list')
    expect(celda('EMISOR_GUIA').dataValidation?.type).toBe('list')

    // Completando N° de pallet y cajas, el lector recupera los valores precargados.
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as ArrayBuffer)
    const ws = wb.getWorksheet('Datos')!
    ws.getCell(3, indicePorCampo.get('NUMERO_PALLET')!).value = 'P-001'
    ws.getCell(3, indicePorCampo.get('CAJAS')!).value = 40
    const releida = await cargarPrimeraHoja(Buffer.from(await wb.xlsx.writeBuffer() as ArrayBuffer))
    const filas = leerFilasPackingList(releida, template, indicePorCampo)
    expect(filas).toHaveLength(1)
    expect(filas[0]).toMatchObject({ numeroPallet: 'P-001', especie: 'Cereza', variedad: 'Lapins', cajas: '40', calibre: '', etiqueta: 'Agrosan' })
    expect(wb.getWorksheet('Embarque')!.getCell(1, 2).value).toBe('MAR-123')
  })
})

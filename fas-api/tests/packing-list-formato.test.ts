// Formato base del Packing List prellenado (2026-11-30): el Excel generado con
// los pallets del Embarque debe volver a leerse con el mismo lector del
// cargador (round-trip) y traer los textos que el motor resuelve.
import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { generarFormatoBase } from '../src/modules/config/templates-carga/templates-carga.excel.js'
import {
  construirFilasFormatoPackingList,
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

describe('construirFilasFormatoPackingList', () => {
  it('una fila por línea con los textos que resuelve el cargador', () => {
    const filas = construirFilasFormatoPackingList(pallets, 'Agrosan')
    expect(filas).toHaveLength(4)
    expect(filas[0]).toMatchObject({
      NUMERO_PALLET: 'P-001',
      ESPECIE: 'Cereza',
      ARTICULO: 'EMB-5KG',
      CAJAS: 40,
      PRODUCTOR: '114802 - Fundo El Roble',
      ETIQUETA: 'Agrosan',
      NUMERO_GUIA: null,
      EMISOR_GUIA: null,
    })
    expect(filas[2]).toMatchObject({
      PRODUCTOR: '9001',
      ETIQUETA: null,
      FECHA_EMBALAJE: null,
      TERMOGRAFO: 'TG-77',
      TEMPERATURA: -0.5,
      NUMERO_GUIA: '5531',
      EMISOR_GUIA: 'PLA/0002 - Planta Sur SpA',
    })
    // Sin predios con CSG → código de la Entidad; guía de la empresa → su nombre.
    expect(filas[3]).toMatchObject({ PRODUCTOR: 'PRO/0003', EMISOR_GUIA: 'Agrosan', NUMERO_GUIA: null })
  })
})

describe('generarFormatoBase prellenado (round-trip con el lector del Packing List)', () => {
  it('el lector recupera las filas prellenadas y la fecha en formato aceptado', async () => {
    const valoresPorFila = construirFilasFormatoPackingList(pallets, 'Agrosan')
    const buffer = await generarFormatoBase(template, {
      filas: valoresPorFila.length,
      guia: { EMISOR_GUIA: { opciones: ['PLA/0002 - Planta Sur SpA', 'Agrosan'] }, FECHA_EMBALAJE: { formatoFecha: true } },
      valoresPorFila,
      hojaInfo: { nombre: 'Embarque', filas: [['N° Instructivo', 'MAR-123']] },
    })

    const hoja = await cargarPrimeraHoja(Buffer.from(buffer as ArrayBuffer))
    expect(hoja.name).toBe('Datos')
    const { indicePorCampo, errores } = resolverMapeoColumnas(hoja, template)
    expect(errores).toEqual([])
    const filas = leerFilasPackingList(hoja, template, indicePorCampo)

    expect(filas).toHaveLength(4)
    expect(filas[0]).toMatchObject({
      fila: 3,
      numeroPallet: 'P-001',
      especie: 'Cereza',
      variedad: 'Lapins',
      categoria: 'Extra',
      calibre: 'JJ',
      articulo: 'EMB-5KG',
      cajas: '40',
      productor: '114802 - Fundo El Roble',
      etiqueta: 'Agrosan',
      termografo: '',
      numeroGuia: '',
      emisorGuia: '',
    })
    // La fecha vuelve como ISO (lo acepta parseFechaEmbalajeTexto).
    expect(filas[0].fechaEmbalaje).toMatch(/^2026-11-20T00:00:00(\.000)?Z$/)
    expect(filas[1]).toMatchObject({ calibre: 'JJJ', cajas: '20' })
    expect(filas[2]).toMatchObject({ temperatura: '-0.5', termografo: 'TG-77', numeroGuia: '5531', fechaEmbalaje: '', etiqueta: '' })
    expect(filas[3]).toMatchObject({ emisorGuia: 'Agrosan' })

    // Dropdown del Emisor conservado en las filas prellenadas + hoja informativa.
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as ArrayBuffer)
    const colEmisor = indicePorCampo.get('EMISOR_GUIA')!
    expect(wb.getWorksheet('Datos')!.getCell(3, colEmisor).dataValidation?.type).toBe('list')
    expect(wb.getWorksheet('Embarque')!.getCell(1, 2).value).toBe('MAR-123')
  })
})

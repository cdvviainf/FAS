import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { camposSchema } from '@agtechlive/data-norm'
import { PERFIL_RECEPCION_CAMPOS, PERFIL_RECEPCION_DESPACHO_CAMPOS, CAMPOS_RECEPCION } from '../src/modules/carga-asistida/perfil-recepcion.js'
import { generarExcelSistema, TEMPLATE_SISTEMA, TEMPLATE_SISTEMA_DESPACHO, textoParaMotor } from '../src/modules/carga-asistida/excel-sistema.js'
import { traducirMensaje } from '../src/modules/carga-asistida/validar-en-seco.js'
import { resolverMapeoColumnas, leerFilasCrudas } from '../src/modules/compras/recepciones/recepciones.excel.js'
import { CAMPOS_POR_TIPO } from '../src/modules/config/templates-carga/templates-carga.types.js'
import { hoyChile, parseFechaIso } from '../src/shared/fecha-chile.js'

// Carga asistida con DataNorm (Docs/carga-asistida/fas-integracion.md) — piezas
// puras: paridad del perfil, Excel de sistema y traducción de mensajes.

describe('Perfil de revisión fas-recepcion (§9.6)', () => {
  it('tiene exactamente los campos de CAMPOS_POR_TIPO.RECEPCION, todos de fila', () => {
    expect(PERFIL_RECEPCION_CAMPOS.map((c) => c.clave)).toEqual([...CAMPOS_POR_TIPO.RECEPCION])
    expect(PERFIL_RECEPCION_CAMPOS.every((c) => c.nivel === 'FILA')).toBe(true)
  })

  it('cumple el contrato de DataNorm (camposSchema de @agtechlive/data-norm)', () => {
    expect(camposSchema.safeParse(PERFIL_RECEPCION_CAMPOS).success).toBe(true)
  })

  it('el perfil ampliado es Recepción más los 4 datos opcionales de despacho', () => {
    expect(PERFIL_RECEPCION_DESPACHO_CAMPOS.map((c) => c.clave)).toEqual([
      ...CAMPOS_POR_TIPO.RECEPCION, 'NUMERO_GUIA', 'EMISOR_GUIA', 'TERMOGRAFO', 'TEMPERATURA',
    ])
    expect(PERFIL_RECEPCION_DESPACHO_CAMPOS.slice(-4)).toMatchObject([
      { clave: 'NUMERO_GUIA', obligatorio: false, nivel: 'FILA' },
      { clave: 'EMISOR_GUIA', obligatorio: false, nivel: 'FILA' },
      { clave: 'TERMOGRAFO', obligatorio: false, nivel: 'FILA' },
      { clave: 'TEMPERATURA', obligatorio: false, nivel: 'FILA' },
    ])
    expect(camposSchema.safeParse(PERFIL_RECEPCION_DESPACHO_CAMPOS).success).toBe(true)
  })

  it('PRODUCTOR es el predio (CSG): CODIGO sin maestro; CAJAS y NUMERO_PALLET son críticos', () => {
    const porClave = new Map(PERFIL_RECEPCION_CAMPOS.map((c) => [c.clave, c]))
    expect(porClave.get('PRODUCTOR')).toMatchObject({ tipo: 'CODIGO', obligatorio: true })
    expect(porClave.get('PRODUCTOR')?.maestro).toBeUndefined()
    expect(porClave.get('CAJAS')).toMatchObject({ tipo: 'ENTERO', critico: true })
    expect(porClave.get('NUMERO_PALLET')).toMatchObject({ critico: true })
  })
})

describe('Excel de sistema (§9.2)', () => {
  it('lo que genera FAS lo lee el lector del motor con el Template de sistema', async () => {
    const filas = [
      {
        origen: 0,
        valores: {
          NUMERO_PALLET: 'P-1', ESPECIE: 'UV', VARIEDAD: 'RG', CATEGORIA: 'CAT1', ARTICULO: 'ART', CALIBRE: 'XL',
          CAJAS: 80, PRODUCTOR: '114802', FECHA_EMBALAJE: '2026-12-01', ETIQUETA: null, PACKING: 'PACK', COMPLETO: true,
        },
      },
    ]
    const buffer = await generarExcelSistema(filas)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as never)
    const hoja = wb.worksheets[0]
    const { indicePorCampo, errores } = resolverMapeoColumnas(hoja, TEMPLATE_SISTEMA)
    expect(errores).toEqual([])
    const leidas = leerFilasCrudas(hoja, TEMPLATE_SISTEMA, indicePorCampo)
    expect(leidas).toHaveLength(1)
    expect(leidas[0]).toMatchObject({ numeroPallet: 'P-1', cajas: '80', productor: '114802', completo: 'SI', etiqueta: '', fechaEmbalaje: '2026-12-01' })
    expect(CAMPOS_RECEPCION.length).toBe(TEMPLATE_SISTEMA.campos.length)
  })

  it('textoParaMotor: null → vacío, booleano → SI/NO, número → texto', () => {
    expect(textoParaMotor(null)).toBe('')
    expect(textoParaMotor(false)).toBe('NO')
    expect(textoParaMotor(12)).toBe('12')
  })

  it('sin despacho omite las 4 columnas y con despacho las escribe y el motor las lee', async () => {
    const valores = {
      NUMERO_PALLET: 'P-2', ESPECIE: 'UV', VARIEDAD: 'RG', CATEGORIA: 'CAT1', ARTICULO: 'ART', CALIBRE: 'XL',
      CAJAS: 80, PRODUCTOR: '114802', FECHA_EMBALAJE: '2026-12-01', PACKING: 'PACK',
      NUMERO_GUIA: 'GD-9', EMISOR_GUIA: 'PROD', TERMOGRAFO: 'T-9', TEMPERATURA: -0.5,
    }
    const leerCabecera = async (conDespacho: boolean) => {
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(await generarExcelSistema([{ origen: 0, valores }], conDespacho) as never)
      return wb.worksheets[0]
    }

    const normal = await leerCabecera(false)
    expect(normal.getRow(1).values).not.toContain('NUMERO_GUIA')

    const despacho = await leerCabecera(true)
    expect(despacho.getRow(1).values).toEqual([undefined, ...CAMPOS_POR_TIPO.RECEPCION_DESPACHO])
    const { indicePorCampo, errores } = resolverMapeoColumnas(despacho, TEMPLATE_SISTEMA_DESPACHO)
    expect(errores).toEqual([])
    expect(leerFilasCrudas(despacho, TEMPLATE_SISTEMA_DESPACHO, indicePorCampo)[0]).toMatchObject({
      numeroGuia: 'GD-9', emisorGuia: 'PROD', termografo: 'T-9', temperatura: '-0.5',
    })
  })
})

describe('Traducción de mensajes del motor a celdas de DataNorm (§5.1)', () => {
  const filas = [
    { origen: 0, valores: { NUMERO_PALLET: 'A' } },
    { origen: 1, valores: { NUMERO_PALLET: 'B' } },
  ]

  it('"Fila N" (fila del Excel) → índice desde 0, con el campo del mensaje', () => {
    expect(traducirMensaje('Fila 3: Calibre "Z" no existe para la especie "Uva"', filas)).toEqual({
      fila: 1,
      campo: 'CALIBRE',
      mensaje: 'Fila 3: Calibre "Z" no existe para la especie "Uva"',
    })
    expect(traducirMensaje('Fila 2: el CSG "1" está en Predios de varios productores (A, B)', filas)).toMatchObject({ fila: 0, campo: 'PRODUCTOR' })
    expect(traducirMensaje('Fila 2: Nota de Calidad "X" no existe en el maestro', filas)).toMatchObject({ campo: 'NOTA_CALIDAD' })
  })

  it('"Pallet X" → primera fila de ese pallet; sin referencia → mensaje general', () => {
    expect(traducirMensaje('Pallet "B": trae más de un Productor distinto', filas)).toMatchObject({ fila: 1, campo: 'NUMERO_PALLET' })
    expect(traducirMensaje('La OC no admite esta especie', filas)).toEqual({ mensaje: 'La OC no admite esta especie' })
  })
})

describe('Fecha de la Recepción (D1)', () => {
  it('hoyChile usa el día calendario de Chile, no el de UTC', () => {
    // 2026-12-09 02:00 UTC = 2026-12-08 23:00 en Chile (verano, UTC-3).
    expect(hoyChile(new Date('2026-12-09T02:00:00Z')).toISOString().slice(0, 10)).toBe('2026-12-08')
  })
  it('parseFechaIso rechaza fechas inexistentes', () => {
    expect(parseFechaIso('2026-02-30')).toBeNull()
    expect(parseFechaIso('2026-12-08')?.toISOString()).toBe('2026-12-08T00:00:00.000Z')
  })
})

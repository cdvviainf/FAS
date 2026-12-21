import ExcelJS from 'exceljs'
import type { FilaFeedback, ValorFinal } from '@agtechlive/data-norm'
import { CAMPOS_RECEPCION, CAMPOS_RECEPCION_DESPACHO } from './perfil-recepcion.js'

// Template de sistema (Docs/carga-asistida/fas-integracion.md §3/§9.2): vive en
// memoria — columnas = claves de campo, cabecera en la fila 1 y datos desde la
// 2. FAS genera con él un Excel desde lo revisado en DataNorm y se lo entrega
// al motor de Recepción de siempre; la Recepción conserva su templateCargaId.

export const FILA_PRIMER_REGISTRO = 2

export const TEMPLATE_SISTEMA = {
  tieneCabecera: true,
  filaCabecera: 1,
  filaPrimerRegistro: FILA_PRIMER_REGISTRO,
  campos: CAMPOS_RECEPCION.map((campo) => ({ campo, columna: campo })),
}

// Modo de despacho RECEPCION (2026-12-20): mismas reglas, con los datos de
// despacho por pallet.
export const TEMPLATE_SISTEMA_DESPACHO = {
  ...TEMPLATE_SISTEMA,
  campos: CAMPOS_RECEPCION_DESPACHO.map((campo) => ({ campo, columna: campo })),
}

export function templateSistema(conDespacho: boolean) {
  return conDespacho ? TEMPLATE_SISTEMA_DESPACHO : TEMPLATE_SISTEMA
}

// Valor de DataNorm → texto que el motor sabe leer (FECHA ya viene YYYY-MM-DD;
// BOOLEANO de Completo → SI/NO).
export function textoParaMotor(valor: ValorFinal | undefined): string {
  if (valor == null) return ''
  if (typeof valor === 'boolean') return valor ? 'SI' : 'NO'
  return String(valor).trim()
}

export async function generarExcelSistema(filas: FilaFeedback[], conDespacho = false): Promise<Buffer> {
  const campos = conDespacho ? CAMPOS_RECEPCION_DESPACHO : CAMPOS_RECEPCION
  const wb = new ExcelJS.Workbook()
  const hoja = wb.addWorksheet('Recepcion')
  hoja.addRow([...campos])
  for (const f of filas) {
    hoja.addRow(campos.map((campo) => textoParaMotor(f.valores[campo])))
  }
  const buffer = await wb.xlsx.writeBuffer()
  return Buffer.from(buffer as ArrayBuffer)
}

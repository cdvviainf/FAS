import type { FilaFeedback, MensajeValidacion, TipoMensajeValidacion } from '@agtechlive/data-norm'
import { ValidationError } from '../../shared/errors.js'
import { validarCargaExcel, type RecepcionParaMotor } from '../compras/recepciones/recepciones.motor.js'
import { generarExcelSistema, textoParaMotor, templateSistema, FILA_PRIMER_REGISTRO } from './excel-sistema.js'
import { obtenerConfigDespacho } from '../config/empresas/despacho.js'

// Validación en seco de lo revisado en DataNorm (Docs/carga-asistida/
// fas-integracion.md §5.1): se genera el Excel con el Template de sistema y se
// pasa por las Etapas 1 a 3 del motor de Recepción, sin insertar. Los errores
// del motor se traducen a mensajes por celda ({ fila, campo, mensaje }) para la
// grilla de DataNorm; `fila` es el índice (desde 0) en `filas`.

const MAX_MENSAJES = 500
const MAX_LARGO = 500

// Etiqueta del campo en los mensajes del motor → clave del campo. Gana la que
// aparece primero en el mensaje ("Calibre "Z" no existe para la especie …" es
// del calibre); a igual posición, la más larga.
const ETIQUETAS_CAMPO: Array<[RegExp, string]> = [
  [/N° de Pallet|Pallet "/i, 'NUMERO_PALLET'],
  [/Nota de Calidad/i, 'NOTA_CALIDAD'],
  [/Nota de Condición/i, 'NOTA_CONDICION'],
  [/Fecha de Embalaje/i, 'FECHA_EMBALAJE'],
  [/Completo/i, 'COMPLETO'],
  [/Especie/i, 'ESPECIE'],
  [/Variedad/i, 'VARIEDAD'],
  [/Categoría/i, 'CATEGORIA'],
  [/Calibre/i, 'CALIBRE'],
  [/Artículo|Embalaje/i, 'ARTICULO'],
  [/Cajas/i, 'CAJAS'],
  [/CSG|Productor|Predio/i, 'PRODUCTOR'],
  [/Etiqueta/i, 'ETIQUETA'],
  [/Packing/i, 'PACKING'],
  // Datos de despacho (2026-12-20, modo RECEPCION).
  [/N° Gu[ií]a/i, 'NUMERO_GUIA'],
  [/Emisor/i, 'EMISOR_GUIA'],
  [/Term[oó]grafo/i, 'TERMOGRAFO'],
  [/Temperatura/i, 'TEMPERATURA'],
]

function recortar(m: string) {
  return m.length > MAX_LARGO ? `${m.slice(0, MAX_LARGO - 1)}…` : m
}

// "Fila N: …" (N = fila del Excel) → índice en `filas`; "Pallet "X": …" → la
// primera fila de ese pallet.
export function traducirMensaje(mensaje: string, filas: FilaFeedback[]): MensajeValidacion {
  const out: MensajeValidacion = { mensaje: recortar(mensaje) }
  const mFila = /^Fila (\d+):\s*(.*)$/s.exec(mensaje)
  if (mFila) {
    const indice = Number(mFila[1]) - FILA_PRIMER_REGISTRO
    if (indice >= 0 && indice < filas.length) out.fila = indice
  } else {
    const mPallet = /^Pallet "([^"]+)"/.exec(mensaje)
    if (mPallet) {
      const indice = filas.findIndex((f) => textoParaMotor(f.valores.NUMERO_PALLET) === mPallet[1])
      if (indice >= 0) out.fila = indice
    }
  }
  if (out.fila !== undefined) {
    const cuerpo = mFila ? mFila[2] : mensaje
    let mejor: { pos: number; largo: number; campo: string } | null = null
    for (const [re, campo] of ETIQUETAS_CAMPO) {
      const m = re.exec(cuerpo)
      if (!m) continue
      if (!mejor || m.index < mejor.pos || (m.index === mejor.pos && m[0].length > mejor.largo)) {
        mejor = { pos: m.index, largo: m[0].length, campo }
      }
    }
    if (mejor) out.campo = mejor.campo
  }
  return out
}

function textosDe(details: unknown, clave: 'diferencias' | 'advertencias'): string[] {
  if (!details || typeof details !== 'object') return []
  const v = (details as Record<string, unknown>)[clave]
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

function limitar(errores: MensajeValidacion[], advertencias: MensajeValidacion[]) {
  if (errores.length + advertencias.length <= MAX_MENSAJES) return { errores, advertencias }
  const e = errores.slice(0, MAX_MENSAJES - 1)
  const restantes = errores.length - e.length + advertencias.length
  const aviso = { mensaje: `Y ${restantes} mensaje(s) más: corrija los primeros y vuelva a validar.` }
  return e.length < errores.length || advertencias.length === 0
    ? { errores: [...e, aviso], advertencias: [] }
    : { errores: e, advertencias: [...advertencias.slice(0, MAX_MENSAJES - 1 - e.length), aviso] }
}

type Mensajes = { errores: MensajeValidacion[]; advertencias: MensajeValidacion[] }

// Tipo del mensaje para la pantalla de revisión de DataNorm (0.7.0): elige el
// color, la leyenda y el texto bajo la celda. Se deduce de los prefijos estables
// de FAS (fas-integracion.md §5.1.c y clasificar-no-reconocidos.ts); un mensaje
// sin prefijo conocido (p. ej. "Falta el N° de Pallet") va sin tipo (genérico).
export function tipoMensaje(mensaje: string): TipoMensajeValidacion | undefined {
  if (mensaje.startsWith('No existe en el maestro')) return 'NO_EXISTE'
  if (mensaje.startsWith('No coincide con')) return 'NO_COINCIDE_REFERENCIA'
  if (mensaje.startsWith('Revisar')) return 'REVISAR'
  return undefined
}

function conTipo(m: MensajeValidacion): MensajeValidacion {
  if (m.tipo) return m
  const tipo = tipoMensaje(m.mensaje)
  return tipo ? { ...m, tipo } : m
}

// `previos`: lo que clasificó clasificarNoReconocidos (lo leído y no
// reconocido, con el porqué). Sus errores reemplazan los del motor sobre la
// misma celda (el motor solo diría "falta"); nunca se descarta un error del
// motor por una advertencia.
export async function validarEnSeco(
  recepcion: RecepcionParaMotor,
  filas: FilaFeedback[],
  csgsEsperados: Set<string>,
  previos: Mensajes = { errores: [], advertencias: [] },
): Promise<Mensajes> {
  const motor = await validarConMotor(recepcion, filas, csgsEsperados)
  const celdasConError = new Set(previos.errores.filter((m) => m.fila !== undefined && m.campo).map((m) => `${m.fila}|${m.campo}`))
  const tapado = (m: MensajeValidacion) => m.fila !== undefined && !!m.campo && celdasConError.has(`${m.fila}|${m.campo}`)
  const { errores, advertencias } = limitar(
    [...previos.errores, ...motor.errores.filter((m) => !tapado(m))],
    [...previos.advertencias, ...motor.advertencias],
  )
  return { errores: errores.map(conTipo), advertencias: advertencias.map(conTipo) }
}

// Prefijos estables de los errores del motor (fas-integracion.md §5.1.c): los
// estructurales contra la OC (Etapa 3c) y los de maestros inexistentes (3a).
const PREFIJO_OC = 'No coincide con la OC: '
const PREFIJO_MAESTRO = 'No existe en el maestro: '

async function validarConMotor(
  recepcion: RecepcionParaMotor,
  filas: FilaFeedback[],
  csgsEsperados: Set<string>,
): Promise<Mensajes> {
  if (filas.length === 0) {
    return { errores: [{ mensaje: 'No hay filas para cargar' }], advertencias: [] }
  }
  // El motor corta la lectura en la primera fila sin N° de Pallet (fin de
  // tabla en un Excel real): acá eso se informa por fila en vez de perderla.
  const sinPallet = filas
    .map((f, i) => (textoParaMotor(f.valores.NUMERO_PALLET) === '' ? i : -1))
    .filter((i) => i >= 0)
  if (sinPallet.length > 0) {
    return { errores: sinPallet.map((fila) => ({ fila, campo: 'NUMERO_PALLET', mensaje: 'Falta el N° de Pallet' })), advertencias: [] }
  }

  // D12: la columna del productor identifica SIEMPRE el predio (CSG) de un
  // productor de la OC o de los Instructivos — nunca la entidad.
  const normalizar = (v: string) => v.trim().toUpperCase()
  const permitidos = new Set([...csgsEsperados].map(normalizar))
  const sinPredio = filas
    .map((f, i) => ({ i, v: textoParaMotor(f.valores.PRODUCTOR) }))
    .filter(({ v }) => v !== '' && !permitidos.has(normalizar(v)))
  if (sinPredio.length > 0) {
    return {
      errores: sinPredio.map(({ i, v }) => ({
        fila: i,
        campo: 'PRODUCTOR',
        mensaje: `No coincide con la referencia: "${v}" no es el CSG de un predio de los productores de la OC o de los Instructivos: el archivo debe identificar el predio (CSG)`,
      })),
      advertencias: [],
    }
  }

  // Modo de despacho RECEPCION (2026-12-20): el Excel de sistema lleva también
  // los datos de despacho por pallet.
  const conDespacho = (await obtenerConfigDespacho()).modo === 'RECEPCION'
  const excel = await generarExcelSistema(filas, conDespacho)
  try {
    const { advertencias } = await validarCargaExcel(recepcion, excel, templateSistema(conDespacho))
    return { errores: [], advertencias: advertencias.map((a) => traducirMensaje(a, filas)) }
  } catch (err) {
    if (err instanceof ValidationError) {
      const diferencias = textosDe(err.details, 'diferencias')
      const contraOc = /No coincide la OC/.test(err.message)
      const prefijo = (d: string) => (contraOc ? PREFIJO_OC : / no existe /.test(d) ? PREFIJO_MAESTRO : '')
      const errores =
        diferencias.length > 0
          ? diferencias.map((d) => {
              const m = traducirMensaje(d, filas)
              return { ...m, mensaje: recortar(`${prefijo(d)}${m.mensaje}`) }
            })
          : [{ mensaje: recortar(err.message) }]
      return { errores, advertencias: [] }
    }
    throw err
  }
}

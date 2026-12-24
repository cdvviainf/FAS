import { Prisma } from '@prisma/client'
import type { Faltante, Respuesta, RespuestaAccion, Resumen } from '@agtechlive/contrato-asistente'
import { BusinessError, ConflictError, NotFoundError, ValidationError } from '../../../shared/errors.js'
import * as stockService from '../../operaciones/stock/stock.service.js'
import type { LoteEditarInput } from '../../operaciones/stock/stock.types.js'
import * as recepcionesRepo from '../../compras/recepciones/recepciones.repository.js'
import * as stockRepo from '../../operaciones/stock/stock.repository.js'
import * as repo from '../asistente.repository.js'
import type { AccionAsistente, ContextoAccion } from '../asistente.types.js'

// Acción `stock.corregir_pallet` del Asistente (fas-integracion.md §5.3):
// corrige UN dato de un pallet en stock, por el mismo camino que la Edición de
// Stock (`stock.service.editarLote`, con todas sus validaciones). Sesión
// `SesionCarga` tipo CORRECCION_STOCK, origen ASISTENTE; refSistema = codigo.
//
//   proponer → pide lo que falte (pallet → dato → línea → valor) → antes/después
//   (LISTO_PARA_CONFIRMAR) → ejecutar → EJECUTADA.
//
// - El pallet se busca por N° de Pallet en la empresa y la temporada
//   predeterminada; varios → ELEGIR_OPCION. Sin coincidencia exacta, por los
//   últimos dígitos (≥ 2, solo pallets sin Embarque): 1 → ese; 2 a 10 →
//   ELEGIR_OPCION; más → pide más dígitos. Reservado/despachado → ERROR (D6: no
//   se ofrece eliminar).
// - Un dato por línea con varias líneas → ELEGIR_OPCION de la línea.
// - El valor se resuelve con las mismas búsquedas del motor de Recepción
//   (`find*ByTexto`, código o descripción); sin coincidencia → CONFIRMAR_VALOR
//   con alternativas.
// - Folio (2026-12-23): `numeroPallet` solo busca el pallet; el folio nuevo va
//   en `valorNuevo` (sin espacios). Igual al actual → se vuelve a preguntar;
//   repetido en otro pallet vigente de la temporada → ERROR recuperable.
// - `ejecutar` relee el pallet y cambia SOLO ese dato sobre el estado actual; si
//   el dato cambió desde la propuesta, no se aplica.

// `femenino`: concordancia en las preguntas ("¿Cuál es la nota de calidad
// correcta?"). Cajas y completo tienen preguntas propias.
export const CAMPOS = {
  calibre: { etiqueta: 'Calibre', linea: true, femenino: false },
  cajas: { etiqueta: 'Cajas', linea: true, femenino: true },
  variedad: { etiqueta: 'Variedad', linea: true, femenino: true },
  categoria: { etiqueta: 'Categoría', linea: true, femenino: true },
  etiqueta: { etiqueta: 'Etiqueta', linea: true, femenino: true },
  articulo: { etiqueta: 'Embalaje (artículo)', linea: true, femenino: false },
  notaCalidad: { etiqueta: 'Nota de calidad', linea: false, femenino: true },
  notaCondicion: { etiqueta: 'Nota de condición', linea: false, femenino: true },
  completo: { etiqueta: 'Pallet completo', linea: false, femenino: false },
  folio: { etiqueta: 'Folio', linea: false, femenino: false },
} as const
export type Campo = keyof typeof CAMPOS
const esCampo = (v: string): v is Campo => Object.hasOwn(CAMPOS, v)

/** "el calibre" / "la nota de calidad". */
const conArticulo = (c: Campo) => `${CAMPOS[c].femenino ? 'la' : 'el'} ${CAMPOS[c].etiqueta.toLowerCase()}`
/** "correcto" / "correcta", "válido" / "válida". */
const concordar = (c: Campo, masculino: string) => (CAMPOS[c].femenino ? masculino.replace(/o$/, 'a') : masculino)

/** "El pallet ya tiene 60 cajas." / "La nota de calidad del pallet ya es B." */
function yaTiene(c: Campo, actual: string): string {
  if (c === 'cajas') return `El pallet ya tiene ${actual} cajas.`
  if (c === 'completo') return `El pallet ya está marcado como ${actual === 'Sí' ? 'completo' : 'incompleto'}.`
  if (c === 'folio') return `El pallet ya tiene el folio ${actual}.`
  const nombre = conArticulo(c)
  return `${nombre[0].toUpperCase()}${nombre.slice(1)} del pallet ya es ${actual}.`
}

// Descripción de `campo` para la IA del Asistente: cada clave con su nombre y
// los sinónimos con que lo dice la gente (≤ 500 caracteres, contrato).
const DESCRIPCION_CAMPO =
  'Dato a corregir. calibre = Calibre; cajas = Cajas (cantidad); variedad = Variedad; ' +
  'categoria = Categoría de la fruta (p. ej. CAT 1, Extra); etiqueta = Etiqueta (marca); ' +
  'articulo = Embalaje / artículo; notaCalidad = Nota de calidad ("calidad", "nota", valores tipo A/B/C); ' +
  'notaCondicion = Nota de condición ("condición"); completo = Pallet completo (sí/no); ' +
  'folio = Folio o número del pallet ("folio", "número de pallet", "N° pallet").'

type Valor = { valor: number | boolean | string | null; texto: string }

type Propuesta = {
  numeroPallet?: string
  palletId?: number
  palletTexto?: string
  campo?: Campo
  lineaId?: number
  valorTexto?: string
  nuevo?: Valor
  antes?: Valor
  faltante?: Faltante
}

type Lote = Awaited<ReturnType<typeof stockService.obtenerLote>>
type Linea = Lote['lineas'][number]

type Paso =
  | { estado: 'FALTAN_DATOS'; cuerpo: Omit<RespuestaAccion, 'refSistema'> }
  | { estado: 'PROPUESTA'; cuerpo: Omit<RespuestaAccion, 'refSistema'> }
  | { estado: 'ERROR'; cuerpo: Omit<RespuestaAccion, 'refSistema'> }

// Búsqueda por los últimos dígitos del N° de Pallet: solo dígitos, mínimo 2;
// más de MAX_POR_SUFIJO coincidencias → se piden más dígitos.
const SUFIJO = /^\d{2,}$/
const MAX_POR_SUFIJO = 10

const SIN_NOTA = /^(sin nota|ninguna?|sin|nada|vac[ií]a?|-)$/i
const SI = /^(s[ií]|si|true|1|completo)$/i
const NO = /^(no|false|0|incompleto)$/i

const texto = (o: { codigo: string; descripcion: string }) =>
  o.descripcion && o.descripcion.trim().toUpperCase() !== o.codigo.trim().toUpperCase() ? `${o.codigo} · ${o.descripcion}` : o.codigo

async function describir(maestro: Parameters<typeof repo.describir>[0], id: number | null | undefined): Promise<string> {
  if (id == null) return 'Sin dato'
  const o = await repo.describir(maestro, id)
  return o ? texto(o) : `#${id}`
}

// ─── Valores ─────────────────────────────────────────────────────────────────

async function valorActual(lote: Lote, linea: Linea | null, campo: Campo): Promise<Valor> {
  switch (campo) {
    case 'cajas':
      return { valor: linea!.cajas, texto: String(linea!.cajas) }
    case 'completo':
      return { valor: lote.completo, texto: lote.completo ? 'Sí' : 'No' }
    case 'folio':
      return { valor: lote.numeroPallet, texto: lote.numeroPallet }
    case 'notaCalidad':
      return { valor: lote.notaCalidadId, texto: lote.notaCalidadId == null ? 'Sin nota' : await describir('notaCalidad', lote.notaCalidadId) }
    case 'notaCondicion':
      return { valor: lote.notaCondicionId, texto: lote.notaCondicionId == null ? 'Sin nota' : await describir('notaCondicion', lote.notaCondicionId) }
    case 'calibre':
      return { valor: linea!.calibreId, texto: await describir('calibre', linea!.calibreId) }
    case 'variedad':
      return { valor: linea!.variedadId, texto: await describir('variedad', linea!.variedadId) }
    case 'categoria':
      return { valor: linea!.categoriaId, texto: await describir('categoria', linea!.categoriaId) }
    case 'articulo':
      return { valor: linea!.articuloId, texto: await describir('articulo', linea!.articuloId) }
    case 'etiqueta':
      return { valor: linea!.etiquetaId, texto: await describir('etiqueta', linea!.etiquetaId) }
  }
}

/** Opciones válidas del valor (null = se pide como texto). */
async function opcionesValor(campo: Campo, linea: Linea | null): Promise<repo.Opcion[] | null> {
  switch (campo) {
    case 'calibre':
      return repo.listarCalibres(linea!.especieId)
    case 'variedad':
      return repo.listarVariedades(linea!.especieId)
    case 'categoria':
      return repo.listarCategorias(linea!.especieId)
    case 'etiqueta':
      return repo.etiquetasPermitidas(linea!.articuloId)
    case 'notaCalidad':
      return repo.listarNotasCalidad()
    case 'notaCondicion':
      return repo.listarNotasCondicion()
    default:
      return null
  }
}

async function resolver(campo: Campo, valor: string, linea: Linea | null): Promise<Valor | null> {
  const t = valor.trim()
  if (!t) return null
  const de = (o: { id: number; codigo: string; descripcion: string } | null | undefined): Valor | null =>
    o ? { valor: o.id, texto: texto(o) } : null
  switch (campo) {
    case 'cajas': {
      const n = Number(t.replace(/\s*cajas?$/i, ''))
      return Number.isInteger(n) && n > 0 && n <= 100_000 ? { valor: n, texto: String(n) } : null
    }
    case 'completo':
      return SI.test(t) ? { valor: true, texto: 'Sí' } : NO.test(t) ? { valor: false, texto: 'No' } : null
    case 'folio': {
      const folio = t.replace(/\s+/g, '')
      return folio.length <= 50 ? { valor: folio, texto: folio } : null
    }
    case 'calibre':
      return de(await recepcionesRepo.findCalibreByTexto(linea!.especieId, t))
    case 'variedad':
      return de(await recepcionesRepo.findVariedadByTexto(linea!.especieId, t))
    case 'categoria':
      return de(await recepcionesRepo.findCategoriaByTexto(linea!.especieId, t))
    case 'articulo':
      return de(await recepcionesRepo.findArticuloByTexto(t))
    case 'etiqueta': {
      const e = await recepcionesRepo.findEtiquetaByTexto(t)
      const permitidas = await repo.etiquetasPermitidas(linea!.articuloId)
      return e && permitidas.some((p) => p.id === e.id) ? de(e) : null
    }
    case 'notaCalidad':
      return SIN_NOTA.test(t) ? { valor: null, texto: 'Sin nota' } : de(await recepcionesRepo.findNotaCalidadByTexto(t))
    case 'notaCondicion':
      return SIN_NOTA.test(t) ? { valor: null, texto: 'Sin nota' } : de(await recepcionesRepo.findNotaCondicionByTexto(t))
  }
}

// ─── Faltantes ───────────────────────────────────────────────────────────────

const pedirPallet = (): Faltante => ({
  tipo: 'TEXTO_LIBRE',
  clave: 'numeroPallet',
  pregunta: '¿Qué pallet quiere corregir? Indique el N° de Pallet o sus últimos dígitos.',
  tipoValor: 'TEXTO',
})

const elegirCampo = (): Faltante => ({
  tipo: 'ELEGIR_OPCION',
  clave: 'campo',
  pregunta: '¿Qué dato del pallet quiere corregir?',
  opciones: (Object.keys(CAMPOS) as Campo[]).map((c) => ({ valor: c, etiqueta: CAMPOS[c].etiqueta })),
})

async function elegirLinea(lote: Lote): Promise<Faltante> {
  const opciones = await Promise.all(
    lote.lineas.map(async (l, i) => ({
      valor: String(l.id),
      etiqueta: `Línea ${i + 1}: ${await describir('variedad', l.variedadId)} · calibre ${await describir('calibre', l.calibreId)}`,
      detalle: `${l.cajas} cajas · ${await describir('articulo', l.articuloId)}`,
    })),
  )
  return { tipo: 'ELEGIR_OPCION', clave: 'linea', pregunta: `El pallet ${lote.numeroPallet} tiene varias líneas. ¿Cuál corrige?`, opciones }
}

async function pedirValor(campo: Campo, linea: Linea | null): Promise<Faltante> {
  const nombre = conArticulo(campo)
  const correcto = concordar(campo, 'correcto')
  if (campo === 'completo') {
    return {
      tipo: 'ELEGIR_OPCION',
      clave: 'valorNuevo',
      pregunta: '¿El pallet está completo?',
      opciones: [
        { valor: 'si', etiqueta: 'Sí, completo' },
        { valor: 'no', etiqueta: 'No, incompleto' },
      ],
    }
  }
  if (campo === 'cajas') return { tipo: 'TEXTO_LIBRE', clave: 'valorNuevo', pregunta: '¿Cuántas cajas tiene?', tipoValor: 'NUMERO' }
  if (campo === 'folio') return { tipo: 'TEXTO_LIBRE', clave: 'valorNuevo', pregunta: '¿Cuál es el folio nuevo?', tipoValor: 'TEXTO' }
  const opciones = await opcionesValor(campo, linea)
  if (opciones && opciones.length > 0 && opciones.length <= 100) {
    const sinNota = campo === 'notaCalidad' || campo === 'notaCondicion' ? [{ valor: 'sin nota', etiqueta: 'Sin nota' }] : []
    return {
      tipo: 'ELEGIR_OPCION',
      clave: 'valorNuevo',
      pregunta: `¿Cuál es ${nombre} ${correcto}?`,
      opciones: [...opciones.map((o) => ({ valor: o.codigo, etiqueta: texto(o) })), ...sinNota].slice(0, 100),
    }
  }
  return { tipo: 'TEXTO_LIBRE', clave: 'valorNuevo', pregunta: `¿Cuál es ${nombre} ${correcto}? (código o descripción)`, tipoValor: 'TEXTO' }
}

async function confirmarValor(campo: Campo, leido: string, linea: Linea | null): Promise<Faltante> {
  const nombre = CAMPOS[campo].etiqueta.toLowerCase()
  const valido = concordar(campo, 'válido')
  const opciones = (await opcionesValor(campo, linea)) ?? []
  return {
    tipo: 'CONFIRMAR_VALOR',
    clave: 'valorNuevo',
    pregunta:
      campo === 'cajas'
        ? `«${leido}» no es una cantidad de cajas válida. ¿Cuántas cajas tiene?`
        : campo === 'folio'
          ? `«${leido}» no es un folio válido (hasta 50 caracteres). ¿Cuál es el folio nuevo?`
          : `No encontré «${leido}» como ${nombre} ${valido} para este pallet. ¿Cuál es?`,
    valorLeido: leido.slice(0, 500),
    ...(opciones.length > 0 ? { alternativas: opciones.slice(0, 50).map((o) => o.codigo) } : {}),
    tipoValor: campo === 'cajas' ? 'NUMERO' : 'TEXTO',
  }
}

// ─── Avance de la conversación ───────────────────────────────────────────────

function faltan(p: Propuesta, faltante: Faltante, mensaje?: string): Paso {
  p.faltante = faltante
  return { estado: 'FALTAN_DATOS', cuerpo: { estado: 'FALTAN_DATOS', faltante, ...(mensaje ? { mensaje } : {}) } }
}

/** Error recuperable: se informa y se repite la misma pregunta. */
function recuperable(p: Propuesta, faltante: Faltante, code: string, message: string): Paso {
  p.faltante = faltante
  return { estado: 'FALTAN_DATOS', cuerpo: { estado: 'ERROR', error: { code, message }, faltante } }
}

function terminalError(code: string, message: string): Paso {
  return { estado: 'ERROR', cuerpo: { estado: 'ERROR', error: { code, message } } }
}

function resumen(p: Propuesta, lote: Lote, linea: Linea | null, ejecutada: boolean): Resumen {
  const indice = linea ? lote.lineas.findIndex((l) => l.id === linea.id) + 1 : 0
  return {
    titulo: ejecutada ? `Pallet ${lote.numeroPallet} corregido` : `Corregir el pallet ${lote.numeroPallet}`,
    campos: [
      { etiqueta: 'Pallet', valor: p.palletTexto ?? lote.numeroPallet },
      ...(linea && lote.lineas.length > 1 ? [{ etiqueta: 'Línea', valor: String(indice) }] : []),
      { etiqueta: 'Dato', valor: CAMPOS[p.campo!].etiqueta },
      { etiqueta: 'Antes', valor: p.antes!.texto },
      { etiqueta: 'Después', valor: p.nuevo!.texto },
    ],
  }
}

async function obtenerLote(id: number): Promise<Lote | null> {
  try {
    return await stockService.obtenerLote(id)
  } catch (err) {
    if (err instanceof NotFoundError) return null
    throw err
  }
}

const MENSAJE_EMBARCADO = 'No se puede editar un lote reservado a un Embarque o ya despachado'

async function avanzar(ctx: ContextoAccion, p: Propuesta): Promise<Paso> {
  if (ctx.temporadaId == null) return terminalError('SIN_TEMPORADA', 'La empresa no tiene una temporada predeterminada en FAS.')
  if (p.palletId == null) {
    if (!p.numeroPallet) return faltan(p, pedirPallet())
    const buscado = p.numeroPallet
    let pallets = await repo.buscarPallets(buscado, ctx.temporadaId)
    let porSufijo = false
    // Sin coincidencia exacta: los últimos dígitos ("el que termina en 658").
    if (pallets.length === 0 && SUFIJO.test(buscado)) {
      pallets = await repo.buscarPalletsPorSufijo(buscado, ctx.temporadaId, MAX_POR_SUFIJO + 1)
      porSufijo = true
      if (pallets.length > MAX_POR_SUFIJO) {
        const total = await repo.contarPalletsPorSufijo(buscado, ctx.temporadaId)
        p.numeroPallet = undefined
        return faltan(p, pedirPallet(), `Hay ${total} pallets que terminan en ${buscado}; escriba más dígitos.`)
      }
    }
    if (pallets.length === 0) {
      p.numeroPallet = undefined
      return faltan(p, pedirPallet(), `No encontré el pallet «${buscado}» en la temporada vigente.`)
    }
    if (pallets.length > 1) {
      return faltan(p, {
        tipo: 'ELEGIR_OPCION',
        clave: 'pallet',
        pregunta: porSufijo
          ? `Hay ${pallets.length} pallets que terminan en ${buscado}. ¿Cuál es?`
          : `Hay ${pallets.length} pallets con el N° ${buscado}. ¿Cuál es?`,
        opciones: pallets.map((x) => ({
          valor: String(x.id),
          etiqueta: `${x.numeroPallet} · ${x.productor.descripcion}`,
          detalle: `Recepción ${x.recepcion.numero}${x.embarqueId != null ? ' · reservado a un Embarque' : ''}`,
        })),
      })
    }
    p.palletId = pallets[0].id
    p.palletTexto = `${pallets[0].numeroPallet} · ${pallets[0].productor.descripcion}`
  }

  const lote = await obtenerLote(p.palletId)
  if (!lote) {
    p.palletId = undefined
    p.numeroPallet = undefined
    return faltan(p, pedirPallet(), 'Ese pallet ya no está en stock.')
  }
  if (lote.embarqueId != null) return terminalError('PALLET_EMBARCADO', `${MENSAJE_EMBARCADO} (pallet ${lote.numeroPallet}).`)
  p.palletTexto ??= lote.numeroPallet

  if (!p.campo) return faltan(p, elegirCampo())

  let linea: Linea | null = null
  if (CAMPOS[p.campo].linea) {
    if (p.lineaId == null && lote.lineas.length === 1) p.lineaId = lote.lineas[0].id
    linea = lote.lineas.find((l) => l.id === p.lineaId) ?? null
    if (!linea) {
      p.lineaId = undefined
      return faltan(p, await elegirLinea(lote))
    }
  }

  p.antes = await valorActual(lote, linea, p.campo)
  if (!p.nuevo) {
    if (!p.valorTexto) return faltan(p, await pedirValor(p.campo, linea))
    const resuelto = await resolver(p.campo, p.valorTexto, linea)
    const leido = p.valorTexto
    p.valorTexto = undefined
    if (!resuelto) return faltan(p, await confirmarValor(p.campo, leido, linea))
    p.nuevo = resuelto
  }
  if (p.nuevo.valor === p.antes.valor) {
    const actual = p.antes.texto
    p.nuevo = undefined
    return faltan(p, await pedirValor(p.campo, linea), yaTiene(p.campo, actual))
  }
  if (p.campo === 'folio' && (await stockRepo.existeOtroPalletConFolio(lote.id, p.nuevo.texto, lote.temporadaId))) {
    const folio = p.nuevo.texto
    p.nuevo = undefined
    return recuperable(p, await pedirValor(p.campo, linea), 'FOLIO_REPETIDO', `El folio ${folio} ya lo tiene otro pallet de la temporada.`)
  }
  // Misma validación que editarLote, sin guardar (2026-12-24): si la Edición de
  // Stock rechazaría el cambio, se informa ahora y no recién al Confirmar.
  try {
    await stockService.validarEdicionLote(lote.id, await armarInput(lote, p))
  } catch (err) {
    if (err instanceof ValidationError || err instanceof NotFoundError) return terminalError('CORRECCION_RECHAZADA', err.message)
    throw err
  }
  p.faltante = undefined
  return { estado: 'PROPUESTA', cuerpo: { estado: 'LISTO_PARA_CONFIRMAR', resumen: resumen(p, lote, linea, false) } }
}

/** Aplica una respuesta al faltante en curso; devuelve un mensaje si no sirve. */
function aplicarRespuesta(p: Propuesta, r: Respuesta): string | null {
  const f = p.faltante!
  const valor = r.tipo === 'OPCION' || r.tipo === 'VALOR' ? r.valor.trim() : ''
  const enOpciones = f.tipo === 'ELEGIR_OPCION' && f.opciones.some((o) => o.valor === valor)
  switch (f.clave) {
    case 'numeroPallet':
      if (!valor) return 'Indique el N° de Pallet.'
      p.numeroPallet = valor.slice(0, 50)
      p.palletId = undefined
      return null
    case 'pallet':
      if (r.tipo !== 'OPCION' || !enOpciones) return 'Elija uno de los pallets de la lista.'
      p.palletId = Number(valor)
      p.palletTexto = f.tipo === 'ELEGIR_OPCION' ? f.opciones.find((o) => o.valor === valor)?.etiqueta : undefined
      return null
    case 'campo':
      if (!esCampo(valor)) return 'Elija uno de los datos de la lista.'
      p.campo = valor
      return null
    case 'linea':
      if (r.tipo !== 'OPCION' || !enOpciones) return 'Elija una de las líneas de la lista.'
      p.lineaId = Number(valor)
      return null
    case 'valorNuevo':
      if (!valor) return 'Indique el valor correcto.'
      p.valorTexto = valor
      p.nuevo = undefined
      return null
    default:
      return 'Respuesta inesperada.'
  }
}

// ─── Sesión ──────────────────────────────────────────────────────────────────

const TIPO = 'CORRECCION_STOCK' as const
const json = (v: unknown) => v as Prisma.InputJsonValue

async function sesionDe(ctx: ContextoAccion, refSistema: string) {
  const s = await repo.getSesionPorCodigo(refSistema, ctx.userId, TIPO)
  if (!s) throw new NotFoundError('Propuesta', refSistema)
  return s
}

const conRef = (refSistema: string, cuerpo: Omit<RespuestaAccion, 'refSistema'>): RespuestaAccion => ({ refSistema, ...cuerpo })

function fueCarrera(): never {
  throw new ConflictError('La propuesta cambió mientras se procesaba; reintente.')
}

export const corregirPallet: AccionAsistente = {
  manifiesto: {
    nombre: 'stock.corregir_pallet',
    titulo: 'Corregir un pallet',
    descripcion:
      'Corregir un dato de un pallet en stock: calibre, cajas, variedad, categoría de la fruta, etiqueta (marca), ' +
      'embalaje (artículo), nota de calidad ("calidad", "nota", A/B/C), nota de condición ("condición"), si está completo ' +
      'o su folio (N° de pallet). ' +
      'El pallet se indica por su N° de Pallet o por sus últimos dígitos. No elimina pallets.',
    ejemplos: [
      'dejar el pallet 176943012658 en calidad B',
      'el pallet 176943012658 tiene 60 cajas',
      'cambiar el calibre del pallet 176943012658 a XL',
      'el pallet que termina en 658 es variedad Santina',
      'la condición del pallet 176943012658 es 2',
      'cambiar el folio del pallet 176943012658 a 176943012659',
    ],
    parametros: {
      type: 'object',
      properties: {
        numeroPallet: { type: 'string', description: 'N° de Pallet actual del pallet a corregir (para buscarlo), completo o sus últimos dígitos' },
        campo: { type: 'string', enum: Object.keys(CAMPOS), description: DESCRIPCION_CAMPO },
        valorNuevo: { type: 'string', description: 'Valor correcto (código o descripción; para folio, el folio nuevo)' },
      },
      additionalProperties: false,
    },
    aceptaAdjuntos: false,
  },
  permiso: { item: 'OPER_STOCK_EDICION', nivel: 'TOTAL' },

  async proponer(ctx, s) {
    const existente = await repo.getSesionPorClave(ctx.userId, TIPO, s.claveIdempotencia)
    if (existente) return { status: 200, respuesta: existente.ultimaRespuesta as unknown as RespuestaAccion }

    const p: Propuesta = {}
    const prm = s.parametros
    if (typeof prm.numeroPallet === 'string' && prm.numeroPallet.trim()) p.numeroPallet = prm.numeroPallet.trim().slice(0, 50)
    else if (typeof prm.numeroPallet === 'number') p.numeroPallet = String(prm.numeroPallet)
    if (typeof prm.campo === 'string' && esCampo(prm.campo)) p.campo = prm.campo
    if ((typeof prm.valorNuevo === 'string' && prm.valorNuevo.trim()) || typeof prm.valorNuevo === 'number') {
      p.valorTexto = String(prm.valorNuevo).trim()
    }
    if (ctx.temporadaId == null) throw new ValidationError('La empresa no tiene una temporada predeterminada en FAS.')

    const paso = await avanzar(ctx, p)
    let sesion: repo.SesionAsistente
    try {
      sesion = await repo.crearSesion({
        tipo: TIPO,
        temporadaId: ctx.temporadaId,
        usuarioId: ctx.userId,
        claveIdempotencia: s.claveIdempotencia,
        estado: paso.estado,
        propuesta: json(p),
        palletId: p.palletId ?? null,
        ultimaRespuesta: json(conRef('-', paso.cuerpo)),
      })
    } catch (err) {
      // Carrera con la misma clave: devuelve la sesión que ganó.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const otra = await repo.getSesionPorClave(ctx.userId, TIPO, s.claveIdempotencia)
        if (otra) return { status: 200, respuesta: otra.ultimaRespuesta as unknown as RespuestaAccion }
      }
      throw err
    }
    const respuesta = conRef(sesion.codigo, paso.cuerpo)
    if (!(await repo.actualizarSesion(sesion, [paso.estado], { ultimaRespuesta: json(respuesta) }, ctx.userId))) fueCarrera()
    return { status: 200, respuesta }
  },

  async responder(ctx, refSistema, respuesta, claveIdempotencia) {
    const s = await sesionDe(ctx, refSistema)
    const previas = (s.respuestasPorClave ?? {}) as Record<string, RespuestaAccion>
    if (previas[claveIdempotencia]) return previas[claveIdempotencia]
    if (s.estado !== 'FALTAN_DATOS') throw new BusinessError('NO_EDITABLE', 'La propuesta no espera respuestas.', 409)
    const p = (s.propuesta ?? {}) as Propuesta
    if (!p.faltante || respuesta.clave !== p.faltante.clave) {
      throw new BusinessError('CLAVE_INESPERADA', `Se esperaba la respuesta a "${p.faltante?.clave ?? '—'}".`, 409)
    }

    const problema = aplicarRespuesta(p, respuesta)
    let estado: Paso['estado']
    let resultado: RespuestaAccion
    if (problema) {
      // Recuperable: se repite la misma pregunta (servicio-asistente.md §5.2 paso 5).
      estado = 'FALTAN_DATOS'
      resultado = { refSistema, estado: 'ERROR', error: { code: 'RESPUESTA_INVALIDA', message: problema }, faltante: p.faltante }
    } else {
      const paso = await avanzar(ctx, p)
      estado = paso.estado
      resultado = conRef(refSistema, paso.cuerpo)
    }
    const ok = await repo.actualizarSesion(
      s,
      ['FALTAN_DATOS'],
      {
        estado,
        propuesta: json(p),
        palletId: p.palletId ?? null,
        respuestasPorClave: json({ ...previas, [claveIdempotencia]: resultado }),
        ultimaRespuesta: json(resultado),
      },
      ctx.userId,
    )
    if (!ok) fueCarrera()
    return resultado
  },

  async ejecutar(ctx, refSistema, _aceptarAdvertencias, claveIdempotencia) {
    const s = await sesionDe(ctx, refSistema)
    if (s.claveEjecucion === claveIdempotencia && (s.estado === 'CARGADA' || s.estado === 'ERROR')) {
      return s.ultimaRespuesta as unknown as RespuestaAccion
    }
    if (s.estado === 'CARGADA') throw new BusinessError('YA_EJECUTADA', 'La corrección ya se aplicó.', 409)
    if (s.estado === 'CONFIRMANDO') throw new BusinessError('EN_CURSO', 'La corrección se está aplicando; reintente en unos segundos.', 409)
    if (s.estado !== 'PROPUESTA') throw new BusinessError('NO_LISTA', 'La propuesta todavía no está lista para confirmar.', 409)

    // Reclamo atómico: una sola ejecución aunque lleguen dos a la vez.
    if (!(await repo.actualizarSesion(s, ['PROPUESTA'], { estado: 'CONFIRMANDO', claveEjecucion: claveIdempotencia }, ctx.userId))) {
      fueCarrera()
    }
    const enCurso = (await repo.getSesion(s.id))!
    const p = (s.propuesta ?? {}) as Propuesta

    const cerrar = async (estado: 'CARGADA' | 'ERROR', r: RespuestaAccion) => {
      await repo.actualizarSesion(enCurso, ['CONFIRMANDO'], { estado, ultimaRespuesta: json(r) }, ctx.userId)
      return r
    }
    const error = (code: string, message: string) => cerrar('ERROR', { refSistema, estado: 'ERROR', error: { code, message } })

    try {
      const lote = await obtenerLote(p.palletId!)
      if (!lote) return await error('PALLET_NO_ENCONTRADO', 'El pallet ya no está en stock.')
      if (lote.embarqueId != null) return await error('PALLET_EMBARCADO', `${MENSAJE_EMBARCADO} (pallet ${lote.numeroPallet}).`)
      const linea = CAMPOS[p.campo!].linea ? (lote.lineas.find((l) => l.id === p.lineaId) ?? null) : null
      if (CAMPOS[p.campo!].linea && !linea) return await error('LINEA_NO_ENCONTRADA', 'La línea del pallet ya no existe.')
      const actual = await valorActual(lote, linea, p.campo!)
      if (actual.valor !== p.antes!.valor) {
        return await error(
          'PALLET_MODIFICADO',
          `El ${CAMPOS[p.campo!].etiqueta.toLowerCase()} del pallet cambió a ${actual.texto} desde la propuesta; no se aplicó la corrección.`,
        )
      }
      await stockService.editarLote(lote.id, await armarInput(lote, p), ctx.userId)
      const despues = (await obtenerLote(lote.id)) ?? lote
      return await cerrar('CARGADA', {
        refSistema,
        estado: 'EJECUTADA',
        mensaje: `Listo: ${CAMPOS[p.campo!].etiqueta.toLowerCase()} del pallet ${lote.numeroPallet} corregido.`,
        resumen: resumen(p, despues, linea, true),
      })
    } catch (err) {
      // Rechazo de negocio (validaciones de editarLote): terminal, con su mensaje.
      if (err instanceof ValidationError || err instanceof NotFoundError) return error('CORRECCION_RECHAZADA', err.message)
      // Falla técnica: la propuesta vuelve a quedar lista para reintentar.
      const actual = await repo.getSesion(s.id)
      if (actual) await repo.actualizarSesion(actual, ['CONFIRMANDO'], { estado: 'PROPUESTA', claveEjecucion: null }, ctx.userId)
      throw err
    }
  },

  async descartar(ctx, refSistema) {
    const s = await sesionDe(ctx, refSistema)
    if (s.estado === 'DESCARTADA') return
    if (s.estado === 'CARGADA') throw new BusinessError('YA_EJECUTADA', 'La corrección ya se aplicó.', 409)
    if (s.estado === 'CONFIRMANDO') throw new BusinessError('EN_CURSO', 'La corrección se está aplicando.', 409)
    if (!(await repo.actualizarSesion(s, [s.estado], { estado: 'DESCARTADA' }, ctx.userId))) fueCarrera()
  },
}

/** El lote completo tal como está, cambiando SOLO el dato corregido. */
async function armarInput(lote: Lote, p: Propuesta): Promise<LoteEditarInput> {
  const input: LoteEditarInput = {
    notaCalidadId: lote.notaCalidadId,
    notaCondicionId: lote.notaCondicionId,
    completo: lote.completo,
    lineas: lote.lineas.map((l) => ({
      id: l.id,
      especieId: l.especieId,
      variedadId: l.variedadId,
      categoriaId: l.categoriaId,
      articuloId: l.articuloId,
      calibreId: l.calibreId,
      cajas: l.cajas,
      fechaEmbalaje: l.fechaEmbalaje,
      etiquetaId: l.etiquetaId,
      packingId: l.packingId,
      predioId: l.predioId,
    })),
  }
  const nuevo = p.nuevo!.valor
  const l = input.lineas.find((x) => x.id === p.lineaId)
  switch (p.campo!) {
    case 'notaCalidad':
      input.notaCalidadId = nuevo as number | null
      break
    case 'notaCondicion':
      input.notaCondicionId = nuevo as number | null
      break
    case 'completo':
      input.completo = nuevo as boolean
      break
    case 'folio':
      input.numeroPallet = nuevo as string
      break
    case 'cajas':
      l!.cajas = nuevo as number
      break
    case 'calibre':
      l!.calibreId = nuevo as number
      break
    case 'variedad':
      l!.variedadId = nuevo as number
      break
    case 'categoria':
      l!.categoriaId = nuevo as number
      break
    case 'etiqueta':
      l!.etiquetaId = nuevo as number
      break
    case 'articulo': {
      l!.articuloId = nuevo as number
      // Si la etiqueta actual no es del embalaje nuevo, se deja vacía: con una
      // sola etiqueta permitida, editarLote la hereda; con varias, la exige.
      const permitidas = await repo.etiquetasPermitidas(nuevo as number)
      if (!permitidas.some((e) => e.id === l!.etiquetaId)) l!.etiquetaId = null
      break
    }
  }
  return input
}

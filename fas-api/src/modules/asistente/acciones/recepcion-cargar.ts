import { Prisma } from '@prisma/client'
import { ErrorDataNorm, type Campo as CampoDataNorm, type Extraccion, type FilaFeedback, type ValorFinal } from '@agtechlive/data-norm'
import type { Faltante, Respuesta, RespuestaAccion, Resumen, ValoresParametros } from '@agtechlive/contrato-asistente'
import { env } from '../../../config/env.js'
import { empresaContext } from '../../../lib/empresa-context.js'
import { auditoriaContext } from '../../../lib/auditoria/auditoria-context.js'
import { logger } from '../../../lib/logger.js'
import { BusinessError, ConflictError, NotFoundError, ValidationError } from '../../../shared/errors.js'
import { hoyChile, parseFechaIso } from '../../../shared/fecha-chile.js'
import * as recepcionesService from '../../compras/recepciones/recepciones.service.js'
import * as recepcionesRepo from '../../compras/recepciones/recepciones.repository.js'
import type { RecepcionParaMotor } from '../../compras/recepciones/recepciones.motor.js'
import { CAMPO_TEMPLATE_CARGA_LABELS } from '../../config/templates-carga/templates-carga.types.js'
import { clienteDataNorm, espacioDeEmpresa, obtenerConfigExtraccion } from '../../carga-asistida/cliente-datanorm.js'
import { CAMPOS_RECEPCION, PERFIL_RECEPCION_CAMPOS } from '../../carga-asistida/perfil-recepcion.js'
import { armarValoresValidos } from '../../carga-asistida/valores-validos.js'
import { validarEnSeco } from '../../carga-asistida/validar-en-seco.js'
import { generarExcelSistema, textoParaMotor, TEMPLATE_SISTEMA } from '../../carga-asistida/excel-sistema.js'
import * as repo from '../asistente.repository.js'
import type { AccionAsistente, ContextoAccion } from '../asistente.types.js'

// Acción `recepcion.cargar` del Asistente (Etapa 2.4b; fas-integracion.md
// §5.1.b, §5.3, §5.4; contrato viain-ia servicio-asistente.md §4.2 y §9.3).
//
//   proponer (multipart con el documento) → 202 PROCESANDO: la sesión guarda el
//   archivo y lanza la extracción directa en DataNorm (POST /v1/extracciones,
//   claveIdempotencia = código de la sesión). `estado` la sigue (el Asistente
//   consulta cada 2 s): al completar, FAS resuelve la cabecera y valida las
//   filas en seco con el motor de Recepción → faltantes → LISTO_PARA_CONFIRMAR.
//   `ejecutar` CREA la Recepción y carga las líneas por el mismo camino que la
//   carga asistida web (Excel del Template de sistema → motor), y después envía
//   el feedback a DataNorm (un fallo nunca revierte la Recepción).
//
// Reglas: solo modo COMPRA (D9); nada se escribe sin `ejecutar` (R1); el motor
// es la barrera (R2); FAS resuelve todos los ids (R3); CAJAS y N° de Pallet
// leídos con confianza distinta de ALTA se confirman (R4); temporada = la
// predeterminada de la empresa (R5); idempotencia de proponer/responder/
// ejecutar (R6).
//
// La extracción se sigue desde `estado` (y un primer intento en segundo plano
// al proponer) en vez de webhook + job de respaldo: el Asistente ya consulta
// `estado` cada 2 s y su worker retoma las consultas perdidas (§9.3).

const TIPO = 'RECEPCION' as const
const ACCION = 'recepcion.cargar'
const ESPERA_MAXIMA_EXTRACCION_MS = 10 * 60_000
const CRITICOS = ['NUMERO_PALLET', 'CAJAS'] as const

type Confianza = 'ALTA' | 'MEDIA' | 'BAJA'
// `candidatos`: códigos que DataNorm propone cuando no pudo fijar la celda.
type Meta = { confianza: Confianza; fuente: string; leido?: string; candidatos?: string[] }
type Fila = { origen: number | null; valores: Record<string, ValorFinal>; meta: Record<string, Meta> }

type Cabecera = {
  productorTexto?: string
  productorId?: number
  productorCodigo?: string
  productorNombre?: string
  ordenCompraTexto?: string
  ordenCompraId?: number
  ordenCompraNumero?: string
  plantaTexto?: string
  plantaId?: number
  plantaCodigo?: string
  plantaNombre?: string
  direccionPlantaId?: number
  fechaTexto?: string
  fechaRecepcion?: string // YYYY-MM-DD
}

type Propuesta = {
  textoOriginal: string
  parametros: ValoresParametros
  extraccionId?: number
  cabecera: Cabecera
  filas?: Fila[] // undefined mientras DataNorm lee el documento
  advertenciasAceptadas?: string[]
  /** Celdas críticas ya confirmadas por el usuario ("CAJAS.3"). */
  confirmadas?: string[]
  faltante?: Faltante
  /** Campos de fila sin columna en el documento que DataNorm espera que se decidan (1.R11). */
  columnasPendientes?: string[]
  /** Solo durante `ejecutar` con aceptarAdvertencias=true. */
  aceptarTodas?: boolean
}

type Cuerpo = Omit<RespuestaAccion, 'refSistema'>
type Paso = { estado: 'FALTAN_DATOS' | 'PROPUESTA' | 'ERROR'; cuerpo: Cuerpo }

const json = (v: unknown) => v as Prisma.InputJsonValue
const etiquetaCampo = (campo: string) => (campo === 'PRODUCTOR' ? 'Predio (CSG)' : (CAMPO_TEMPLATE_CARGA_LABELS[campo] ?? campo))
const recortar = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1)}…` : t)

// ─── Tipo de documento de la extracción directa (§9.6) ───────────────────────

const CAMPOS_CABECERA: CampoDataNorm[] = [
  { clave: 'productor', etiqueta: 'Productor', tipo: 'CODIGO', nivel: 'CABECERA', obligatorio: false, critico: false, sinonimos: ['Agricultor', 'Proveedor'] },
  { clave: 'ordenCompra', etiqueta: 'Orden de compra', tipo: 'CODIGO', nivel: 'CABECERA', obligatorio: false, critico: false, sinonimos: ['OC', 'N° OC'] },
  { clave: 'planta', etiqueta: 'Planta', tipo: 'CODIGO', nivel: 'CABECERA', obligatorio: false, critico: false, sinonimos: ['Planta de destino', 'Frigorífico'] },
  { clave: 'fechaRecepcion', etiqueta: 'Fecha de recepción', tipo: 'FECHA', nivel: 'CABECERA', obligatorio: false, critico: false, sinonimos: ['Fecha'] },
]

const TIPO_DOCUMENTO = {
  clave: 'fas-recepcion-asistente',
  descripcion: 'Recepción de fruta (FAS): pallets de un productor para una OC',
  campos: [...CAMPOS_CABECERA, ...PERFIL_RECEPCION_CAMPOS],
}

// ─── Utilidades de celdas ────────────────────────────────────────────────────

const vacio = (v: ValorFinal | undefined) => v == null || (typeof v === 'string' && v.trim() === '')
const textoCelda = (v: ValorFinal | undefined) => textoParaMotor(v)
const numeroPallet = (f: Fila, i: number) => textoCelda(f.valores.NUMERO_PALLET) || `fila ${i + 1}`

function fechaIso(texto: string | undefined): string | null {
  if (!texto) return null
  const t = texto.trim()
  if (parseFechaIso(t)) return t
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t)
  if (m) {
    const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
    return parseFechaIso(iso) ? iso : null
  }
  if (/^hoy$/i.test(t)) return hoyChile().toISOString().slice(0, 10)
  return null
}

type Listas = Awaited<ReturnType<typeof armarValoresValidos>>

/** Valores válidos del campo para la fila (por especie cuando corresponde). */
function opcionesDe(listas: Listas, campo: string, fila?: Fila) {
  const especie = fila ? textoCelda(fila.valores.ESPECIE).toUpperCase() : ''
  const delCampo = listas.filter((l) => l.campo === campo)
  const conAmbito = delCampo.filter((l) => l.ambito?.ESPECIE)
  if (conAmbito.length > 0) {
    const propia = conAmbito.find((l) => l.ambito!.ESPECIE!.toUpperCase() === especie)
    const fuentes = propia ? [propia] : conAmbito
    return fuentes.flatMap((l) => l.valores)
  }
  return delCampo.flatMap((l) => l.valores)
}

/** Respuesta del usuario → valor de la celda (códigos normalizados contra la lista válida). */
function valorDeRespuesta(campo: string, texto: string, listas: Listas, fila: Fila): ValorFinal {
  const t = texto.trim()
  const def = PERFIL_RECEPCION_CAMPOS.find((c) => c.clave === campo)
  switch (def?.tipo) {
    case 'ENTERO': {
      const n = Number(t.replace(/\s*cajas?$/i, ''))
      return Number.isInteger(n) ? n : t
    }
    case 'FECHA':
      return fechaIso(t) ?? t
    case 'BOOLEANO':
      return /^(s[ií]|si|true|1|completo)$/i.test(t) ? true : /^(no|false|0|incompleto)$/i.test(t) ? false : null
    case 'CODIGO': {
      const u = t.toUpperCase()
      const op = opcionesDe(listas, campo, fila).find((o) => o.codigo.toUpperCase() === u || o.descripcion.trim().toUpperCase() === u)
      return op ? op.codigo : t
    }
    default:
      return t
  }
}

function tipoValor(campo: string): 'TEXTO' | 'NUMERO' | 'FECHA' {
  const tipo = PERFIL_RECEPCION_CAMPOS.find((c) => c.clave === campo)?.tipo
  return tipo === 'ENTERO' || tipo === 'NUMERO' ? 'NUMERO' : tipo === 'FECHA' ? 'FECHA' : 'TEXTO'
}

// ─── Faltantes ───────────────────────────────────────────────────────────────

function faltan(p: Propuesta, faltante: Faltante, mensaje?: string): Paso {
  p.faltante = faltante
  return { estado: 'FALTAN_DATOS', cuerpo: { estado: 'FALTAN_DATOS', faltante, ...(mensaje ? { mensaje: recortar(mensaje, 2000) } : {}) } }
}

function terminal(code: string, message: string): Paso {
  return { estado: 'ERROR', cuerpo: { estado: 'ERROR', error: { code, message: recortar(message, 2000) } } }
}

const opcionEntidad = (e: repo.EntidadBasica) => ({
  valor: String(e.id),
  etiqueta: recortar(e.descripcion || e.razonSocial, 200),
  detalle: recortar(`${e.codigo}${e.razonSocial && e.razonSocial !== e.descripcion ? ` · ${e.razonSocial}` : ''}`, 500),
})

function fijarProductor(c: Cabecera, e: { id: number; codigo: string; descripcion: string }) {
  c.productorId = e.id
  c.productorCodigo = e.codigo
  c.productorNombre = e.descripcion
}

function fijarOc(c: Cabecera, oc: repo.OcRecepcionable) {
  c.ordenCompraId = oc.id
  c.ordenCompraNumero = oc.numero
}

function etiquetaOc(oc: repo.OcRecepcionable) {
  const variedades = [...new Set(oc.lineas.map((l) => `${l.especie.descripcion} ${l.variedad.descripcion}`))].join(', ')
  return { valor: String(oc.id), etiqueta: recortar(`${oc.numero} · ${oc.entidadProductor.descripcion}`, 200), detalle: recortar(variedades, 500) }
}

/** OC compatible con las especies/variedades que trae el documento (por código). */
function compatible(oc: repo.OcRecepcionable, filas: Fila[]) {
  const especies = new Set(filas.map((f) => textoCelda(f.valores.ESPECIE).toUpperCase()).filter(Boolean))
  const variedades = new Set(filas.map((f) => textoCelda(f.valores.VARIEDAD).toUpperCase()).filter(Boolean))
  const ocEspecies = new Set(oc.lineas.map((l) => l.especie.codigo.toUpperCase()))
  const ocVariedades = new Set(oc.lineas.map((l) => l.variedad.codigo.toUpperCase()))
  return [...especies].every((e) => ocEspecies.has(e)) && [...variedades].every((v) => ocVariedades.has(v))
}

// ─── Cabecera ────────────────────────────────────────────────────────────────

async function resolverCabecera(ctx: ContextoAccion, p: Propuesta, filas: Fila[]): Promise<Paso | null> {
  const c = p.cabecera
  const temporadaId = ctx.temporadaId!
  let aviso: string | undefined

  // OC por número (si el usuario o el documento la nombran): fija también el productor.
  if (c.ordenCompraId == null && c.ordenCompraTexto) {
    const [oc] = await repo.ordenesCompraRecepcionables({ temporadaId, numero: c.ordenCompraTexto })
    if (oc && (c.productorId == null || c.productorId === oc.entidadProductorId)) {
      fijarOc(c, oc)
      if (c.productorId == null) fijarProductor(c, { id: oc.entidadProductorId, codigo: '', descripcion: oc.entidadProductor.descripcion })
    } else {
      aviso = `La OC «${c.ordenCompraTexto}» no existe, no está emitida, ya tiene Recepción o es de otro productor.`
    }
    c.ordenCompraTexto = undefined
  }

  // Productor: lo que se dijo o leyó; si no, el dueño de los CSG de las filas.
  if (c.productorId == null) {
    if (c.productorTexto) {
      const encontrados = await repo.buscarEntidades('PRODUCTOR', c.productorTexto)
      if (encontrados.length === 1) fijarProductor(c, encontrados[0]!)
      else if (encontrados.length > 1) {
        return faltan(p, {
          tipo: 'ELEGIR_OPCION',
          clave: 'productor',
          pregunta: `Hay varios productores que coinciden con «${c.productorTexto}». ¿Cuál es?`,
          opciones: encontrados.map(opcionEntidad),
        })
      } else {
        // Sin coincidencia como productor: se prueba como CSG ("88333").
        const duenos = await repo.productoresDeCsgs([c.productorTexto.trim()])
        if (duenos.length === 1) {
          const [e] = await repo.getEntidades(duenos)
          if (e) fijarProductor(c, e)
        }
        if (c.productorId == null) aviso = `No encontré el productor «${c.productorTexto}».`
      }
      c.productorTexto = undefined
    }
    if (c.productorId == null) {
      // Celda sin código con un único candidato de DataNorm → ese candidato.
      const csgDe = (f: Fila) => textoCelda(f.valores.PRODUCTOR) || (f.meta.PRODUCTOR?.candidatos?.length === 1 ? f.meta.PRODUCTOR.candidatos[0]! : '')
      const csgs = [...new Set(filas.map(csgDe).filter(Boolean))]
      const duenos = await repo.productoresDeCsgs(csgs)
      if (duenos.length === 1) {
        const [e] = await repo.getEntidades(duenos)
        if (e) fijarProductor(c, e)
      }
    }
    if (c.productorId == null) {
      return faltan(p, { tipo: 'TEXTO_LIBRE', clave: 'productor', pregunta: '¿De qué productor es esta recepción? (nombre, RUT o CSG)', tipoValor: 'TEXTO' }, aviso)
    }
  }
  if (!c.productorCodigo) {
    const [e] = await repo.getEntidades([c.productorId])
    if (e) fijarProductor(c, e)
  }

  // OC (D9: solo COMPRA): candidatas del productor compatibles con el documento.
  if (c.ordenCompraId == null) {
    const candidatas = await repo.ordenesCompraRecepcionables({ temporadaId, productorId: c.productorId })
    if (candidatas.length === 0) {
      return terminal('SIN_OC', `${c.productorNombre ?? 'El productor'} no tiene Órdenes de Compra emitidas y sin recepcionar en la temporada vigente.`)
    }
    const compatibles = candidatas.filter((oc) => compatible(oc, filas))
    const opciones = compatibles.length > 0 ? compatibles : candidatas
    if (opciones.length === 1) fijarOc(c, opciones[0]!)
    else {
      return faltan(
        p,
        { tipo: 'ELEGIR_OPCION', clave: 'ordenCompra', pregunta: '¿A qué Orden de Compra corresponde la recepción?', opciones: opciones.map(etiquetaOc) },
        aviso,
      )
    }
  }

  // Planta: la dicha/leída; si no, la sugerida o la única habitual del productor (D14).
  if (c.plantaId == null) {
    if (c.plantaTexto) {
      const encontradas = await repo.buscarEntidades('PLANTA', c.plantaTexto)
      c.plantaTexto = undefined
      if (encontradas.length === 1) {
        c.plantaId = encontradas[0]!.id
      } else if (encontradas.length > 1) {
        return faltan(p, { tipo: 'ELEGIR_OPCION', clave: 'planta', pregunta: '¿En qué planta se recibe?', opciones: encontradas.map(opcionEntidad) })
      } else aviso = 'No encontré esa planta.'
    }
    if (c.plantaId == null) {
      const op = await recepcionesService.opcionesPlanta(c.ordenCompraId)
      if (op.sugeridaId != null) c.plantaId = op.sugeridaId
      else if (op.asociadaIds.length === 1) c.plantaId = op.asociadaIds[0]
      else if (op.asociadaIds.length > 1) {
        const plantas = await repo.getEntidades(op.asociadaIds)
        return faltan(p, { tipo: 'ELEGIR_OPCION', clave: 'planta', pregunta: '¿En qué planta se recibe?', opciones: plantas.map(opcionEntidad) }, aviso)
      } else {
        return faltan(p, { tipo: 'TEXTO_LIBRE', clave: 'planta', pregunta: '¿En qué planta se recibe? (nombre o código)', tipoValor: 'TEXTO' }, aviso)
      }
    }
  }
  if (c.direccionPlantaId == null || !c.plantaCodigo) {
    const [planta] = await repo.getEntidades([c.plantaId!])
    const direccion = planta ? await repo.direccionPorDefecto(planta.id) : null
    if (!planta || !direccion) {
      c.plantaId = undefined
      return faltan(
        p,
        { tipo: 'TEXTO_LIBRE', clave: 'planta', pregunta: '¿En qué planta se recibe? (nombre o código)', tipoValor: 'TEXTO' },
        planta ? `La planta ${planta.descripcion} no tiene dirección por defecto: elija otra o complétela en FAS.` : 'Esa planta ya no está disponible.',
      )
    }
    c.plantaCodigo = planta.codigo
    c.plantaNombre = planta.descripcion
    c.direccionPlantaId = direccion.id
  }

  // Fecha: la dicha o leída; si no, hoy (America/Santiago).
  if (!c.fechaRecepcion) {
    if (c.fechaTexto) {
      const iso = fechaIso(c.fechaTexto)
      c.fechaTexto = undefined
      if (!iso) return faltan(p, { tipo: 'TEXTO_LIBRE', clave: 'fechaRecepcion', pregunta: '¿Con qué fecha se recibe? (AAAA-MM-DD)', tipoValor: 'FECHA' })
      c.fechaRecepcion = iso
    } else c.fechaRecepcion = hoyChile().toISOString().slice(0, 10)
  }
  return null
}

// ─── Filas ───────────────────────────────────────────────────────────────────

function motorEnMemoria(ordenCompraId: number): RecepcionParaMotor {
  // La Recepción se crea recién en `ejecutar` (R1): la validación en seco no
  // usa su id (recepciones.motor.ts validarCargaExcel).
  return { id: 0, origen: 'COMPRA', ordenCompraId, instructivoIds: [], templateCargaId: null, templateCarga: null }
}

const aFeedback = (filas: Fila[]): FilaFeedback[] => filas.map((f) => ({ origen: f.origen, valores: f.valores }))

/** "VAR0032 · Lapins" (o solo el código si no hay descripción distinta). */
function codigoConDescripcion(codigo: string, descripcion: string | undefined) {
  const d = descripcion?.trim()
  return d && d.toUpperCase() !== codigo.trim().toUpperCase() ? `${codigo} · ${d}` : codigo
}

/** El valor de la celda con la descripción del maestro si es un código conocido. */
function textoDescrito(listas: Listas, campo: string, fila: Fila, texto: string) {
  if (!texto) return texto
  const u = texto.trim().toUpperCase()
  const op = opcionesDe(listas, campo, fila).find((o) => o.codigo.trim().toUpperCase() === u)
  return op ? codigoConDescripcion(op.codigo, op.descripcion) : texto
}

function preguntaColumna(campo: string, indices: number[], filas: Fila[], listas: Listas, motivo: (i: number) => string | undefined, pregunta: string): Faltante {
  // Únicas por código (contrato 0.2.0: sin valores repetidos); la etiqueta lleva la descripción.
  const porCodigo = new Map<string, string>()
  for (const o of indices.flatMap((i) => opcionesDe(listas, campo, filas[i]))) {
    const codigo = o.codigo.trim()
    if (codigo && codigo.length <= 200 && !porCodigo.has(codigo)) porCodigo.set(codigo, o.descripcion)
  }
  const opciones = [...porCodigo.keys()]
  if (indices.length === 1) {
    const i = indices[0]!
    const f = filas[i]!
    const leido = f.meta[campo]?.leido ?? textoCelda(f.valores[campo])
    return {
      tipo: 'CONFIRMAR_VALOR',
      clave: `${campo}.${i + 1}`,
      pregunta: recortar(`Pallet ${numeroPallet(f, i)} — ${etiquetaCampo(campo)}: ${motivo(i) ?? pregunta}`, 1000),
      valorLeido: recortar(leido, 500),
      ...(opciones.length > 0 ? { alternativas: opciones.slice(0, 50) } : {}),
      tipoValor: tipoValor(campo),
    }
  }
  return {
    tipo: 'COMPLETAR_COLUMNA',
    clave: campo,
    pregunta: recortar(pregunta, 1000),
    filas: indices.slice(0, 500).map((i) => {
      const f = filas[i]!
      const leido = f.meta[campo]?.leido ?? textoCelda(f.valores[campo])
      const m = motivo(i)
      return {
        ref: String(i + 1),
        etiqueta: recortar(`Pallet ${numeroPallet(f, i)}`, 200),
        contexto: {
          ...(leido ? { leído: recortar(textoDescrito(listas, campo, f, leido), 300) } : {}),
          ...(m ? { motivo: recortar(m, 300) } : {}),
          ...(textoCelda(f.valores.VARIEDAD)
            ? { variedad: recortar(textoDescrito(listas, 'VARIEDAD', f, textoCelda(f.valores.VARIEDAD)), 300) }
            : {}),
        },
      }
    }),
    ...(opciones.length > 0
      ? {
          opcionesValidas: opciones.slice(0, 500),
          opciones: opciones.slice(0, 500).map((codigo) => ({ valor: codigo, etiqueta: recortar(codigoConDescripcion(codigo, porCodigo.get(codigo)), 300) })),
        }
      : {}),
  }
}

async function validarFilas(p: Propuesta, filas: Fila[]): Promise<Paso> {
  const c = p.cabecera
  const listas = await armarValoresValidos({ ordenCompraId: c.ordenCompraId!, instructivoIds: [], productorIds: [c.productorId!] })
  const csgs = new Set(listas.filter((l) => l.campo === 'PRODUCTOR').flatMap((l) => l.valores.map((v) => v.codigo)))
  const r = await validarEnSeco(motorEnMemoria(c.ordenCompraId!), aFeedback(filas), csgs)

  // 1) Errores por celda: una columna a la vez, en el orden del perfil.
  const porCampo = new Map<string, Map<number, string>>()
  for (const e of r.errores) {
    if (e.fila === undefined || !e.campo) continue
    const m = porCampo.get(e.campo) ?? new Map<number, string>()
    if (!m.has(e.fila)) m.set(e.fila, e.mensaje)
    porCampo.set(e.campo, m)
  }
  const campoConError = CAMPOS_RECEPCION.find((k) => porCampo.has(k))
  if (campoConError) {
    const errores = porCampo.get(campoConError)!
    const indices = [...errores.keys()].sort((a, b) => a - b)
    const todas = indices.length === filas.length && filas.every((f) => vacio(f.valores[campoConError]))
    const pregunta = todas
      ? `El documento no trae ${etiquetaCampo(campoConError)}. Indique el de cada pallet.`
      : `Revise ${etiquetaCampo(campoConError)} en ${indices.length === 1 ? 'este pallet' : 'estos pallets'}.`
    return faltan(p, preguntaColumna(campoConError, indices, filas, listas, (i) => errores.get(i), pregunta))
  }
  // 2) Errores sin celda: no se pueden preguntar → la acción termina con el detalle.
  if (r.errores.length > 0) {
    return terminal('RECEPCION_INVALIDA', `No se puede cargar: ${r.errores.slice(0, 5).map((e) => e.mensaje).join(' · ')}`)
  }

  // 3) Críticos (R4): CAJAS y N° de Pallet que no se leyeron con confianza ALTA.
  const confirmadas = new Set(p.confirmadas ?? [])
  for (const campo of CRITICOS) {
    const indices = filas
      .map((f, i) => ({ f, i }))
      .filter(({ f, i }) => (f.meta[campo]?.confianza ?? 'ALTA') !== 'ALTA' && f.meta[campo]?.fuente !== 'USUARIO' && !confirmadas.has(`${campo}.${i + 1}`))
      .map(({ i }) => i)
    if (indices.length > 0) {
      const pregunta =
        indices.length === 1
          ? `leí «${textoCelda(filas[indices[0]!]!.valores[campo])}», ¿es correcto?`
          : `No estoy seguro de ${etiquetaCampo(campo)} en estos pallets. Indique el valor correcto de cada uno.`
      return faltan(p, preguntaColumna(campo, indices, filas, listas, () => undefined, pregunta))
    }
  }

  // 4) Advertencias del motor (diferencias con la OC): el usuario las acepta.
  const advertencias = [...new Set(r.advertencias.map((a) => recortar(a.mensaje, 1000)))]
  const aceptadas = new Set(p.advertenciasAceptadas ?? [])
  const nuevas = advertencias.filter((a) => !aceptadas.has(a))
  if (nuevas.length > 0 && !p.aceptarTodas) {
    return faltan(p, {
      tipo: 'ACEPTAR_ADVERTENCIAS',
      clave: 'advertencias',
      pregunta: '¿Carga la recepción con estas diferencias?',
      advertencias: nuevas.slice(0, 100),
    })
  }
  if (p.aceptarTodas) p.advertenciasAceptadas = [...new Set([...(p.advertenciasAceptadas ?? []), ...advertencias])]
  p.faltante = undefined
  return {
    estado: 'PROPUESTA',
    cuerpo: {
      estado: 'LISTO_PARA_CONFIRMAR',
      resumen: resumen(p, filas, null),
      ...(advertencias.length > 0 ? { advertencias: advertencias.slice(0, 100) } : {}),
    },
  }
}

function resumen(p: Propuesta, filas: Fila[], recepcion: { id: number; numero: string } | null): Resumen {
  const c = p.cabecera
  const pallets = new Set(filas.map((f) => textoCelda(f.valores.NUMERO_PALLET)))
  const cajas = filas.reduce((a, f) => a + (Number(f.valores.CAJAS) || 0), 0)
  return {
    titulo: recepcion ? `Recepción ${recepcion.numero} creada` : 'Recepción por confirmar',
    campos: [
      { etiqueta: 'Orden de compra', valor: c.ordenCompraNumero ?? '' },
      { etiqueta: 'Productor', valor: c.productorNombre ?? '' },
      { etiqueta: 'Planta', valor: c.plantaNombre ?? '' },
      { etiqueta: 'Fecha', valor: c.fechaRecepcion ?? '' },
      { etiqueta: 'Pallets', valor: String(pallets.size) },
      { etiqueta: 'Total de cajas', valor: String(cajas) },
    ],
    tabla: {
      columnas: ['Pallet', 'Variedad', 'Calibre', 'Embalaje', 'Cajas'],
      filas: filas.slice(0, 1000).map((f) =>
        ['NUMERO_PALLET', 'VARIEDAD', 'CALIBRE', 'ARTICULO', 'CAJAS'].map((k) => recortar(textoCelda(f.valores[k]), 500)),
      ),
    },
    ...(recepcion ? { enlace: `${env.CORS_ORIGIN.replace(/\/+$/, '')}/dashboard/compras/recepciones/${recepcion.id}` } : {}),
  }
}

// ─── Columnas no encontradas (DataNorm 1.R11) ────────────────────────────────
//
// DataNorm avisa en `columnas.pendientes` los campos de fila que no encontró en
// el documento (ej. ARTICULO cuando la planilla dice "Codigo Embalaje"). Se
// preguntan antes que todo lo demás, uno por mensaje: de qué columna se lee o
// que no viene. Al responder, DataNorm relee la extracción con lo elegido y se
// sigue con esas filas. Lo elegido se aprende con el feedback de `ejecutar`.

const NO_VIENE = '__no_viene__'
const PREFIJO_COLUMNA = 'columna.'
const etiquetaCampoDocumento = (campo: string) => TIPO_DOCUMENTO.campos.find((c) => c.clave === campo)?.etiqueta ?? etiquetaCampo(campo)

/** Pregunta la columna del campo; null si DataNorm no entrega las columnas (se sigue sin preguntar). */
async function preguntarColumna(p: Propuesta, campo: string): Promise<Paso | null> {
  const config = await obtenerConfigExtraccion()
  if (!config) return terminal('CARGA_ASISTIDA_NO_DISPONIBLE', 'La carga asistida no está habilitada en esta empresa.')
  let columnas: Awaited<ReturnType<ReturnType<typeof clienteDataNorm>['obtenerColumnas']>>['columnas']
  try {
    ;({ columnas } = await clienteDataNorm(config).obtenerColumnas(p.extraccionId!))
  } catch (err) {
    // Sin la lista de columnas no se puede preguntar: el dato faltante igual se
    // pide pallet por pallet al validar las filas.
    logger.warn({ extraccionId: p.extraccionId, campo, err: err instanceof Error ? err.message : String(err) }, 'Asistente: columnas de DataNorm no disponibles')
    p.columnasPendientes = (p.columnasPendientes ?? []).filter((c) => c !== campo)
    return null
  }
  const opciones = columnas
    .filter((col) => col.id.trim() !== '' && col.id.length <= 200)
    .slice(0, 99)
    .map((col) => ({
      valor: col.id,
      etiqueta: recortar(col.cabecera.trim() || `Columna ${col.letra ?? col.id}`, 300),
      ...(col.ejemplos.length > 0 ? { detalle: recortar(`ej.: ${col.ejemplos.join(', ')}`, 500) } : {}),
    }))
  return faltan(p, {
    tipo: 'ELEGIR_OPCION',
    clave: `${PREFIJO_COLUMNA}${campo}`,
    pregunta: recortar(`En el archivo no encontré la columna "${etiquetaCampoDocumento(campo)}". ¿De cuál columna la leo?`, 1000),
    opciones: [{ valor: NO_VIENE, etiqueta: 'No viene en el archivo' }, ...opciones],
  })
}

/**
 * Respuesta a una columna pendiente: DataNorm relee la extracción. Devuelve el
 * problema (respuesta inválida o falla recuperable) o null si se aplicó.
 */
async function responderColumna(p: Propuesta, r: Respuesta): Promise<string | null> {
  const f = p.faltante!
  const campo = f.clave.slice(PREFIJO_COLUMNA.length)
  const valor = r.tipo === 'OPCION' || r.tipo === 'VALOR' ? r.valor.trim() : ''
  if (f.tipo !== 'ELEGIR_OPCION' || !f.opciones.some((o) => o.valor === valor)) return 'Elija una de las columnas de la lista.'
  const config = await obtenerConfigExtraccion()
  if (!config) return 'La carga asistida no está habilitada en esta empresa.'
  const sacarPendiente = () => {
    p.columnasPendientes = (p.columnasPendientes ?? []).filter((c) => c !== campo)
  }
  try {
    const ext = await clienteDataNorm(config).emparejarColumnas(p.extraccionId!, [{ campo, columna: valor === NO_VIENE ? null : valor }])
    if (ext.estado !== 'COMPLETADA' || !ext.resultado) return 'El documento se está releyendo. Intente de nuevo en unos segundos.'
    desdeExtraccion(p, ext)
    sacarPendiente()
    return null
  } catch (err) {
    if (err instanceof ErrorDataNorm && err.status === 422) return `No pude usar esa columna: ${err.message}. Elija otra.`
    // 409: la extracción ya recibió feedback; se sigue con lo leído.
    if (err instanceof ErrorDataNorm && err.status === 409) {
      sacarPendiente()
      return null
    }
    logger.warn({ extraccionId: p.extraccionId, err: err instanceof Error ? err.message : String(err) }, 'Asistente: emparejar columnas falló')
    return 'El servicio de lectura de documentos no respondió. Intente de nuevo.'
  }
}

async function avanzar(ctx: ContextoAccion, p: Propuesta): Promise<Paso> {
  if (ctx.temporadaId == null) return terminal('SIN_TEMPORADA', 'La empresa no tiene una temporada predeterminada en FAS.')
  for (let pendiente = p.columnasPendientes?.[0]; pendiente; pendiente = p.columnasPendientes?.[0]) {
    const paso = await preguntarColumna(p, pendiente)
    if (paso) return paso
  }
  const filas = p.filas ?? []
  if (filas.length === 0) return terminal('SIN_FILAS', 'No pude leer pallets en el documento. Pruebe con otra foto o el archivo original.')
  return (await resolverCabecera(ctx, p, filas)) ?? (await validarFilas(p, filas))
}

// ─── Respuestas ──────────────────────────────────────────────────────────────

function aplicarRespuesta(p: Propuesta, r: Respuesta, listas: Listas | null): string | null {
  const f = p.faltante!
  const c = p.cabecera
  const valor = r.tipo === 'OPCION' || r.tipo === 'VALOR' ? r.valor.trim() : ''
  const enOpciones = f.tipo === 'ELEGIR_OPCION' && f.opciones.some((o) => o.valor === valor)
  const filas = p.filas ?? []

  const fijarCelda = (campo: string, i: number, texto: string) => {
    const fila = filas[i]!
    fila.valores[campo] = valorDeRespuesta(campo, texto, listas ?? [], fila)
    fila.meta[campo] = { confianza: 'ALTA', fuente: 'USUARIO' }
    if ((CRITICOS as readonly string[]).includes(campo)) p.confirmadas = [...new Set([...(p.confirmadas ?? []), `${campo}.${i + 1}`])]
  }

  switch (f.clave) {
    case 'productor':
      if (f.tipo === 'ELEGIR_OPCION') {
        if (!enOpciones) return 'Elija uno de los productores de la lista.'
        const op = f.opciones.find((o) => o.valor === valor)!
        c.productorId = Number(valor)
        c.productorNombre = op.etiqueta
        c.productorCodigo = undefined
        return null
      }
      if (!valor) return 'Indique el productor.'
      c.productorTexto = valor
      c.productorId = undefined
      return null
    case 'ordenCompra':
      if (!enOpciones) return 'Elija una de las Órdenes de Compra de la lista.'
      c.ordenCompraId = Number(valor)
      c.ordenCompraNumero = f.tipo === 'ELEGIR_OPCION' ? f.opciones.find((o) => o.valor === valor)!.etiqueta.split(' · ')[0] : undefined
      return null
    case 'planta':
      if (f.tipo === 'ELEGIR_OPCION' && r.tipo === 'OPCION') {
        if (!enOpciones) return 'Elija una de las plantas de la lista.'
        c.plantaId = Number(valor)
      } else {
        if (!valor) return 'Indique la planta.'
        c.plantaTexto = valor
        c.plantaId = undefined
      }
      c.direccionPlantaId = undefined
      c.plantaCodigo = undefined
      return null
    case 'fechaRecepcion':
      if (!fechaIso(valor)) return 'Indique la fecha como AAAA-MM-DD.'
      c.fechaRecepcion = fechaIso(valor)!
      return null
    case 'advertencias':
      if (r.tipo !== 'ACEPTAR' || f.tipo !== 'ACEPTAR_ADVERTENCIAS') return 'Responda sí o no.'
      if (!r.acepta) return 'Sin aceptar las diferencias no puedo cargar la recepción: corrija el documento o cancele.'
      p.advertenciasAceptadas = [...new Set([...(p.advertenciasAceptadas ?? []), ...f.advertencias])]
      return null
  }

  // Celdas: COMPLETAR_COLUMNA (clave = campo) o CONFIRMAR_VALOR (clave = "CAMPO.n").
  if (f.tipo === 'COMPLETAR_COLUMNA') {
    if (r.tipo !== 'COLUMNA') return 'Indique un valor por pallet.'
    const refs = new Set(f.filas.map((x) => x.ref))
    const validas = r.valores.filter((v) => refs.has(v.ref) && v.valor.trim() !== '')
    if (validas.length === 0) return 'No reconocí ningún pallet de la lista: indique "<n°> <valor>" por línea.'
    for (const v of validas) fijarCelda(f.clave, Number(v.ref) - 1, v.valor)
    return null
  }
  if (f.tipo === 'CONFIRMAR_VALOR') {
    const m = /^([A-Z_]+)\.(\d+)$/.exec(f.clave)
    if (!m || !valor) return 'Indique el valor.'
    fijarCelda(m[1]!, Number(m[2]) - 1, valor)
    return null
  }
  return 'Respuesta inesperada.'
}

// ─── Extracción ──────────────────────────────────────────────────────────────

function desdeExtraccion(p: Propuesta, ext: Extraccion) {
  const res = ext.resultado!
  const cab = res.cabecera
  const texto = (k: string) => {
    const celda = cab[k]
    const v = celda?.valor ?? celda?.textoOriginal
    return v == null || v === '' ? undefined : String(v)
  }
  // Lo que dijo el usuario manda sobre lo que leyó el documento.
  const prm = p.parametros
  const param = (k: string) => (typeof prm[k] === 'string' && (prm[k] as string).trim() ? (prm[k] as string).trim() : undefined)
  p.cabecera = {
    productorTexto: param('productor') ?? texto('productor'),
    ordenCompraTexto: param('ordenCompra') ?? texto('ordenCompra'),
    plantaTexto: param('planta') ?? texto('planta'),
    fechaTexto: param('fecha') ?? texto('fechaRecepcion'),
  }
  p.filas = res.filas.map((celdas, origen) => {
    const valores: Record<string, ValorFinal> = {}
    const meta: Record<string, Meta> = {}
    for (const campo of CAMPOS_RECEPCION) {
      const celda = celdas[campo]
      valores[campo] = celda?.valor ?? null
      meta[campo] = {
        confianza: celda?.confianza ?? 'ALTA',
        fuente: celda?.fuente ?? 'ARCHIVO',
        ...(celda?.textoOriginal ? { leido: celda.textoOriginal } : {}),
        ...(celda?.candidatos?.length ? { candidatos: celda.candidatos.map((x) => x.codigo) } : {}),
      }
    }
    return { origen, valores, meta }
  })
  // Solo los campos de fila que FAS lee (la cabecera se pregunta aparte).
  p.columnasPendientes = (ext.columnas?.pendientes ?? []).filter((c) => (CAMPOS_RECEPCION as readonly string[]).includes(c))
}

/** Listas para la extracción: maestros completos + cabecera (productores, plantas, OC abiertas). */
async function valoresParaExtraccion(ctx: ContextoAccion, productorTexto?: string) {
  const preferidos = productorTexto ? (await repo.buscarEntidades('PRODUCTOR', productorTexto)).map((e) => e.id) : []
  const productores = await repo.listarEntidades('PRODUCTOR')
  const [filas, plantas, ocs] = await Promise.all([
    armarValoresValidos({ ordenCompraId: null, instructivoIds: [], productorIds: preferidos.length > 0 ? preferidos : productores.map((e) => e.id) }),
    repo.listarEntidades('PLANTA'),
    repo.ordenesCompraRecepcionables({ temporadaId: ctx.temporadaId!, ...(preferidos.length === 1 ? { productorId: preferidos[0] } : {}) }),
  ])
  const lista = (campo: string, valores: { codigo: string; descripcion: string }[]) =>
    valores.length > 0 ? [{ campo, valores: valores.slice(0, 5000).map((v) => ({ codigo: recortar(v.codigo, 100), descripcion: recortar(v.descripcion, 300) })) }] : []
  return [
    ...lista('productor', productores.map((e) => ({ codigo: e.codigo, descripcion: e.descripcion }))),
    ...lista('planta', plantas.map((e) => ({ codigo: e.codigo, descripcion: e.descripcion }))),
    ...lista('ordenCompra', ocs.map((o) => ({ codigo: o.numero, descripcion: o.entidadProductor.descripcion }))),
    ...filas.map((l) => ({ ...l, valores: l.valores.slice(0, 5000) })),
  ].slice(0, 200)
}

class ExtraccionPendiente extends Error {}

/**
 * Avanza una sesión PROCESANDO: crea la extracción si falta y, si ya terminó,
 * arma la propuesta. Devuelve null mientras DataNorm sigue leyendo.
 */
async function seguirExtraccion(
  ctx: ContextoAccion,
  sesion: repo.SesionAsistente,
): Promise<{ paso: Paso; p: Propuesta; s: repo.SesionAsistente } | null> {
  let s = sesion
  const p = s.propuesta as unknown as Propuesta
  p.extraccionId ??= s.extraccionId ?? undefined
  const config = await obtenerConfigExtraccion()
  if (!config) return { paso: terminal('CARGA_ASISTIDA_NO_DISPONIBLE', 'La carga asistida no está habilitada en esta empresa.'), p, s }
  const cliente = clienteDataNorm(config)

  try {
    if (p.extraccionId == null) {
      const archivos = await repo.getArchivos(s.id)
      const { extraccion } = await cliente.crearExtraccion(
        {
          espacio: espacioDeEmpresa(ctx.empresaId),
          tipoDocumento: TIPO_DOCUMENTO,
          valoresValidos: await valoresParaExtraccion(ctx, typeof p.parametros.productor === 'string' ? p.parametros.productor : undefined),
          contexto: { texto: recortar(p.textoOriginal, 4000), usuarioRef: ctx.userId },
          claveIdempotencia: s.codigo,
        },
        archivos.map((a) => ({ nombre: a.nombre, datos: new Uint8Array(a.contenido), tipo: a.mime })),
      )
      p.extraccionId = extraccion.id
      // Se guarda ya (la extracción es idempotente por el código de la sesión);
      // si otra consulta se adelantó, esa sigue el proceso.
      if (!(await repo.actualizarSesion(s, ['PROCESANDO'], { extraccionId: extraccion.id, propuesta: json(p) }, ctx.userId))) {
        throw new ExtraccionPendiente()
      }
      s = (await repo.getSesion(s.id))!
    }
    const ext = await cliente.obtenerExtraccion(p.extraccionId!)
    if (ext.estado === 'ERROR') {
      return { paso: terminal(ext.error?.code ?? 'EXTRACCION_ERROR', `No pude leer el documento: ${ext.error?.message ?? 'error desconocido'}`), p, s }
    }
    if (ext.estado !== 'COMPLETADA' || !ext.resultado) throw new ExtraccionPendiente()
    desdeExtraccion(p, ext)
    return { paso: await avanzar(ctx, p), p, s }
  } catch (err) {
    const vencida = Date.now() - s.creadoEn.getTime() > ESPERA_MAXIMA_EXTRACCION_MS
    if (err instanceof ExtraccionPendiente) {
      if (vencida) return { paso: terminal('EXTRACCION_LENTA', 'La lectura del documento tardó demasiado. Vuelva a enviarlo.'), p, s }
      return null
    }
    // Rechazos definitivos de DataNorm (4xx: archivo, tope de IA, solicitud).
    if (err instanceof ErrorDataNorm && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
      return { paso: terminal(err.code, `No pude leer el documento: ${err.message}`), p, s }
    }
    if (vencida) return { paso: terminal('DATANORM_NO_DISPONIBLE', 'El servicio de lectura de documentos no está disponible. Intente más tarde.'), p, s }
    logger.warn({ sesion: s.codigo, err: err instanceof Error ? err.message : String(err) }, 'Asistente: extracción pendiente o con falla transitoria')
    return null
  }
}

// ─── Sesión ──────────────────────────────────────────────────────────────────

const conRef = (refSistema: string, cuerpo: Cuerpo): RespuestaAccion => ({ refSistema, ...cuerpo })
const PROCESANDO = (refSistema: string) => ({ refSistema, estado: 'PROCESANDO' as const, mensaje: 'Leyendo el documento…' })

async function sesionDe(ctx: ContextoAccion, refSistema: string) {
  const s = await repo.getSesionPorCodigo(refSistema, ctx.userId, TIPO)
  if (!s) throw new NotFoundError('Propuesta', refSistema)
  return s
}

function fueCarrera(): never {
  throw new ConflictError('La propuesta cambió mientras se procesaba; reintente.')
}

/** Sesión PROCESANDO → intenta terminarla. Devuelve la respuesta vigente. */
async function actualizarProcesando(ctx: ContextoAccion, s: repo.SesionAsistente) {
  if (s.estado !== 'PROCESANDO') return { status: 200 as const, respuesta: s.ultimaRespuesta as unknown as RespuestaAccion }
  const r = await seguirExtraccion(ctx, s)
  if (!r) return { status: 202 as const, respuesta: PROCESANDO(s.codigo) }
  const respuesta = conRef(s.codigo, r.paso.cuerpo)
  const ok = await repo.actualizarSesion(
    r.s,
    ['PROCESANDO'],
    { estado: r.paso.estado, propuesta: json(r.p), ultimaRespuesta: json(respuesta), extraccionId: r.p.extraccionId ?? null },
    ctx.userId,
  )
  if (!ok) {
    // Otra consulta la terminó a la vez: se devuelve lo que quedó guardado.
    const actual = await repo.getSesion(s.id)
    if (actual?.estado === 'PROCESANDO') return { status: 202 as const, respuesta: PROCESANDO(s.codigo) }
    return { status: 200 as const, respuesta: actual!.ultimaRespuesta as unknown as RespuestaAccion }
  }
  return { status: 200 as const, respuesta }
}

/** Primer intento en segundo plano, fuera del request (mismo contexto de empresa). */
function lanzarEnSegundoPlano(ctx: ContextoAccion, sesionId: number) {
  setImmediate(() => {
    // Trabajo del sistema fuera del request: sin el buffer de auditoría del
    // request (ya publicado), igual que los jobs de fondo.
    auditoriaContext.exit(() => empresaContext.run({ empresaId: ctx.empresaId, temporadaId: ctx.temporadaId }, async () => {
      try {
        const s = await repo.getSesion(sesionId)
        if (s) await actualizarProcesando(ctx, s)
      } catch (err) {
        logger.warn({ sesionId, err: err instanceof Error ? err.message : String(err) }, 'Asistente: el primer intento de extracción falló; se reintenta al consultar el estado')
      }
    }))
  })
}

// ─── Feedback a DataNorm (después del commit; nunca revierte la Recepción) ───

const ESPERAS_FEEDBACK_MS = [0, 5_000, 30_000]

function enviarFeedback(ctx: ContextoAccion, sesionId: number, p: Propuesta) {
  if (p.extraccionId == null || !p.filas) return
  const extraccionId = p.extraccionId
  const c = p.cabecera
  const feedback = {
    cabecera: {
      productor: c.productorCodigo ?? null,
      ordenCompra: c.ordenCompraNumero ?? null,
      planta: c.plantaCodigo ?? null,
      fechaRecepcion: c.fechaRecepcion ?? null,
    },
    filas: aFeedback(p.filas),
  }
  setImmediate(() => {
    auditoriaContext.exit(() => empresaContext.run({ empresaId: ctx.empresaId, temporadaId: ctx.temporadaId }, async () => {
      for (const espera of ESPERAS_FEEDBACK_MS) {
        if (espera) await new Promise((r) => setTimeout(r, espera))
        try {
          const config = await obtenerConfigExtraccion()
          if (!config) return
          await clienteDataNorm(config).enviarFeedback(extraccionId, feedback)
          await repo.marcarSesion(sesionId, { feedbackEnviadoEn: new Date() }, ctx.userId)
          return
        } catch (err) {
          logger.warn({ sesionId, err: err instanceof Error ? err.message : String(err) }, 'Asistente: no se pudo enviar el feedback a DataNorm')
          if (err instanceof ErrorDataNorm && err.status >= 400 && err.status < 500 && err.status !== 429) return
        }
      }
    }))
  })
}

// ─── Acción ──────────────────────────────────────────────────────────────────

export const recepcionCargar: AccionAsistente = {
  manifiesto: {
    nombre: ACCION,
    titulo: 'Cargar una recepción',
    descripcion:
      'Cargar una recepción de fruta (pallets de un productor contra su Orden de Compra) desde una foto, PDF o Excel del documento de despacho o packing list.',
    ejemplos: [
      'carga los pallets adjuntos para el productor Mondasol de la planta Mondasol con fecha de hoy',
      'recepciona este packing list de la OC-2026-0045',
      'sube la recepción de la foto',
    ],
    parametros: {
      type: 'object',
      properties: {
        productor: { type: 'string', description: 'Productor (nombre o código)' },
        planta: { type: 'string', description: 'Planta donde se recibe' },
        fecha: { type: 'string', format: 'date', description: 'Fecha de la recepción' },
        ordenCompra: { type: 'string', description: 'N° de la Orden de Compra (ej. OC-2026-0045)' },
      },
      additionalProperties: false,
    },
    aceptaAdjuntos: true,
    adjuntosObligatorios: true,
    asincronica: true,
  },
  permiso: { item: 'COMPRAS_RECEPCION', nivel: 'TOTAL' },

  async disponible() {
    return (await obtenerConfigExtraccion()) !== null
  },

  async proponer(ctx, s) {
    const existente = await repo.getSesionPorClave(ctx.userId, TIPO, s.claveIdempotencia)
    if (existente) return actualizarProcesando(ctx, existente)
    if (ctx.temporadaId == null) throw new ValidationError('La empresa no tiene una temporada predeterminada en FAS.')
    if (!(await obtenerConfigExtraccion())) {
      throw new BusinessError('CARGA_ASISTIDA_NO_DISPONIBLE', 'La carga asistida no está habilitada en esta empresa.', 422)
    }

    const p: Propuesta = { textoOriginal: s.textoOriginal, parametros: s.parametros, cabecera: {} }
    let sesion: repo.SesionAsistente
    try {
      sesion = await repo.crearSesion({
        tipo: TIPO,
        temporadaId: ctx.temporadaId,
        usuarioId: ctx.userId,
        claveIdempotencia: s.claveIdempotencia,
        estado: 'PROCESANDO',
        propuesta: json(p),
        palletId: null,
        ultimaRespuesta: json(PROCESANDO('-')),
        archivos: s.adjuntos,
      })
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const otra = await repo.getSesionPorClave(ctx.userId, TIPO, s.claveIdempotencia)
        if (otra) return actualizarProcesando(ctx, otra)
      }
      throw err
    }
    lanzarEnSegundoPlano(ctx, sesion.id)
    return { status: 202, respuesta: PROCESANDO(sesion.codigo) }
  },

  async estado(ctx, refSistema) {
    return actualizarProcesando(ctx, await sesionDe(ctx, refSistema))
  },

  async responder(ctx, refSistema, respuesta, claveIdempotencia) {
    const s = await sesionDe(ctx, refSistema)
    const previas = (s.respuestasPorClave ?? {}) as Record<string, RespuestaAccion>
    if (previas[claveIdempotencia]) return previas[claveIdempotencia]
    if (s.estado !== 'FALTAN_DATOS') throw new BusinessError('NO_EDITABLE', 'La propuesta no espera respuestas.', 409)
    const p = s.propuesta as unknown as Propuesta
    if (!p.faltante || respuesta.clave !== p.faltante.clave) {
      throw new BusinessError('CLAVE_INESPERADA', `Se esperaba la respuesta a "${p.faltante?.clave ?? '—'}".`, 409)
    }

    const c = p.cabecera
    const listas =
      c.ordenCompraId != null && c.productorId != null
        ? await armarValoresValidos({ ordenCompraId: c.ordenCompraId, instructivoIds: [], productorIds: [c.productorId] })
        : null
    const problema = p.faltante.clave.startsWith(PREFIJO_COLUMNA) ? await responderColumna(p, respuesta) : aplicarRespuesta(p, respuesta, listas)
    let estado: Paso['estado']
    let resultado: RespuestaAccion
    if (problema) {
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
      { estado, propuesta: json(p), respuestasPorClave: json({ ...previas, [claveIdempotencia]: resultado }), ultimaRespuesta: json(resultado) },
      ctx.userId,
    )
    if (!ok) fueCarrera()
    return resultado
  },

  async ejecutar(ctx, refSistema, aceptarAdvertencias, claveIdempotencia) {
    const s = await sesionDe(ctx, refSistema)
    if (s.claveEjecucion === claveIdempotencia && (s.estado === 'CARGADA' || s.estado === 'ERROR')) {
      return s.ultimaRespuesta as unknown as RespuestaAccion
    }
    if (s.estado === 'CARGADA') throw new BusinessError('YA_EJECUTADA', 'La recepción ya se cargó.', 409)
    if (s.estado === 'CONFIRMANDO') throw new BusinessError('EN_CURSO', 'La recepción se está cargando; reintente en unos segundos.', 409)
    if (s.estado !== 'PROPUESTA') throw new BusinessError('NO_LISTA', 'La propuesta todavía no está lista para confirmar.', 409)

    if (!(await repo.actualizarSesion(s, ['PROPUESTA'], { estado: 'CONFIRMANDO', claveEjecucion: claveIdempotencia }, ctx.userId))) fueCarrera()
    const enCurso = (await repo.getSesion(s.id))!
    const p = s.propuesta as unknown as Propuesta
    const cerrar = async (estado: 'CARGADA' | 'ERROR' | 'FALTAN_DATOS' | 'PROPUESTA', r: RespuestaAccion, extra: { recepcionId?: number } = {}) => {
      await repo.actualizarSesion(
        enCurso,
        ['CONFIRMANDO'],
        { estado, propuesta: json(p), ultimaRespuesta: json(r), ...(estado === 'FALTAN_DATOS' ? { claveEjecucion: null } : {}), ...extra },
        ctx.userId,
      )
      return r
    }

    let recepcionId: number | null = null
    try {
      // Se revalida todo: los maestros, la OC o el stock pueden haber cambiado.
      p.aceptarTodas = aceptarAdvertencias
      const paso = await avanzar(ctx, p)
      p.aceptarTodas = undefined
      if (paso.estado !== 'PROPUESTA') return await cerrar(paso.estado, conRef(refSistema, paso.cuerpo))

      const c = p.cabecera
      const filas = p.filas!
      const recepcion = await recepcionesService.crearRecepcion(
        {
          ordenCompraId: c.ordenCompraId!,
          plantaId: c.plantaId!,
          direccionPlantaId: c.direccionPlantaId!,
          fechaRecepcion: parseFechaIso(c.fechaRecepcion!)!,
          observaciones: `Cargada con el Asistente (${s.codigo})`,
        },
        ctx.userId,
      )
      recepcionId = recepcion.id
      for (const a of await repo.getArchivos(s.id)) {
        await recepcionesRepo.createAdjunto(recepcion.id, { nombre: a.nombre, mime: a.mime, tamano: a.contenido.length }, Buffer.from(a.contenido), ctx.userId)
      }
      await recepcionesService.cargarExcelAsistido(
        recepcion.id,
        { nombre: `Carga_asistida_${s.codigo}.xlsx`, datos: await generarExcelSistema(aFeedback(filas)) },
        TEMPLATE_SISTEMA,
        { aceptarAdvertencias: true, userId: ctx.userId },
      )
      const r = await cerrar(
        'CARGADA',
        {
          refSistema,
          estado: 'EJECUTADA',
          mensaje: `Listo: recepción ${recepcion.numero} cargada con ${new Set(filas.map((f) => textoCelda(f.valores.NUMERO_PALLET))).size} pallets.`,
          resumen: resumen(p, filas, { id: recepcion.id, numero: recepcion.numero }),
        },
        { recepcionId: recepcion.id },
      )
      enviarFeedback(ctx, s.id, p)
      return r
    } catch (err) {
      if (err instanceof BusinessError && err.statusCode < 500) {
        // Rechazo de negocio (crear la Recepción o el motor): terminal. Si el
        // motor rechazó, la Recepción queda RECHAZADA con el Excel como evidencia.
        const detalle = (err.details as { diferencias?: unknown } | undefined)?.diferencias
        const extra = Array.isArray(detalle) ? ` ${detalle.slice(0, 5).join(' · ')}` : ''
        return cerrar(
          'ERROR',
          { refSistema, estado: 'ERROR', error: { code: 'RECEPCION_RECHAZADA', message: recortar(`${err.message}.${extra}`, 2000) } },
          recepcionId != null ? { recepcionId } : {},
        )
      }
      if (recepcionId != null) {
        // La Recepción ya existe: no se puede volver a PROPUESTA (crearía otra).
        logger.error({ sesion: s.codigo, recepcionId, err }, 'Asistente: falla al cargar las líneas de la Recepción')
        return cerrar(
          'ERROR',
          { refSistema, estado: 'ERROR', error: { code: 'RECEPCION_INCOMPLETA', message: 'La recepción se creó pero no se pudieron cargar sus líneas: revísela en FAS.' } },
          { recepcionId },
        )
      }
      const actual = await repo.getSesion(s.id)
      if (actual) await repo.actualizarSesion(actual, ['CONFIRMANDO'], { estado: 'PROPUESTA', claveEjecucion: null }, ctx.userId)
      throw err
    }
  },

  async descartar(ctx, refSistema) {
    const s = await sesionDe(ctx, refSistema)
    if (s.estado === 'DESCARTADA') return
    if (s.estado === 'CARGADA') throw new BusinessError('YA_EJECUTADA', 'La recepción ya se cargó.', 409)
    if (s.estado === 'CONFIRMANDO') throw new BusinessError('EN_CURSO', 'La recepción se está cargando.', 409)
    if (!(await repo.actualizarSesion(s, [s.estado], { estado: 'DESCARTADA' }, ctx.userId))) fueCarrera()
  },
}

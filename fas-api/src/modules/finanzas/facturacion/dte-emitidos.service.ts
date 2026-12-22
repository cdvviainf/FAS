import type { Prisma } from '@prisma/client'
import { env } from '../../../config/env.js'
import { ValidationError } from '../../../shared/errors.js'
import { logger } from '../../../lib/logger.js'
import * as repo from './dte-emitidos.repository.js'
import * as libredte from './libredte.adapter.js'
import type { LibredteDtePayload } from './libredte.types.js'
import { encolarSeguimientoSii } from '../../ventas/cobranza/dte-seguimiento-sii.queue.js'

export interface EmitirDteTemporalInput {
  origenTipo: string
  origenId: number
  tipoDte: number
  payload: LibredteDtePayload
  rutEmisor: string
  rutReceptor: string
  creadoPor: string
  // Verificación de vigencia del origen ejecutada bajo el advisory lock antes de
  // crear el temporal — aborta si el borrador cambió (FAS-COB-F1-001).
  verificarVigencia?: (tx: Prisma.TransactionClient) => Promise<void>
}

// Orquesta la emisión del DTE temporal de un origen (hoy solo 'movimiento').
//
// Idempotente frente a reintentos Y a concurrencia (IMP-QA-R1-029, QA ronda 1):
// tomarDocumentoDteParaEmitir() decide atómicamente, bajo advisory lock, quién
// llama a LibreDTE (`debeEmitir`) — si ya hay un TEMPORAL_CREADO o ya hay otro
// intento EMITIENDO en curso para el mismo origen, este call NO vuelve a
// llamar a LibreDTE, solo devuelve la fila tal cual.
//
// DTE_PROVIDER (IMP-QA-R1-028, QA ronda 1): mismo criterio que AGL_PROVIDER en
// agl360.adapter.ts — si no es 'libredte' (default 'mock'), NUNCA se llama al
// adapter real; se registra un resultado simulado. Evita que dev/staging con
// la config default dispare llamadas reales a LibreDTE por accidente.
//
// Alcance actual (2026-09-21): solo llega hasta emitirTemporal(). generarReal()
// (folio, XML, timbrado real) es la Fase 2 — ver DocumentoDte en schema.prisma.
export async function emitirDteTemporal(input: EmitirDteTemporalInput) {
  const { doc, debeEmitir } = await repo.tomarDocumentoDteParaEmitir({
    origenTipo: input.origenTipo,
    origenId: input.origenId,
    tipoDte: input.tipoDte,
    rutEmisor: input.rutEmisor,
    rutReceptor: input.rutReceptor,
    payloadEnviado: input.payload,
    creadoPor: input.creadoPor,
    verificarVigencia: input.verificarVigencia,
  })

  if (!debeEmitir) return doc

  if (env.DTE_PROVIDER !== 'libredte') {
    const codigoMock = `MOCK-${doc.id}-${Date.now().toString(36)}`
    return repo.marcarTemporalCreado(doc.id, codigoMock, input.creadoPor)
  }

  const resultado = await libredte.emitirTemporal(input.payload, { normalizar: '1', formato: 'json' })
  if (!resultado.ok || !resultado.data?.codigo) {
    return repo.marcarError(doc.id, resultado.error ?? 'LibreDTE no devolvió un código de documento temporal', input.creadoPor)
  }
  return repo.marcarTemporalCreado(doc.id, resultado.data.codigo, input.creadoPor)
}

export async function obtenerDocumentoDte(origenTipo: string, origenId: number) {
  return repo.getDocumentoDte(origenTipo, origenId)
}

// Rescata el PDF del DTE temporal (borrador) desde LibreDTE a partir del `codigo`
// guardado. En modo mock no hay documento real en LibreDTE.
export async function obtenerPdfTemporal(input: {
  tipoDte: number
  codigo: string
  rutEmisor: string
  rutReceptor: string
}): Promise<{ ok: true; pdf: Buffer } | { ok: false; error: string }> {
  if (env.DTE_PROVIDER !== 'libredte') {
    return {
      ok: false,
      error: 'El PDF del borrador solo está disponible con el proveedor real (DTE_PROVIDER=libredte); en modo mock no hay documento en LibreDTE.',
    }
  }
  const r = await libredte.obtenerPdfTemporal({
    dte: input.tipoDte,
    codigo: input.codigo,
    emisorSinDv: rutSinDv(input.rutEmisor),
    receptorSinDv: rutSinDv(input.rutReceptor),
  })
  if (!r.ok || !r.data) return { ok: false, error: r.error ?? 'LibreDTE no devolvió el PDF del borrador' }
  return { ok: true, pdf: r.data }
}

// Rescata el PDF del DTE REAL ya timbrado (con timbre y folio del SII) desde
// LibreDTE, a partir del folio asignado. En modo mock no hay documento real.
export async function obtenerPdfEmitido(input: {
  tipoDte: number
  folio: number
  rutEmisor: string
}): Promise<{ ok: true; pdf: Buffer } | { ok: false; error: string }> {
  if (env.DTE_PROVIDER !== 'libredte') {
    return {
      ok: false,
      error: 'El PDF timbrado solo está disponible con el proveedor real (DTE_PROVIDER=libredte); en modo mock no hay documento en LibreDTE.',
    }
  }
  const r = await libredte.obtenerPdfEmitido({
    dte: input.tipoDte,
    folio: input.folio,
    emisorSinDv: rutSinDv(input.rutEmisor),
  })
  if (!r.ok || !r.data) return { ok: false, error: r.error ?? 'LibreDTE no devolvió el PDF timbrado' }
  return { ok: true, pdf: r.data }
}

// RUT sin dígito verificador, numérico (ej. "77089369-0" → 77089369) — formato
// que exige generarReal() de LibreDTE en `emisor`/`receptor`.
export function rutSinDv(rut: string): number {
  const limpio = rut.replace(/[.\-]/g, '').trim()
  const cuerpo = limpio.slice(0, -1)
  return Number.parseInt(cuerpo, 10)
}

// Intenta extraer el folio real de la respuesta de POST /api/dte/documentos/generar.
// La forma exacta depende de la config de LibreDTE (folio en la raíz o dentro
// del DTE) — se buscan las ubicaciones conocidas y se deja el snapshot completo
// en respuestaGenerar para diagnóstico si ninguna calza.
function extraerFolio(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const candidatos = [
    d.folio,
    (d.dte as Record<string, unknown> | undefined)?.folio,
    ((d.Encabezado as Record<string, unknown> | undefined)?.IdDoc as Record<string, unknown> | undefined)?.Folio,
  ]
  for (const c of candidatos) {
    const n = typeof c === 'string' ? Number.parseInt(c, 10) : typeof c === 'number' ? c : NaN
    if (Number.isFinite(n) && n > 0) return n
  }
  return null
}

export interface GenerarDteRealInput {
  origenTipo: string
  origenId: number
  tipoDte: number
  rutEmisor: string
  rutReceptor: string
  creadoPor: string
  // Validación del origen bajo el advisory lock antes de pasar a GENERANDO
  // (ej. revalidar despacho vigente — FAS-GD-R3-004). Lanza para abortar.
  verificarVigencia?: (tx: Prisma.TransactionClient) => Promise<void>
}

// Segundo paso: timbra el DTE real (folio + envío SII) a partir del temporal ya
// creado. Idempotente/concurrente como emitirDteTemporal. Devuelve el
// DocumentoDte resultante — el caller decide qué hacer según `estado`
// (GENERADO = OK con folio; TEMPORAL_CREADO + errorMensaje = falló, reintentar).
export async function generarDteReal(input: GenerarDteRealInput) {
  const tomado = await repo.tomarDocumentoDteParaGenerar(input.origenTipo, input.origenId, input.creadoPor, input.verificarVigencia)
  if ('error' in tomado) throw new ValidationError(tomado.error)
  const { doc, debeGenerar } = tomado
  if (!debeGenerar) return doc

  if (env.DTE_PROVIDER !== 'libredte') {
    const folioMock = Math.floor(Date.now() / 1000) % 1_000_000
    return repo.marcarGenerado(doc.id, folioMock, { mock: true, codigo: doc.libredteCodigoTemporal }, input.creadoPor)
  }

  const resultado = await libredte.generarReal(
    {
      codigo: doc.libredteCodigoTemporal!,
      dte: input.tipoDte,
      emisor: rutSinDv(input.rutEmisor),
      receptor: rutSinDv(input.rutReceptor),
    },
    // getXML='1' para poder ofrecer la descarga del XML timbrado del documento.
    { getXML: '1' },
  )
  if (!resultado.ok) {
    const error = resultado.error ?? 'LibreDTE no pudo timbrar el DTE'
    // Error de estructura del XML: LibreDTE ya reservó y SALTÓ el folio. Reintentar
    // sobre el MISMO temporal repite el error y salta otro folio (lo advierte la
    // propia respuesta). Se marca ERROR para obligar a re-emitir el borrador con
    // el payload corregido antes de volver a firmar — excepción a la política
    // F1-A03 (reusar temporal), que sigue vigente para el resto de los errores.
    if (esFolioSaltado(error)) {
      logger.error({ documentoDteId: doc.id, tipoDte: input.tipoDte, error: error.slice(0, 500) }, 'DTE: folio saltado al timbrar — se exige re-emitir el borrador')
      return repo.marcarError(doc.id, error, input.creadoPor)
    }
    return repo.marcarErrorGenerar(doc.id, error, input.creadoPor)
  }
  const folio = extraerFolio(resultado.data)
  if (folio == null) {
    // LibreDTE respondió OK pero no se pudo extraer un folio válido de la forma
    // esperada — se trata como error de integración (NUNCA GENERADO sin folio,
    // FAS-EXP-IE-QA-003): el temporal sigue vigente para reintentar, y la
    // respuesta cruda queda en errorMensaje/logs para diagnóstico del formato.
    return repo.marcarErrorGenerar(
      doc.id,
      `LibreDTE timbró el documento pero no se pudo extraer el folio de la respuesta (revisar formato — respuesta: ${JSON.stringify(resultado.data).slice(0, 500)})`,
      input.creadoPor,
    )
  }
  const xml = extraerXml(resultado.data)
  const generado = await repo.marcarGenerado(doc.id, folio, resultado.data ?? null, input.creadoPor, xml)
  // Seguimiento automático del veredicto SII para guías y notas de crédito
  // (Monitor DTE, 2026-11-07). Las facturas encolan el suyo al pasar a
  // ENVIADA_SII. Best-effort: un fallo al encolar no revierte el timbrado.
  if (!ORIGENES_FACTURA.has(input.origenTipo)) {
    try {
      await encolarSeguimientoSii({ tipo: 'documento-dte', facturaId: generado.id, empresaId: generado.empresaId })
    } catch (err) {
      // Queda la consulta manual desde el Monitor DTE y el resync de arranque.
      logger.warn({ documentoDteId: generado.id, err: err instanceof Error ? err.message : String(err) }, 'Seguimiento SII: no se pudo encolar la guía/NC')
    }
  }
  return generado
}

// LibreDTE: "...el folio 4702 fue saltado, por lo que quedará sin usar y debe ser
// anulado en el SII...". Ese folio hay que anularlo a mano en el SII.
export function esFolioSaltado(error: string): boolean {
  return /fue saltado|folios? saltados?/i.test(error)
}

// Orígenes con seguimiento SII propio (estado ENVIADA_SII en su tabla).
export const ORIGENES_FACTURA = new Set(['factura-nacional', 'factura-exportacion'])

// Persiste el veredicto del SII en el DocumentoDte del origen (Monitor DTE).
export async function registrarEstadoSii(
  origenTipo: string,
  origenId: number,
  veredicto: 'PENDIENTE' | 'ACEPTADO' | 'RECHAZADO',
  glosa: string | null,
) {
  await repo.registrarEstadoSii(origenTipo, origenId, veredicto, glosa)
}

// Extrae el XML timbrado de la respuesta de generar (getXML=1). LibreDTE suele
// devolverlo en `xml` (texto o base64); se guarda tal cual para diagnóstico y
// descarga. La forma exacta se valida contra la respuesta real.
function extraerXml(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const candidatos = [d.xml, (d.dte as Record<string, unknown> | undefined)?.xml]
  for (const c of candidatos) {
    if (typeof c === 'string' && c.trim().length > 0) return c
  }
  return null
}

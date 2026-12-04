import { prisma } from '../../../lib/prisma.js'
import type { Prisma } from '@prisma/client'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION } from '../../../shared/advisory-locks.js'
import type { ContraparteDte } from './dte-emitidos.types.js'

// Lookups propios de Facturación (no reusar documentos.repository.ts, que no
// selecciona comuna y pertenece al Motor de Documentos interno, un dominio
// distinto). El payload de LibreDTE necesita CmnaRecep como texto (nombre de
// la comuna), no un id.
export async function getEmpresaParaDte(id: number): Promise<ContraparteDte | null> {
  const empresa = await prisma.empresa.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      rut: true,
      giro: true,
      razonSocial: true,
      direcciones: {
        where: { eliminadoEn: null },
        select: { direccion: true, comuna: { select: { descripcion: true } } },
        orderBy: [{ esPorDefecto: 'desc' }, { codigo: 'asc' }],
        take: 1,
      },
    },
  })
  if (!empresa) return null
  const dir = empresa.direcciones[0]
  return {
    rut: empresa.rut,
    giro: empresa.giro,
    razonSocial: empresa.razonSocial,
    direccion: dir?.direccion ?? null,
    comuna: dir?.comuna?.descripcion ?? null,
  }
}

export async function getEntidadParaDte(id: number): Promise<ContraparteDte | null> {
  const entidad = await prisma.entidad.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      identificador: true,
      giro: true,
      razonSocial: true,
      direcciones: {
        where: { eliminadoEn: null },
        select: { direccion: true, comuna: { select: { descripcion: true } } },
        orderBy: [{ esPorDefecto: 'desc' }, { codigo: 'asc' }],
        take: 1,
      },
    },
  })
  if (!entidad) return null
  const dir = entidad.direcciones[0]
  return {
    rut: entidad.identificador,
    giro: entidad.giro,
    razonSocial: entidad.razonSocial,
    direccion: dir?.direccion ?? null,
    comuna: dir?.comuna?.descripcion ?? null,
  }
}

// ─── documentos_dte ─────────────────────────────────────────────────────────

export async function getDocumentoDte(origenTipo: string, origenId: number) {
  return prisma.documentoDte.findFirst({ where: { eliminadoEn: null, origenTipo, origenId } })
}

interface DatosNuevoDocumentoDte {
  origenTipo: string
  origenId: number
  tipoDte: number
  rutEmisor: string
  rutReceptor: string
  payloadEnviado: unknown
  creadoPor: string
  // Verificación de vigencia OPCIONAL ejecutada DENTRO de la sección crítica
  // (bajo el advisory lock, antes de crear/actualizar el DocumentoDte). El caller
  // la usa para abortar si el documento origen cambió entre que armó el payload
  // y este momento — así el temporal persistido siempre corresponde al origen
  // vigente (FAS-COB-F1-001). Si lanza, la transacción se revierte sin escribir.
  verificarVigencia?: (tx: Prisma.TransactionClient) => Promise<void>
}

export interface DocumentoDteTomado {
  doc: Prisma.DocumentoDteGetPayload<Record<string, never>>
  // true = este caller "ganó" el turno y debe llamar a LibreDTE; false = ya
  // hay un resultado (TEMPORAL_CREADO) o ya hay otro intento en curso
  // (EMITIENDO) — el caller NO debe volver a llamar a LibreDTE, solo
  // devolver `doc` tal cual (IMP-QA-R1-029, QA ronda 1).
  debeEmitir: boolean
}

// Mismo patrón que crearDocumentoEmitidoIdempotente (documentos.repository.ts,
// DOC-QA-003): advisory lock dentro de una transacción, relectura antes de
// escribir. A diferencia de ese caso, acá la sección crítica también decide
// atómicamente QUIÉN llama a LibreDTE (transición a EMITIENDO), porque la
// llamada externa en sí ocurre fuera de la transacción — no tiene sentido
// mantener una transacción de Postgres abierta (con el advisory lock tomado)
// durante los ~30s de timeout del adapter.
export async function tomarDocumentoDteParaEmitir(data: DatosNuevoDocumentoDte): Promise<DocumentoDteTomado> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION}::int, hashtext(${`${data.origenTipo}:${data.origenId}`}))`

    // Vigencia del origen bajo el lock, antes de tocar nada (FAS-COB-F1-001).
    if (data.verificarVigencia) await data.verificarVigencia(tx)

    const existente = await tx.documentoDte.findFirst({ where: { eliminadoEn: null, origenTipo: data.origenTipo, origenId: data.origenId } })

    if (existente) {
      // Estados terminales o en curso: no se re-emite. GENERADO es terminal
      // (timbrado real, folio consumido) — reenviar NUNCA debe devolverlo a
      // EMITIENDO ni disparar un segundo timbrado (FAS-COB-F1-005).
      if (existente.estado === 'TEMPORAL_CREADO' || existente.estado === 'EMITIENDO' || existente.estado === 'GENERADO' || existente.estado === 'GENERANDO') {
        return { doc: existente, debeEmitir: false }
      }
      // PENDIENTE (no debería persistir, ver abajo) o ERROR — reintento: este
      // caller toma el turno. Refresca el snapshot completo (payload/RUTs/
      // tipoDte) con lo recién calculado por el caller — sin esto, `payloadEnviado`
      // quedaba con los datos del intento fallido aunque LibreDTE recibiera el
      // payload recalculado (IMP-QA-R2-031, QA ronda 2): la auditoría no
      // correspondía al intento realmente enviado.
      const doc = await tx.documentoDte.update({
        where: { id: existente.id },
        data: {
          estado: 'EMITIENDO',
          tipoDte: data.tipoDte,
          rutEmisor: data.rutEmisor,
          rutReceptor: data.rutReceptor,
          payloadEnviado: data.payloadEnviado as never,
          errorMensaje: null,
          actualizadoPor: data.creadoPor,
        },
      })
      return { doc, debeEmitir: true }
    }

    const doc = await tx.documentoDte.create({
      data: {
        empresaId: getEmpresaIdActual()!,
        origenTipo: data.origenTipo,
        origenId: data.origenId,
        tipoDte: data.tipoDte,
        estado: 'EMITIENDO',
        rutEmisor: data.rutEmisor,
        rutReceptor: data.rutReceptor,
        payloadEnviado: data.payloadEnviado as never, // JSON de Prisma — el shape real lo define LibredteDtePayload
        creadoPor: data.creadoPor,
      },
    })
    return { doc, debeEmitir: true }
  })
}

export async function marcarTemporalCreado(id: number, codigo: string, actualizadoPor: string) {
  return prisma.documentoDte.update({
    where: { id },
    data: { estado: 'TEMPORAL_CREADO', libredteCodigoTemporal: codigo, errorMensaje: null, actualizadoPor },
  })
}

export async function marcarError(id: number, mensaje: string, actualizadoPor: string) {
  return prisma.documentoDte.update({
    where: { id },
    data: { estado: 'ERROR', errorMensaje: mensaje, actualizadoPor },
  })
}

// ─── generarReal() — timbrado real (Fase 2, 2026-09-24) ──────────────────────

export interface DocumentoDteParaGenerar {
  doc: Prisma.DocumentoDteGetPayload<Record<string, never>>
  // true = este caller "ganó" el turno y debe llamar a generarReal(); false =
  // ya está GENERADO (folio asignado) o hay otro intento GENERANDO en curso.
  debeGenerar: boolean
}

// Análogo a tomarDocumentoDteParaEmitir pero para el segundo paso (generarReal).
// Solo procede si hay un TEMPORAL_CREADO (existe libredteCodigoTemporal). Mismo
// advisory lock por origen: emitir y generar del mismo origen nunca corren a la
// vez. Un ERROR previo de generar deja la fila en TEMPORAL_CREADO (el temporal
// sigue vigente), así que un reintento vuelve a entrar acá.
export async function tomarDocumentoDteParaGenerar(
  origenTipo: string,
  origenId: number,
  actualizadoPor: string,
  // Validación del origen bajo el advisory lock, antes de pasar a GENERANDO
  // (ej. revalidar que el Embarque siga despachado — FAS-GD-R3-004). Puede
  // lanzar para abortar el timbrado.
  verificarVigencia?: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<DocumentoDteParaGenerar | { error: string }> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION}::int, hashtext(${`${origenTipo}:${origenId}`}))`

    if (verificarVigencia) await verificarVigencia(tx)

    const existente = await tx.documentoDte.findFirst({ where: { eliminadoEn: null, origenTipo, origenId } })
    if (!existente) return { error: 'No existe un DTE temporal para timbrar — emite primero el documento' }
    if (existente.estado === 'GENERADO') return { doc: existente, debeGenerar: false }
    if (existente.estado === 'GENERANDO') return { doc: existente, debeGenerar: false }
    if (existente.estado !== 'TEMPORAL_CREADO' || !existente.libredteCodigoTemporal) {
      return { error: 'El DTE no está en un estado timbrable (falta el paso temporal previo)' }
    }

    const doc = await tx.documentoDte.update({
      where: { id: existente.id },
      data: { estado: 'GENERANDO', errorMensaje: null, actualizadoPor },
    })
    return { doc, debeGenerar: true }
  })
}

export async function marcarGenerado(
  id: number,
  folio: number | null,
  respuesta: unknown,
  actualizadoPor: string,
  xml: string | null = null,
) {
  return prisma.documentoDte.update({
    where: { id },
    data: {
      estado: 'GENERADO',
      folio,
      respuestaGenerar: respuesta as never,
      xml,
      generadoEn: new Date(),
      errorMensaje: null,
      actualizadoPor,
      // Recién firmado: el veredicto del SII llega después (Monitor DTE).
      estadoSii: 'PENDIENTE',
      estadoSiiGlosa: null,
      estadoSiiConsultadoEn: null,
    },
  })
}

// ─── Estado SII (Monitor DTE, 2026-11-07) ───────────────────────────────────

// Persiste el veredicto del SII en el DocumentoDte del origen. Solo toca filas
// GENERADO (firmadas). Scoped a la empresa activa por la extensión de tenancy.
export async function registrarEstadoSii(
  origenTipo: string,
  origenId: number,
  veredicto: 'PENDIENTE' | 'ACEPTADO' | 'RECHAZADO',
  glosa: string | null,
) {
  return prisma.documentoDte.updateMany({
    where: { eliminadoEn: null, origenTipo, origenId, estado: 'GENERADO' },
    data: { estadoSii: veredicto, estadoSiiGlosa: glosa ? glosa.slice(0, 2000) : null, estadoSiiConsultadoEn: new Date() },
  })
}

// DTE firmados sin veredicto del SII que NO son facturas (guías y notas de
// crédito) — las facturas tienen su propio seguimiento por estado ENVIADA_SII.
// Para el resync de arranque del seguimiento automático (bajo empresaContext).
export async function getDocumentosDteSiiPendientes() {
  return prisma.documentoDte.findMany({
    where: {
      eliminadoEn: null, estado: 'GENERADO',
      estadoSii: 'PENDIENTE',
      folio: { not: null },
      origenTipo: { notIn: ['factura-nacional', 'factura-exportacion'] },
    },
    select: { id: true, empresaId: true },
  })
}

// Falla del timbrado: el temporal sigue vigente, así que se vuelve a
// TEMPORAL_CREADO (no ERROR) para permitir reintentar generarReal sin re-emitir.
export async function marcarErrorGenerar(id: number, mensaje: string, actualizadoPor: string) {
  return prisma.documentoDte.update({
    where: { id },
    data: { estado: 'TEMPORAL_CREADO', errorMensaje: mensaje, actualizadoPor },
  })
}

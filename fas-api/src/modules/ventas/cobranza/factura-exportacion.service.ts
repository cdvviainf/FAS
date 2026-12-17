import { Prisma } from '@prisma/client'
import { env } from '../../../config/env.js'
import { BusinessError, NotFoundError, ValidationError } from '../../../shared/errors.js'
import { logger } from '../../../lib/logger.js'
import { encolarSeguimientoSii } from './dte-seguimiento-sii.queue.js'
import { siguienteCodigo } from '../../config/prefijos-codigo/prefijos-codigo.service.js'
import { validarYCompletarLineas } from './proforma.service.js'
import * as dteService from '../../finanzas/facturacion/dte-emitidos.service.js'
import * as dteRepo from '../../finanzas/facturacion/dte-emitidos.repository.js'
import * as libredte from '../../finanzas/facturacion/libredte.adapter.js'
import { esFacturaTimbrada, esFacturaConDocumentoDescargable, esFacturaConsultableSii, interpretarEstadoSii } from './sii-estado.js'
import { mapFacturaExportacionA110, type LineaFacturaExportacion, type ReferenciaFacturaExportacion } from '../../finanzas/facturacion/mappers/factura-exportacion.mapper.js'
import { obtenerTipoCambio } from '../../finanzas/facturacion/tipo-cambio.adapter.js'
import { factorFob, resolverFleteSeguro, totalClausula, unitarioFob } from './clausula-flete-seguro.js'
import { cuotaParaDte, derivarEstadoCobranza, fechaEnvioDocumentosEfectiva, inicioDeHoy } from './cobranza-estado.js'
import * as ncService from './nota-credito.service.js'
import { descripcionLinea, type Idioma } from './descripcion-idioma.js'
import * as repo from './factura-exportacion.repository.js'
import type {
  DimensionProforma,
  FacturaExportacionActualizarInput,
  FacturasExportacionListFilters,
  ProformaLineaInput,
} from './factura-exportacion.types.js'

const ORIGEN_TIPO = 'factura-exportacion'
const TIPO_DTE_FACTURA_EXPORTACION = 110
// RUT genérico de receptor extranjero en DTE de exportación (mismo que usa el mapper).
const RUT_RECEPTOR_EXTRANJERO = '55555555-5'
// Código de referencia para el Instructivo de Embarque (2026-10-13). El
// Instructivo no es documento tributario y no tiene código SII; se usa un
// código libre corto (RazonRef lleva el significado). Confirmar contra el
// primer DTE real que el SII no lo rechace; si así fuera, ajustar aquí.
const TPO_DOC_REF_INSTRUCTIVO = 'INS'

// Suma exacta en centavos (evita arrastre de float) — mismo criterio que Proforma.
function sumarMontos(montos: number[]): number {
  return montos.reduce((acc, m) => acc + Math.round(m * 100), 0) / 100
}

// Largo máximo del <NumId> del receptor extranjero (SII, Formato DTE v2.5, campo
// 53: ALFA, Largo Max 20).
const MAX_NUMID_RECEPTOR = 20

// Extrae el PRIMER código de identificación del TAXID del cliente. El campo suele
// venir con varios IDs y etiquetas (ej. "IEC/PAN: ABOFA8252F - FSSAI NO: 10019...
// - GST: 27ABOFA8252F1Z8"); el SII solo admite UN identificador en <NumId>. Se
// separa por los delimitadores que dividen IDs distintos (coma, punto y coma,
// pipe, salto de línea, " - " y " / " con espacios — NO el guion pegado, para no
// romper códigos como "99-1234567"), se quita la etiqueta (lo anterior al último
// ":") y se toma el primer segmento no vacío. Devuelve null si no hay nada.
// NumId del cliente (FAS-DTE-PREFLIGHT-QA-001): TAXID y, si viene vacío o sin
// código, el `identificador` (clientes previos al campo TAXID). Fuente única para
// el panel, el gate de envío y el payload del DTE 110.
function numIdCliente(c: { taxId: string | null; identificador: string | null }): string | null {
  return resolverNumIdReceptor(c.taxId) ?? resolverNumIdReceptor(c.identificador)
}

function resolverNumIdReceptor(raw: string | null | undefined): string | null {
  if (!raw) return null
  const segmentos = raw.split(/\s*[\n,;|]\s*|\s+-\s+|\s+\/\s+/)
  for (const segmento of segmentos) {
    // Quita la etiqueta ("GST:", "IEC/PAN:", etc.): lo que va tras el último ":".
    const sinEtiqueta = segmento.includes(':') ? segmento.slice(segmento.lastIndexOf(':') + 1) : segmento
    const codigo = sinEtiqueta.trim()
    if (codigo) return codigo
  }
  return null
}

function requireEmbarqueDespachado(embarque: { despachadoEn: Date | null; despachoAnuladoEn: Date | null }) {
  const despachado = !!embarque.despachadoEn && !embarque.despachoAnuladoEn
  if (!despachado) throw new ValidationError('Este Embarque debe estar despachado antes de facturar')
}

// Idioma normalizado (ES/EN); cualquier otro valor cae a ES.
function normalizarIdioma(idioma: string | null | undefined): Idioma {
  return idioma === 'EN' ? 'EN' : 'ES'
}

// El DTE del SII (110/112) se emite SIEMPRE en español (2026-11-13, decisión de
// negocio): el idioma de la Factura solo afecta la pantalla. Por eso ya no hay
// barrera de "descripción extranjera" al enviar al SII.
const IDIOMA_DTE: Idioma = 'ES'

// Unidad de medida de cada ítem del DTE 110 (UnmdItem, SII máx. 4 caracteres).
const UNIDAD_ITEM_DTE = 'CAJA'

// Referencia del DUS (Documento Único de Salida) — código SII 807.
const TPO_DOC_REF_DUS = '807'

// ─── Crear borrador desde una Proforma emitida ───────────────────────────────
export async function crearBorradorDesdeProforma(proformaId: number, userId: string) {
  const proforma = await repo.getProformaEmitidaParaFactura(proformaId)
  if (!proforma) throw new NotFoundError('Proforma', String(proformaId))
  if (proforma.estado !== 'EMITIDA') {
    throw new ValidationError('Solo se puede facturar una Proforma emitida')
  }

  const embarque = await repo.getEmbarqueParaFacturaDte(proforma.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(proforma.embarqueId))
  requireEmbarqueDespachado(embarque)

  // Tipo de Venta (2026-10-06): la Factura de Exportación es un DTE 110 (venta
  // al exterior). Si el Cierre Comercial se marcó como venta NACIONAL, no hay
  // ruta de facturación nacional todavía — se bloquea la generación.
  if (embarque.notaVenta.tipoVenta === 'NACIONAL') {
    throw new ValidationError(
      'El Cierre Comercial es una venta NACIONAL: no admite Factura de Exportación (DTE 110). Cámbialo a Exportación o usa la facturación nacional cuando esté disponible.',
    )
  }

  const existente = await repo.getFacturaActivaPorEmbarque(proforma.embarqueId)
  if (existente) {
    throw new ValidationError('Este Embarque ya tiene una Factura de Exportación — anúlala antes de crear otra (CB2)')
  }

  const codigo = await siguienteCodigo('facturaExportacion')
  if (!codigo) {
    throw new ValidationError(
      'No hay un prefijo de código configurado para Factura de Exportación (Configuración › Prefijos de Código)',
    )
  }

  // "Separar cantidades" es SOLO de la Proforma (2026-12-14): en la Factura
  // (documento legal del SII) el valor separado vuelve al precio de la fruta.
  const lineas = proforma.lineas.map((l) => unirSeparacion({
    descripcion: l.descripcion,
    especieId: l.especieId,
    variedadId: l.variedadId,
    articuloId: l.articuloId,
    calibreId: l.calibreId,
    categoriaId: l.categoriaId,
    etiquetaId: l.etiquetaId,
    cantidadCajas: l.cantidadCajas,
    precioUnitario: Number(l.precioUnitario),
    montoLinea: Number(l.montoLinea),
    separacionDescripcion: l.separacionDescripcion,
    separacionPrecioUnitario: l.separacionPrecioUnitario == null ? null : Number(l.separacionPrecioUnitario),
  }))
  const montoTotal = sumarMontos(lineas.map((l) => l.montoLinea))

  // Flete/Seguro se heredan de la Proforma (ya validados al emitirla) como
  // punto de partida; siguen siendo editables mientras la Factura esté en
  // BORRADOR. Se revalidan igual contra la cláusula, por si sus flags o el
  // total cambiaron entre la emisión de la Proforma y la creación de la Factura.
  // El modo del flete (resta/suma) se hereda de la Proforma.
  const fleteSumaAlPrecio = proforma.fleteSumaAlPrecio
  const { montoFlete, montoSeguro } = resolverFleteSeguro(embarque.clausulaVenta, montoTotal, {
    montoFlete: proforma.montoFlete == null ? null : Number(proforma.montoFlete),
    montoSeguro: proforma.montoSeguro == null ? null : Number(proforma.montoSeguro),
  }, fleteSumaAlPrecio)

  // Tipo de cambio: se sugiere automáticamente desde el Banco Central (dólar/euro
  // observado) al crear el borrador, salvo que la moneda sea la base (CLP). Si la
  // fuente falla o la moneda no tiene serie, queda null — el usuario lo obtiene o
  // ingresa manualmente en el editor antes de enviar al SII.
  let tipoCambio: number | null = null
  let fechaTipoCambio: Date | null = null
  if (!embarque.notaVenta.moneda.esMonedaBase) {
    // Tipo de cambio de la FECHA DEL DOCUMENTO (2026-10-06), no del día: se usa
    // la fechaDocumento heredada de la Proforma; si es null, el adapter cae al
    // valor más reciente (hoy).
    const tc = await obtenerTipoCambio(embarque.notaVenta.moneda.codigo, proforma.fechaDocumento ?? undefined)
    if ('valor' in tc) {
      tipoCambio = tc.valor
      fechaTipoCambio = tc.fecha ? new Date(tc.fecha) : null
    }
  }

  try {
    return await repo.crearBorrador(
      {
        embarqueId: proforma.embarqueId,
        proformaId: proforma.id,
        codigo,
        clienteId: proforma.clienteId,
        monedaId: proforma.monedaId,
        condicionPagoId: proforma.condicionPagoId,
        dimensiones: proforma.dimensionesAgrupacion,
        // Idioma y fecha del documento se heredan de la Proforma; ambos son
        // editables mientras la Factura esté en BORRADOR.
        idioma: proforma.idioma,
        fechaDocumento: proforma.fechaDocumento ?? null,
        montoTotal,
        montoFlete,
        montoSeguro,
        fleteSumaAlPrecio,
        tipoCambio,
        fechaTipoCambio,
        observaciones: proforma.observaciones ?? null,
        lineas,
      },
      userId,
    )
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ValidationError('Este Embarque ya tiene una Factura de Exportación — recarga e intenta de nuevo')
    }
    throw err
  }
}

// ─── Editar valores/agrupación (solo BORRADOR) ───────────────────────────────
export async function actualizarBorrador(id: number, body: FacturaExportacionActualizarInput, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  if (factura.estado !== 'BORRADOR') {
    throw new ValidationError('Solo se puede editar una Factura en estado Borrador')
  }

  // Reusa el motor de agrupación canónica de la Proforma: revalida las líneas
  // contra los pallets reales del Embarque y deriva montoLinea = precio × cajas.
  // La Factura no lleva "Separar cantidades" (solo la Proforma, 2026-12-14): si
  // llega, se une al precio de la fruta.
  const lineas = (
    await validarYCompletarLineas(factura.embarqueId, body.dimensiones as DimensionProforma[], body.lineas as ProformaLineaInput[])
  ).map(unirSeparacion)
  const montoTotal = sumarMontos(lineas.map((l) => l.montoLinea))

  // Flete/Seguro según la cláusula de venta (flags en la Nota de Venta del
  // Embarque). Se exigen solo si la cláusula lo indica.
  const embarque = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(factura.embarqueId))
  // Modo del flete (resta/suma): editable en BORRADOR; si el body no lo trae,
  // se conserva el de la factura.
  const fleteSumaAlPrecio = body.fleteSumaAlPrecio ?? factura.fleteSumaAlPrecio
  const { montoFlete, montoSeguro } = resolverFleteSeguro(embarque.clausulaVenta, montoTotal, {
    montoFlete: body.montoFlete,
    montoSeguro: body.montoSeguro,
  }, fleteSumaAlPrecio)

  // Tipo de cambio: se conserva la fecha de la paridad observada mientras el
  // valor no cambie. Si el usuario lo edita, se sella con la fecha de la paridad
  // informada por el frontend (la real del Banco Central cuando viene de
  // "Obtener"); en ingreso manual —sin fecha— se cae a la fecha de edición. Si
  // borra el valor, queda null. BRT-R1-003 (antes siempre sellaba new Date()).
  const tipoCambio = body.tipoCambio ?? null
  const tipoCambioPrevio = factura.tipoCambio == null ? null : Number(factura.tipoCambio)
  const tipoCambioCambio = tipoCambio !== tipoCambioPrevio
  const fechaTipoCambio = tipoCambioCambio
    ? tipoCambio != null
      ? body.fechaTipoCambio
        ? new Date(body.fechaTipoCambio)
        : new Date()
      : null
    : factura.fechaTipoCambio

  // El repo actualiza el borrador y descarta el DTE temporal descartable en una
  // sola transacción bajo el advisory lock del origen (FAS-COB-F1-001), para que
  // "Firmar" nunca timbre un payload viejo.
  return repo.actualizarBorrador(
    id,
    {
      dimensiones: body.dimensiones as DimensionProforma[],
      idioma: normalizarIdioma(body.idioma),
      fechaDocumento: body.fechaDocumento ? new Date(body.fechaDocumento) : null,
      montoTotal,
      montoFlete,
      montoSeguro,
      fleteSumaAlPrecio,
      tipoCambio,
      fechaTipoCambio,
      observaciones: body.observaciones ?? null,
      lineas,
    },
    userId,
  )
}

// ─── Generación de Cuotas (CB5/CB6) ──────────────────────────────────────────
// Copia el snapshot NotaVentaCuotaPago del Cierre Comercial. PORCENTAJE se
// recalcula contra el montoTotal real de la Factura; MONTO_UNITARIO usa el monto
// ya congelado. Vencimiento = fecha de referencia + plazoDias; FACTURA usa la
// fecha de emisión, ZARPE/ARRIBO las del Embarque y ENVIO_DOCUMENTOS la fecha de
// envío de documentos del Embarque (2026-11-13; null mientras no se cargue) y
// PROFORMA la fecha de la Proforma de origen (2026-12-17).
// El descuadre de redondeo (si existe) se ajusta en la última cuota.
// Total del documento SII (2026-11-17): las cuotas SIEMPRE van sobre él.
// Misma cuenta que los ítems del DTE (construirPayloadDte): fruta (a FOB si
// resta, a precio de cierre si suma) + ítems FLETE/SEGURO siempre. Redondeo por
// ítem a 2 decimales, como el MontoItem del SII.
// "Separar cantidades" (2026-11-10) aplica SOLO a la Proforma (2026-12-14): la
// Factura de Exportación es el documento legal del SII y lleva UNA línea por
// fruta con el precio completo por caja (fruta + valor separado). Se une al
// crear la Factura desde la Proforma, al guardarla y —por si un borrador antiguo
// aún la trae— al armar el DTE 110.
const round4 = (n: number) => Math.round(n * 10_000) / 10_000
function precioUnido(l: { precioUnitario: unknown; separacionDescripcion?: string | null; separacionPrecioUnitario?: unknown }): number {
  const sep = l.separacionDescripcion != null && l.separacionPrecioUnitario != null ? Number(l.separacionPrecioUnitario) : 0
  return round4(Number(l.precioUnitario) + sep)
}
export function unirSeparacion<T extends { cantidadCajas: number; precioUnitario: number; montoLinea: number; separacionDescripcion: string | null; separacionPrecioUnitario: number | null }>(l: T): T {
  if (l.separacionDescripcion == null || l.separacionPrecioUnitario == null) return l
  const precioUnitario = precioUnido(l)
  return {
    ...l,
    precioUnitario,
    montoLinea: Math.round(precioUnitario * l.cantidadCajas * 100) / 100,
    separacionDescripcion: null,
    separacionPrecioUnitario: null,
  }
}

interface FacturaTotalDocumento {
  montoTotal: unknown
  montoFlete: unknown
  montoSeguro: unknown
  fleteSumaAlPrecio: boolean
  lineas: { cantidadCajas: unknown; precioUnitario: unknown; separacionDescripcion?: string | null; separacionPrecioUnitario?: unknown }[]
}
// PrcItem del DTE con 6 decimales (máx. del SII) → el total cuadra al centavo.
const DECIMALES_PRECIO_DTE = 6
function totalDocumento110(factura: FacturaTotalDocumento): number {
  const r2 = (n: number) => Math.round(n * 100) / 100
  const flete = factura.montoFlete == null ? null : Number(factura.montoFlete)
  const seguro = factura.montoSeguro == null ? null : Number(factura.montoSeguro)
  const factor = factorFob(Number(factura.montoTotal), flete, seguro, factura.fleteSumaAlPrecio)
  let total = 0
  for (const l of factura.lineas) {
    const cajas = Number(l.cantidadCajas)
    total += r2(cajas * unitarioFob(precioUnido(l), factor, DECIMALES_PRECIO_DTE))
  }
  total += (flete ?? 0) + (seguro ?? 0)
  return r2(total)
}

async function construirCuotas(
  notaVentaId: number,
  montoTotal: number,
  fechaEmision: Date,
  embarque: {
    reservaManual: boolean
    fechaZarpeManual: Date | null
    fechaArribo: Date | null
    fechaEnvioDocumentos: Date | null
    solicitudReserva: { fechaZarpe: Date | null } | null
  },
  proformaId: number,
): Promise<repo.CuotaPersistir[]> {
  const cuotasPago = await repo.getCuotasPagoNotaVenta(notaVentaId)
  if (cuotasPago.length === 0) return []
  const fechaProforma = cuotasPago.some((c) => c.fechaReferencia === 'PROFORMA') ? await repo.getFechaProforma(proformaId) : null

  const fechaZarpe = embarque.reservaManual ? embarque.fechaZarpeManual : embarque.solicitudReserva?.fechaZarpe ?? null
  const fechasPorReferencia: Record<string, Date | null> = {
    FACTURA: fechaEmision,
    ZARPE: fechaZarpe,
    ARRIBO: embarque.fechaArribo,
    // Sin fecha de envío de documentos cargada → ETD + 7 días (2026-12-15).
    ENVIO_DOCUMENTOS: fechaEnvioDocumentosEfectiva(embarque.fechaEnvioDocumentos, fechaZarpe),
    // Fecha de la Proforma de origen (2026-12-17).
    PROFORMA: fechaProforma,
  }

  const cuotas = cuotasPago.map((c, i) => {
    const montoBruto =
      c.tipoValor === 'PORCENTAJE'
        ? (Number(c.porcentaje ?? 0) / 100) * montoTotal
        : Number(c.montoCalculado ?? 0)
    const fechaBase = fechasPorReferencia[c.fechaReferencia]
    const fechaVencimiento = fechaBase ? new Date(fechaBase.getTime() + c.plazoDias * 86_400_000) : null
    return {
      numeroCuota: i + 1,
      fechaReferencia: c.fechaReferencia,
      plazoDias: c.plazoDias,
      montoCuota: Math.round(montoBruto * 100) / 100,
      fechaVencimiento,
    }
  })

  // Ajuste de redondeo en la última cuota para que Σ montoCuota == montoTotal (CB5).
  const sumaCuotas = sumarMontos(cuotas.map((c) => c.montoCuota))
  const diff = Math.round((montoTotal - sumaCuotas) * 100) / 100
  if (diff !== 0 && cuotas.length > 0) {
    const ultima = cuotas[cuotas.length - 1]
    ultima.montoCuota = Math.round((ultima.montoCuota + diff) * 100) / 100
  }
  return cuotas
}

// Arma el payload del DTE 110 desde la Factura + Embarque + emisor, siempre en
// español (IDIOMA_DTE; detalle a valor FOB).
// Valida que cada mantenedor que alimenta el bloque Aduana del DTE 110 esté
// presente en la Nota de Venta/Embarque y tenga su código de Aduana del SII
// (codigoAduana) cargado. Junta todos los faltantes en un solo error accionable
// en vez de fallar de a uno. (Decisión 2026-10-01: normalizar a códigos SII.)
type EmbarqueFacturaDte = NonNullable<Awaited<ReturnType<typeof repo.getEmbarqueParaFacturaDte>>>

// Lista de registros del bloque Aduana que el DTE 110 exige con Código de Aduana
// (SII). Fuente ÚNICA, compartida por el gate (`validarCodigosAduana`) y el panel
// de prevalidación (`construirValidacionFactura`) para que nunca difieran.
// `donde` indica dónde completar cada dato cuando FALTA el registro en sí.
function requeridosAduana(embarque: EmbarqueFacturaDte): Array<{
  etiqueta: string
  registro: { descripcion: string; codigoAduana: string | null } | null
  donde: string
}> {
  const nv = embarque.notaVenta
  return [
    { etiqueta: 'Cláusula de Venta (Incoterm)', registro: embarque.clausulaVenta, donde: 'el Embarque, "Partes y condiciones comerciales"' },
    { etiqueta: 'Modalidad de Venta', registro: embarque.modalidadVenta, donde: 'el Embarque, "Partes y condiciones comerciales"' },
    { etiqueta: 'Vía de transporte (Tipo de Embarque)', registro: nv.tipoEmbarque, donde: 'el Cierre Comercial / Nota de Venta' },
    { etiqueta: 'Puerto de Embarque (zarpe)', registro: embarque.puertoZarpe, donde: 'el Embarque, pestaña "Solicitud de Reserva" → "Puerto Embarque"' },
    { etiqueta: 'Puerto de Desembarque (destino)', registro: embarque.puertoDestino, donde: 'el Embarque, pestaña "Solicitud de Reserva" → "Puerto de Destino"' },
    { etiqueta: 'País de destino', registro: embarque.paisDestino, donde: 'el Embarque, pestaña "Solicitud de Reserva" → "País de Destino"' },
  ]
}

// Mensajes de faltantes (registro ausente o sin Código de Aduana) — reusados por
// el gate y por el panel.
function faltantesAduana(embarque: EmbarqueFacturaDte): string[] {
  return requeridosAduana(embarque)
    .filter((r) => !r.registro || !r.registro.codigoAduana?.trim())
    .map((r) =>
      r.registro
        ? `${r.etiqueta} ("${r.registro.descripcion}") no tiene Código de Aduana (SII) — cárgalo en Configuración`
        : `Falta seleccionar ${r.etiqueta} en ${r.donde}`,
    )
}

// Receptor del DTE 110 (2026-11-07): datos del cliente extranjero que van en el
// documento, con los faltantes marcados — mismo criterio que la Guía de despacho
// y la Factura Nacional. Fuente ÚNICA para el panel (`construirValidacionFactura`)
// y el gate de envío (`validarReceptorFactura`). Razón social, TAXID (NumId: el
// primer código, máx. 20) y dirección por defecto son obligatorios; el país
// (Nacionalidad = país de destino del Cierre) ya se valida en el bloque Aduana
// ("País de destino").
function receptorFactura(embarque: EmbarqueFacturaDte) {
  const c = embarque.notaVenta.cliente
  const razonSocial = c.razonSocial?.trim() || null
  const numId = numIdCliente(c)
  const direccion = c.direcciones[0]?.direccion?.trim() || null
  const numIdLargo = numId != null && numId.length > MAX_NUMID_RECEPTOR
  const campos = [
    { campo: 'razonSocial', etiqueta: 'Razón social', valor: razonSocial, falta: razonSocial == null },
    { campo: 'taxId', etiqueta: 'TAXID (NumId)', valor: numId, falta: numId == null || numIdLargo },
    { campo: 'direccion', etiqueta: 'Dirección', valor: direccion, falta: direccion == null },
  ]
  const nombre = razonSocial ?? `#${c.id}`
  const faltantes: string[] = []
  if (razonSocial == null) faltantes.push(`El cliente "${nombre}" no tiene razón social — complétala en Entidades`)
  if (numId == null) faltantes.push(`El cliente "${nombre}" no tiene TAXID — complétalo en Entidades`)
  else if (numIdLargo) faltantes.push(`El TAXID del cliente "${nombre}" supera ${MAX_NUMID_RECEPTOR} caracteres — deja un solo identificador en Entidades`)
  if (direccion == null) faltantes.push(`El cliente "${nombre}" no tiene dirección por defecto — complétala en Entidades`)
  return { campos, faltantes }
}

function validarReceptorFactura(embarque: EmbarqueFacturaDte) {
  const { faltantes } = receptorFactura(embarque)
  if (faltantes.length > 0) {
    throw new ValidationError(`No se puede enviar al SII hasta completar: ${faltantes.join('; ')}.`)
  }
}

function validarCodigosAduana(embarque: EmbarqueFacturaDte) {
  const faltantes = faltantesAduana(embarque)
  if (faltantes.length > 0) {
    throw new ValidationError(
      `No se puede enviar al SII hasta completar: ${faltantes.join('; ')}.`,
    )
  }
}

type EmisorDte = Awaited<ReturnType<typeof dteRepo.getEmpresaParaDte>>

// Contenedor / sello / DUS del Embarque — misma derivación que el payload del DTE.
function transporteEmbarque(embarque: EmbarqueFacturaDte) {
  return {
    contenedor: (embarque.reservaManual ? embarque.numeroContenedorManual : (embarque.solicitudReserva?.numeroContenedor ?? null))?.trim() || null,
    sello: (embarque.numeroSelloManual ?? embarque.solicitudReserva?.numeroSello ?? null)?.trim() || null,
    naviera: embarque.naviera?.razonSocial?.trim() || null,
    dus: embarque.numeroDus?.trim() || null,
  }
}

// Requisitos adicionales para ENVIAR la Factura de Exportación (DTE 110) al SII
// (2026-11-13, validación contra la lista de campos exigidos en el PDF): datos
// del emisor, Forma de Pago + Fecha de Vencimiento, contenedor completo y DUS.
// Fuente ÚNICA para el panel pre-vuelo (`construirValidacionFactura`) y el gate
// de `enviarBorradorSii`. No aplica a las Notas de Crédito (112).
async function faltantesEnvio110(
  factura: FacturaGlosaDte & FacturaTotalDocumento & {
    condicionPago: { cuotas: { plazoDias: number }[] } | null
    fechaDocumento: Date | null
    proformaId: number
  },
  embarque: EmbarqueFacturaDte,
  emisor: EmisorDte,
): Promise<string[]> {
  const faltantes: string[] = []

  // Emisor: giro, dirección del establecimiento y comuna (impresos en el PDF).
  if (emisor) {
    const donde = 'complétalo en Configuración → Empresas'
    if (!emisor.giro?.trim()) faltantes.push(`La Empresa emisora no tiene giro — ${donde}`)
    if (!emisor.direccion?.trim()) faltantes.push(`La Empresa emisora no tiene dirección por defecto — ${donde}`)
    if (!emisor.comuna?.trim()) faltantes.push(`La dirección por defecto de la Empresa emisora no tiene comuna — ${donde}`)
  }

  // Forma de Pago (FmaPago, derivada de la Condición de Pago de la Factura) y
  // Fecha de Vencimiento (FchVenc, vencimiento de la última cuota con fecha).
  if (derivarFmaPago(factura.condicionPago) == null) {
    faltantes.push('La Factura no tiene Condición de Pago con cuotas — selecciónala para informar la Forma de Pago')
  }
  const cuotas = await construirCuotas(
    embarque.notaVentaId,
    totalDocumento110(factura),
    factura.fechaDocumento ?? new Date(),
    embarque,
    factura.proformaId,
  )
  if (cuotas.length === 0) {
    faltantes.push('El Cierre Comercial no tiene cuotas de pago — no se puede informar la Fecha de Vencimiento')
  } else if (!cuotas.some((c) => c.fechaVencimiento)) {
    faltantes.push(
      'Ninguna cuota de pago tiene fecha de vencimiento calculable (revisa en el Embarque la fecha de zarpe, arribo o envío de documentos, según la Condición de Pago) — el SII exige la Fecha de Vencimiento',
    )
  }

  // Contenedor: el SII exige IdContainer junto con Sello y EmisorSello (naviera);
  // si falta alguno el contenedor no se puede informar → se bloquea en vez de
  // timbrar la factura sin contenedor.
  const t = transporteEmbarque(embarque)
  if (t.contenedor && (!t.sello || !t.naviera)) {
    const falta = [!t.sello ? 'el sello' : null, !t.naviera ? 'la naviera' : null].filter(Boolean).join(' y ')
    faltantes.push(
      `El Embarque tiene el contenedor ${t.contenedor} pero falta ${falta} — el SII los exige juntos para informar el contenedor`,
    )
  }

  // DUS obligatorio (decisión 2026-11-13).
  if (!t.dus) faltantes.push('Falta el N° de DUS en el Embarque (datos de la reserva)')

  // Glosa del PDF (forma de pago + tipo de cambio + observaciones) ≤ 100 (SII).
  const glosa = glosaDte(factura, 110)
  if (glosa.length > MAX_GLOSA_DTE) {
    const disponible = Math.max(0, MAX_GLOSA_DTE - glosaDte({ ...factura, observaciones: null }, 110).length - SEPARADOR_GLOSA.length)
    faltantes.push(
      `Las observaciones son muy largas: junto con la forma de pago y el tipo de cambio superan ${MAX_GLOSA_DTE} caracteres — acórtalas a ${disponible} caracteres`,
    )
  }

  return faltantes
}

// Resumen pre-vuelo de TODO lo que irá en la Factura (bloque Aduana con su Código
// SII + transporte + pesos/bultos), con los faltantes marcados. El panel lo pinta
// en rojo y el envío al SII bloquea con la misma lista (`faltantes`).
async function construirValidacionFactura(
  factura: Parameters<typeof faltantesEnvio110>[0] & {
    lineas: Array<{ cantidadCajas: unknown }>
  },
  embarque: EmbarqueFacturaDte,
  emisor: EmisorDte,
) {
  const bloqueAduana = requeridosAduana(embarque).map((r) => ({
    etiqueta: r.etiqueta,
    valor: r.registro?.descripcion ?? null,
    codigoAduana: r.registro?.codigoAduana ?? null,
    requerido: true,
    falta: !r.registro || !r.registro.codigoAduana?.trim(),
  }))

  // Transporte/booking: manual (Embarque) o AGL360 (SolicitudReserva) — mismo
  // criterio que el payload del DTE.
  const transporte = {
    naviera: embarque.naviera?.razonSocial ?? null,
    nave: embarque.reservaManual ? embarque.naveManual : (embarque.solicitudReserva?.nave ?? null),
    booking: embarque.reservaManual ? embarque.numeroBookingManual : (embarque.solicitudReserva?.numeroBooking ?? null),
    contenedor: embarque.reservaManual ? embarque.numeroContenedorManual : (embarque.solicitudReserva?.numeroContenedor ?? null),
    sello: embarque.numeroSelloManual ?? embarque.solicitudReserva?.numeroSello ?? null,
    awbBl: embarque.awbBl ?? null,
    dus: embarque.numeroDus ?? null,
  }

  // Pesos desde los pallets físicos; bultos = cajas facturadas (líneas).
  const redondea = (n: number) => Math.round(n * 100) / 100
  const lineasPallet = await repo.getLineasPalletParaPeso(embarque.id)
  let pesoNetoAcum = 0
  let pesoBrutoAcum = 0
  for (const pl of lineasPallet) {
    if (pl.articulo?.kgNetoEnvase != null) pesoNetoAcum += pl.cajas * Number(pl.articulo.kgNetoEnvase)
    if (pl.articulo?.kgBrutoEnvase != null) pesoBrutoAcum += pl.cajas * Number(pl.articulo.kgBrutoEnvase)
  }
  const pesos = {
    pesoNeto: pesoNetoAcum > 0 ? redondea(pesoNetoAcum) : null,
    pesoBruto: pesoBrutoAcum > 0 ? redondea(pesoBrutoAcum) : null,
    totBultos: factura.lineas.reduce((s, l) => s + Number(l.cantidadCajas), 0),
  }

  const receptor = receptorFactura(embarque)
  return {
    bloqueAduana,
    receptor: receptor.campos,
    transporte,
    pesos,
    faltantes: [...faltantesAduana(embarque), ...receptor.faltantes, ...(await faltantesEnvio110(factura, embarque, emisor))],
  }
}

// Ejecuta el armado/envío del DTE 110 con manejo de errores: los de negocio
// (BusinessError) pasan tal cual (ya tienen mensaje claro); cualquier otro
// (campo mal armado, Prisma, etc.) se loguea con detalle y se devuelve un
// mensaje accionable en vez de un 500 opaco "Error interno del servidor".
async function conManejoPayloadDte<T>(facturaId: number, accion: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof BusinessError) throw e
    logger.error({ err: e, facturaId, accion }, 'Error inesperado al armar/enviar el DTE 110 de exportación')
    throw new ValidationError(
      'No se pudo armar el documento para el SII. Revisa los datos del Embarque y la Factura; ' +
        'el detalle del error quedó en los logs del servidor.',
    )
  }
}

// Código de Tipo de Bulto del SII. `CantBultos` del DTE es la suma de CAJAS, así
// que el bulto es la caja → siempre 22 (CAJA DE CARTON). NO se deriva de
// `tipoBultos` (texto libre): mapearlo a pallet/reefer/contenedor declararía esa
// cantidad de cajas como pallets/contenedores — dato aduanero incorrecto
// (FAS-EXP-ADU-QA-001). El contenedor va aparte en IdContainer.
const COD_TIPO_BULTO_CAJA = '22'

// FmaPago del SII (IdDoc): 1=contado, 2=crédito, 3=sin costo. No hay un flag
// explícito contado/crédito en el modelo; se deriva del plazo de las cuotas de
// la Condición de Pago (decisión 2026-10-13): todas a 0 días = contado; alguna
// a >0 = crédito. Sin condición/cuotas → null (no se emite FmaPago).
function derivarFmaPago(condicionPago: { cuotas: { plazoDias: number }[] } | null): number | null {
  if (!condicionPago || condicionPago.cuotas.length === 0) return null
  return condicionPago.cuotas.some((c) => c.plazoDias > 0) ? 2 : 1
}

// Glosa del DTE (IdDoc.TermPagoGlosa, la que LibreDTE imprime en el PDF):
// el PDF tributario no muestra FmaPago ni TpoCambio, así que se anteponen a las
// observaciones (2026-11-17). El Flete/Seguro va como ítem del detalle. Máx. 100.
const MAX_GLOSA_DTE = 100
const SEPARADOR_GLOSA = ' · '
const GLOSA_FMA_PAGO: Record<number, string> = { 1: 'Contado', 2: 'Crédito', 3: 'Sin costo' }
interface FacturaGlosaDte {
  condicionPago: { cuotas: { plazoDias: number }[] } | null
  tipoCambio: unknown
  observaciones: string | null
}
function fmtGlosa(n: number, decimales: { min: number; max: number }): string {
  return n.toLocaleString('es-CL', { minimumFractionDigits: decimales.min, maximumFractionDigits: decimales.max })
}
function glosaDte(factura: FacturaGlosaDte, tipoDte: number): string {
  const partes: string[] = []
  const es110 = tipoDte === 110
  const fma = es110 ? derivarFmaPago(factura.condicionPago) : null
  if (fma != null) partes.push(`Forma pago: ${GLOSA_FMA_PAGO[fma]}`)
  const tc = factura.tipoCambio == null ? null : Number(factura.tipoCambio)
  if (tc != null && tc > 0) partes.push(`T/C: $${fmtGlosa(tc, { min: 2, max: 4 })}`)
  const obs = factura.observaciones?.trim()
  if (obs) partes.push(obs)
  return partes.join(SEPARADOR_GLOSA)
}

// Nombre de la moneda según la tabla "Monedas" de Aduana del SII (valores de
// TipMonType, 2026-10-20). El DTE 110 exige el NOMBRE de la tabla (ej. "DOLAR
// USA"), no la descripción libre (el SII rechaza "DOLAR"). Keyed por código ISO
// 4217 de la Moneda (Moneda.codigo). Si falta, enviar-sii se bloquea con mensaje
// accionable en vez de mandar un valor inválido.
const MONEDA_ADUANA_SII: Record<string, string> = {
  USD: 'DOLAR USA',
  EUR: 'EURO',
  GBP: 'LIBRA EST',
  CNY: 'RENMINBI',
  JPY: 'YEN',
  CAD: 'DOLAR CAN',
  AUD: 'DOLAR AUST',
  HKD: 'DOLAR HK',
  NZD: 'DOLAR NZ',
  SGD: 'DOLAR SIN',
  TWD: 'DOLAR TAI',
  CLP: 'PESO CL',
}

// Opciones para reusar este builder en la Nota de Crédito de Exportación (112):
// cambia el tipo de DTE, agrega la referencia de anulación a la 110 y omite las
// cuotas (una NC no lleva programación de pagos).
export interface ConstruirPayloadDteOpts {
  tipoDte?: number // default 110
  incluirCuotas?: boolean // default true
  incluirReferenciasFactura?: boolean // default true (B/L, Instructivo)
  referenciasExtra?: ReferenciaFacturaExportacion[]
  // NC parcial por reclamo (crédito): el detalle es UNA línea por el monto del
  // crédito; sin flete/seguro, sin pesos/bultos; TotClauVenta = monto; factor 1.
  notaCreditoParcial?: { monto: number; glosa: string }
}

export async function construirPayloadDte(
  factura: NonNullable<Awaited<ReturnType<typeof repo.getFacturaActivaById>>>,
  embarque: NonNullable<Awaited<ReturnType<typeof repo.getEmbarqueParaFacturaDte>>>,
  emisor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null },
  opts?: ConstruirPayloadDteOpts,
) {
  const nv = embarque.notaVenta
  const monedaAduana = MONEDA_ADUANA_SII[nv.moneda.codigo.toUpperCase()]
  if (!monedaAduana) {
    throw new ValidationError(
      `La moneda "${nv.moneda.codigo}" no tiene equivalente en la tabla de Monedas de Aduana del SII. Completá el mapeo (código SII, ej. "DOLAR USA") antes de enviar el DTE 110.`,
    )
  }
  const parcial = opts?.notaCreditoParcial ?? null
  const montoTotalNum = Number(factura.montoTotal)
  const fleteSumado = factura.fleteSumaAlPrecio
  // Revalida Flete/Seguro (última barrera). TotClauVenta (CIF) = total cláusula:
  // en modo resta coincide con montoTotal; en modo suma es montoTotal + flete +
  // seguro. El detalle se timbra a valor FOB (factor 1 si el flete suma).
  // En una NC parcial por reclamo no hay flete/seguro y el total = monto del crédito.
  const { montoFlete, montoSeguro } = parcial
    ? { montoFlete: null, montoSeguro: null }
    : resolverFleteSeguro(embarque.clausulaVenta, montoTotalNum, {
        montoFlete: factura.montoFlete == null ? null : Number(factura.montoFlete),
        montoSeguro: factura.montoSeguro == null ? null : Number(factura.montoSeguro),
      }, fleteSumado)
  const totalCif = parcial ? Math.round(parcial.monto * 100) / 100 : totalClausula(montoTotalNum, montoFlete, montoSeguro, fleteSumado)
  // Resta: la fruta se timbra a valor FOB (precio de cierre − flete/seguro).
  // Suma: la fruta va al precio de cierre. En ambos el Flete/Seguro va como
  // ítem propio (ver itemsDte) y además en Aduana.
  const factor = parcial ? 1 : factorFob(montoTotalNum, montoFlete, montoSeguro, fleteSumado)
  const fechaDocumento = factura.fechaDocumento ?? new Date()
  const fechaRef = fechaDocumento.toISOString().slice(0, 10)

  // Cuotas del cliente (CB5/CB6) → IdDoc.MntPagos. Se CALCULAN aquí, no se leen
  // de `factura.cuotas`: al enviar el borrador al SII las cuotas todavía no están
  // persistidas (se guardan al confirmar el timbrado), así que leerlas daría un
  // DTE temporal sin MntPagos. Se usa el mismo construirCuotas que la persistencia
  // → el payload timbrado y el guardado coinciden. Tope SII: 30 repeticiones.
  // La NC de anulación (112) no lleva programación de pagos.
  const cuotasDte = (opts?.incluirCuotas ?? true)
    ? await construirCuotas(embarque.notaVentaId, parcial ? totalCif : totalDocumento110(factura), fechaDocumento, embarque, factura.proformaId)
    : []
  if (cuotasDte.length > 30) {
    throw new ValidationError(
      `La Condición de Pago genera ${cuotasDte.length} cuotas y el DTE 110 admite máximo 30 (MntPagos). ` +
        'Ajusta la Condición de Pago antes de enviar al SII.',
    )
  }

  // Transporte/booking: según reservaManual, de los campos manuales del Embarque
  // o de la SolicitudReserva (AGL360) — mismo criterio que el PDF del Instructivo.
  const nave = embarque.reservaManual ? embarque.naveManual : (embarque.solicitudReserva?.nave ?? null)
  const booking = embarque.reservaManual ? embarque.numeroBookingManual : (embarque.solicitudReserva?.numeroBooking ?? null)
  const contenedor = embarque.reservaManual ? embarque.numeroContenedorManual : (embarque.solicitudReserva?.numeroContenedor ?? null)
  // Sello/precinto del contenedor (SII: TipoBultos.Sello, obligatorio junto a
  // IdContainer). Es un dato operacional editable en ambos modos: gana el
  // cargado a mano (`numeroSelloManual`) y, si no hay, cae al de AGL360
  // (`solicitudReserva.numeroSello`). EmisorSello se deriva de la naviera.
  const sello = embarque.numeroSelloManual ?? embarque.solicitudReserva?.numeroSello ?? null
  const emisorSello = embarque.naviera?.razonSocial ?? null

  // TotBultos = total de cajas facturadas (líneas de la Factura).
  const totBultos = factura.lineas.reduce((s, l) => s + Number(l.cantidadCajas), 0)
  // Peso: desde los PALLETS físicos del embarque (cada PalletLinea tiene su
  // embalaje con kgNeto/Bruto), NO desde las líneas de la Factura — que agrupadas
  // sin la dimensión ARTICULO quedan con articuloId null y por ende sin peso.
  const redondea = (n: number) => Math.round(n * 100) / 100
  const lineasPallet = await repo.getLineasPalletParaPeso(embarque.id)
  let pesoNetoAcum = 0
  let pesoBrutoAcum = 0
  for (const pl of lineasPallet) {
    if (pl.articulo?.kgNetoEnvase != null) pesoNetoAcum += pl.cajas * Number(pl.articulo.kgNetoEnvase)
    if (pl.articulo?.kgBrutoEnvase != null) pesoBrutoAcum += pl.cajas * Number(pl.articulo.kgBrutoEnvase)
  }
  const pesoNeto = pesoNetoAcum > 0 ? redondea(pesoNetoAcum) : null
  const pesoBruto = pesoBrutoAcum > 0 ? redondea(pesoBrutoAcum) : null

  // Referencias: B/L (código SII 808) + Instructivo. La NC de anulación las
  // omite (incluirReferenciasFactura=false) y usa solo su referencia de anulación
  // a la 110 (referenciasExtra, CodRef=1).
  const referencias: ReferenciaFacturaExportacion[] = []
  if (opts?.incluirReferenciasFactura ?? true) {
    if (embarque.awbBl?.trim()) {
      referencias.push({ tpoDocRef: '808', folioRef: embarque.awbBl.trim(), fecha: fechaRef, razonRef: 'B/L' })
    }
    // Instructivo de Embarque (2026-10-13): identificación operativa del documento.
    // El Instructivo no es un documento tributario y no tiene código SII propio;
    // se envía como referencia con código libre (TPO_DOC_REF_INSTRUCTIVO) y el
    // significado en RazonRef. LibreDTE lo pasa tal cual (no valida TpoDocRef).
    if (embarque.numeroInstructivo?.trim()) {
      referencias.push({
        tpoDocRef: TPO_DOC_REF_INSTRUCTIVO,
        folioRef: embarque.numeroInstructivo.trim(),
        fecha: fechaRef,
        razonRef: 'Instructivo de Embarque',
      })
    }
    // DUS (2026-11-13): código SII 807. Obligatorio para enviar la 110 (gate en
    // faltantesEnvio110); no se registra su fecha propia → FchRef = fecha del
    // documento, mismo criterio que el B/L.
    if (embarque.numeroDus?.trim()) {
      referencias.push({ tpoDocRef: TPO_DOC_REF_DUS, folioRef: embarque.numeroDus.trim(), fecha: fechaRef, razonRef: 'DUS' })
    }
  }
  if (opts?.referenciasExtra?.length) referencias.push(...opts.referenciasExtra)

  // Ítems del DTE: una línea por fruta con su precio completo por caja a FOB. La
  // separación de cantidades es solo de la Proforma (2026-12-14): si un borrador
  // antiguo la trae, se suma al precio de la fruta (un solo ítem).
  const itemsDte: LineaFacturaExportacion[] = parcial
    ? [{ descripcion: parcial.glosa, cantidadCajas: 1, precioUnitario: Math.round(parcial.monto * 100) / 100 }]
    : factura.lineas.map((l) => ({
        // Nombre de venta (dimensiones de agrupación de la Factura + descripción
        // comercial), siempre en español en el DTE.
        descripcion: descripcionLinea(l, IDIOMA_DTE),
        cantidadCajas: l.cantidadCajas,
        precioUnitario: unitarioFob(precioUnido(l), factor, DECIMALES_PRECIO_DTE),
        unidad: UNIDAD_ITEM_DTE,
      }))
  // Flete y Seguro SIEMPRE como ítems exentos propios (2026-11-17), sin recargo
  // global: suma → cierre + flete = total; resta → FOB + flete = cierre.
  if (!parcial) {
    if (montoFlete != null && montoFlete > 0) itemsDte.push({ descripcion: 'FLETE', cantidadCajas: 1, precioUnitario: montoFlete })
    if (montoSeguro != null && montoSeguro > 0) itemsDte.push({ descripcion: 'SEGURO', cantidadCajas: 1, precioUnitario: montoSeguro })
  }
  return mapFacturaExportacionA110({
    tipoDte: opts?.tipoDte ?? 110,
    fechaEmision: fechaDocumento,
    monedaAduana,
    tipoCambio: factura.tipoCambio == null ? null : Number(factura.tipoCambio),
    fmaPago: derivarFmaPago(factura.condicionPago),
    emisor,
    receptor: {
      razonSocial: nv.cliente.razonSocial,
      // NumId del receptor extranjero = TAXID de la Entidad. Fallback a
      // `identificador` para clientes creados antes del campo TAXID (2026-10-09).
      // Se envía SOLO el primer código (el TAXID puede traer varios IDs); el
      // largo ≤20 lo exige el guard de enviarBorradorSii antes de ir al SII.
      taxId: numIdCliente(nv.cliente),
      giro: nv.cliente.giro,
      // DirRecep del DTE 110 (2026-10-13): dirección por defecto del cliente.
      direccion: nv.cliente.direcciones[0]?.direccion ?? null,
      // SII espera el código de país de SU tabla de Aduana (no "COL"). Es el
      // país de DESTINO del Cierre (Nacionalidad = CodPaisRecep = CodPaisDestin,
      // decisión de negocio reconfirmada 2026-11-13).
      nacionalidadCodigo: embarque.paisDestino?.codigoAduana ?? null,
    },
    lineas: itemsDte,
    // Se mandan los códigos de la tabla de Aduana del SII (codigoAduana), no el
    // `codigo` de negocio — LibreDTE descarta los que no son de su tabla. El
    // service valida que estén presentes antes de enviar (validarCodigosAduana).
    aduana: {
      codModVenta: embarque.modalidadVenta?.codigoAduana ?? null,
      codClauVenta: embarque.clausulaVenta?.codigoAduana ?? null,
      totalClausulaVenta: totalCif,
      montoFlete,
      montoSeguro,
      codViaTransp: nv.tipoEmbarque?.codigoAduana ?? null,
      codPtoEmbarque: embarque.puertoZarpe?.codigoAduana ?? null,
      codPtoDesembarque: embarque.puertoDestino?.codigoAduana ?? null,
      paisDestinoCodigo: embarque.paisDestino?.codigoAduana ?? null,
      // Transporte. RUTCiaTransp se omite: la naviera suele ser extranjera (sin
      // RUT chileno) y un RUT inválido haría rechazar el DTE.
      nombreCiaTransp: embarque.naviera?.razonSocial ?? null,
      rutCiaTransp: null,
      nombreTransp: nave,
      booking,
      pesoNeto: parcial ? null : pesoNeto,
      pesoBruto: parcial ? null : pesoBruto,
      totItems: itemsDte.length,
      totBultos: parcial ? null : (totBultos > 0 ? totBultos : null),
      // El bulto es la caja (CantBultos = total de cajas → CodTpoBultos=22
      // siempre); el contenedor va aparte en IdContainer con su Sello/EmisorSello
      // (el mapper solo lo emite si hay sello — ver nota en el mapper).
      tipoBulto: !parcial && totBultos > 0
        ? { codTpoBultos: COD_TIPO_BULTO_CAJA, cantBultos: totBultos, idContainer: contenedor, sello, emisorSello }
        : null,
    },
    // Programación de pagos del cliente → IdDoc.MntPagos (cuotasDte calculadas
    // arriba). Vencimiento = fecha de referencia + plazoDias; solo las que tienen
    // vencimiento se emiten (FchPago es obligatorio dentro del bloque).
    // Cuotas sin fecha de referencia conocida (zarpe/arribo/envío docs) salen
    // con FchPago estimada y la regla real en la glosa (cuotaParaDte).
    cuotas: cuotasDte.map((c) => ({ ...cuotaParaDte(c, fechaDocumento), monto: c.montoCuota })),
    referencias,
    // Glosa del documento → IdDoc.TermPagoGlosa (forma de pago + tipo de
    // cambio + observaciones; el PDF del SII no imprime FmaPago ni TpoCambio).
    observaciones: glosaDte(factura, opts?.tipoDte ?? 110).slice(0, MAX_GLOSA_DTE) || null,
  })
}

// Diagnóstico: arma y devuelve EXACTAMENTE el payload que se manda a LibreDTE/
// simpleDTE (mismo construirPayloadDte), SIN enviarlo ni validar. Sirve para ver
// si el bloque Aduana sale completo cuando el PDF del borrador se ve reducido.
export async function obtenerPayloadDtePreview(id: number) {
  return conManejoPayloadDte(id, 'preview', () => armarPreviewPayloadDte(id))
}

async function armarPreviewPayloadDte(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  const embarque = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(factura.embarqueId))
  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) throw new ValidationError('La Empresa no tiene RUT configurado')

  const payload = await construirPayloadDte(
    factura,
    embarque,
    { rut: emisor.rut, razonSocial: emisor.razonSocial, giro: emisor.giro, direccion: emisor.direccion, comuna: emisor.comuna },
  )
  const nv = embarque.notaVenta
  // Resumen rápido: qué dato va con qué código de Aduana (null = falta).
  const aduanaResumen = {
    clausulaVenta: { descripcion: embarque.clausulaVenta?.descripcion ?? null, codigoAduana: embarque.clausulaVenta?.codigoAduana ?? null },
    modalidadVenta: { descripcion: embarque.modalidadVenta?.descripcion ?? null, codigoAduana: embarque.modalidadVenta?.codigoAduana ?? null },
    viaTransporte: { descripcion: nv.tipoEmbarque?.descripcion ?? null, codigoAduana: nv.tipoEmbarque?.codigoAduana ?? null },
    puertoEmbarque: { descripcion: embarque.puertoZarpe?.descripcion ?? null, codigoAduana: embarque.puertoZarpe?.codigoAduana ?? null },
    puertoDesembarque: { descripcion: embarque.puertoDestino?.descripcion ?? null, codigoAduana: embarque.puertoDestino?.codigoAduana ?? null },
    paisDestino: { descripcion: embarque.paisDestino?.descripcion ?? null, codigoAduana: embarque.paisDestino?.codigoAduana ?? null },
    moneda: nv.moneda?.descripcionExtranjera || nv.moneda?.descripcion || nv.moneda?.codigo || null,
    tipoCambio: factura.tipoCambio == null ? null : Number(factura.tipoCambio),
  }
  return {
    endpoint: 'POST /api/dte/documentos/emitir?normalizar=1 (simpleDTE/LibreDTE)',
    aduanaResumen,
    payload,
  }
}

// ─── Paso 1: Enviar borrador al SII (crea el DTE temporal en LibreDTE) ────────
export async function enviarBorradorSii(id: number, userId: string) {
  return conManejoPayloadDte(id, 'enviar-sii', () => enviarBorradorSiiInterno(id, userId))
}

async function enviarBorradorSiiInterno(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  if (factura.estado !== 'BORRADOR') {
    throw new ValidationError('Solo se puede enviar al SII una Factura en estado Borrador')
  }
  if (factura.lineas.length === 0) throw new ValidationError('La Factura no tiene líneas para enviar')
  if (!factura.fechaDocumento) throw new ValidationError('Indica la fecha del documento antes de enviar al SII')

  const embarque = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(factura.embarqueId))
  requireEmbarqueDespachado(embarque)

  // El SII exige el tipo de cambio para emitir en moneda extranjera (DTE 110).
  // Solo se omite si la moneda es la base (CLP).
  if (!embarque.notaVenta.moneda.esMonedaBase && (factura.tipoCambio == null || Number(factura.tipoCambio) <= 0)) {
    throw new ValidationError('Indica el tipo de cambio antes de enviar al SII (el SII lo exige para facturar en moneda extranjera)')
  }

  // El bloque Aduana del DTE 110 exige los códigos de las tablas del SII; se
  // validan ANTES de mandar a simpleDTE (si no, LibreDTE los descarta en
  // silencio y el documento sale sin la info de exportación).
  validarCodigosAduana(embarque)

  // <NumId> del receptor extranjero: el SII admite máximo 20 caracteres (Formato
  // DTE v2.5, campo 53). Se valida el PRIMER código extraído del TAXID ANTES de
  // enviar — si aun así supera 20, se bloquea con mensaje accionable en vez de
  // dejar que el SII rechace el documento y queme el folio del CAF.
  const numIdReceptor = numIdCliente(embarque.notaVenta.cliente)
  if (numIdReceptor && numIdReceptor.length > MAX_NUMID_RECEPTOR) {
    throw new ValidationError(
      `El identificador tributario (TAXID) del cliente "${embarque.notaVenta.cliente.razonSocial}" tiene ` +
        `${numIdReceptor.length} caracteres ("${numIdReceptor}"); el SII admite un máximo de ${MAX_NUMID_RECEPTOR} ` +
        'en el campo NumId. Corrígelo en Entidades → TAXID dejando un solo identificador válido (máx. 20 caracteres).',
    )
  }
  // Datos del receptor (razón social, TAXID, dirección) — misma lista que el panel.
  validarReceptorFactura(embarque)

  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas antes de facturar')
  }

  // Requisitos del PDF/DTE 110 (emisor, Forma de Pago/Vencimiento, contenedor,
  // DUS) — misma lista que el panel pre-vuelo.
  const faltantes110 = await faltantesEnvio110(factura, embarque, emisor)
  if (faltantes110.length > 0) {
    throw new ValidationError(`No se puede enviar al SII hasta completar: ${faltantes110.join('; ')}.`)
  }

  // Versión de la factura con la que se arma el payload — se re-verifica bajo el
  // advisory lock antes de crear el temporal (FAS-COB-F1-001).
  const versionAlLeer = factura.actualizadoEn?.getTime() ?? null

  const payload = await construirPayloadDte(
    factura,
    embarque,
    { rut: emisor.rut, razonSocial: emisor.razonSocial, giro: emisor.giro, direccion: emisor.direccion, comuna: emisor.comuna },
  )

  const temporal = await dteService.emitirDteTemporal({
    origenTipo: ORIGEN_TIPO,
    origenId: factura.id,
    tipoDte: TIPO_DTE_FACTURA_EXPORTACION,
    payload,
    rutEmisor: emisor.rut,
    rutReceptor: RUT_RECEPTOR_EXTRANJERO,
    creadoPor: userId,
    // Bajo el lock: aborta si la factura cambió (otra edición guardó una versión
    // nueva) o dejó de estar en BORRADOR entre la lectura inicial y este punto,
    // para no persistir un temporal con un payload viejo.
    verificarVigencia: async (tx) => {
      const actual = await tx.facturaExportacion.findFirst({
        where: { id: factura.id },
        select: { estado: true, actualizadoEn: true, eliminadoEn: true },
      })
      if (!actual || actual.eliminadoEn || actual.estado !== 'BORRADOR') {
        throw new ValidationError('La Factura ya no está en Borrador. Recarga la página.')
      }
      if ((actual.actualizadoEn?.getTime() ?? null) !== versionAlLeer) {
        throw new ValidationError('La Factura fue modificada mientras se enviaba al SII. Recarga e inténtalo de nuevo.')
      }
    },
  })
  if (temporal.estado !== 'TEMPORAL_CREADO') {
    throw new ValidationError(temporal.errorMensaje ?? 'No se pudo crear el DTE temporal en LibreDTE')
  }
  // La Factura sigue en BORRADOR; el "borrador enviado" se refleja por el estado
  // del DocumentoDte (TEMPORAL_CREADO), que habilita "Firmar".
  return repo.getFacturaActivaById(id)
}

// ─── Paso 2: Firmar (timbrado real: folio + envío SII, genera cuotas) ─────────
export async function firmar(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  if (factura.estado !== 'BORRADOR' && factura.estado !== 'RECHAZADA') {
    throw new ValidationError('Esta Factura no está en estado para firmar')
  }

  const dte = await dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id)
  if (!dte || (dte.estado !== 'TEMPORAL_CREADO' && dte.estado !== 'GENERADO')) {
    throw new ValidationError('Primero envía el borrador al SII antes de firmar')
  }

  const embarque = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(factura.embarqueId))
  requireEmbarqueDespachado(embarque)

  // Reconciliación idempotente (FAS-COB-F1-005): si el DTE YA está GENERADO
  // (timbrado en un intento previo que no alcanzó a aprobar la factura), NO se
  // vuelve a timbrar — solo se reconcilia la factura con el folio existente.
  let folio: number
  let trackIdSii: string | null
  if (dte.estado === 'GENERADO') {
    // Invariante: un DocumentoDte GENERADO siempre debe tener folio (el motor DTE
    // ya no persiste GENERADO sin folio — FAS-EXP-IE-QA-003). Si igual apareciera
    // uno sin folio, no se aprueba la factura: es un error de datos a corregir.
    if (dte.folio == null) {
      throw new ValidationError('El DTE quedó timbrado sin folio (dato inconsistente) — contacta a soporte antes de continuar')
    }
    folio = dte.folio
    trackIdSii = dte.libredteCodigoTemporal
  } else {
    const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
    if (!emisor?.rut) {
      throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas antes de facturar')
    }
    const generado = await dteService.generarDteReal({
      origenTipo: ORIGEN_TIPO,
      origenId: factura.id,
      tipoDte: TIPO_DTE_FACTURA_EXPORTACION,
      rutEmisor: emisor.rut,
      rutReceptor: RUT_RECEPTOR_EXTRANJERO,
      creadoPor: userId,
    })
    if (generado.estado === 'GENERANDO') {
      // Otra firma del mismo origen está timbrando (advisory lock liberado antes
      // de la llamada externa). NO es un rechazo: no se toca la factura — el
      // usuario reintenta/recarga cuando termine (FAS-COB-F1-006).
      throw new ValidationError('El timbrado de esta Factura ya está en curso — espera unos segundos y recarga')
    }
    if (generado.estado !== 'GENERADO') {
      // Rechazo real del SII/LibreDTE: se marca RECHAZADA con el motivo. El
      // DocumentoDte vuelve a TEMPORAL_CREADO, así que se puede reintentar
      // "Firmar" sobre el mismo temporal (política F1-A03: reusar temporal).
      await repo.marcarRechazada(factura.id, generado.errorMensaje ?? 'No se pudo timbrar el DTE en LibreDTE')
      throw new ValidationError(generado.errorMensaje ?? 'No se pudo timbrar el DTE en LibreDTE')
    }
    // Invariante reforzada en generarDteReal (FAS-EXP-IE-QA-003): un resultado
    // GENERADO siempre trae folio — si no, es un error de datos a corregir.
    if (generado.folio == null) {
      throw new ValidationError('El DTE se timbró sin folio (dato inconsistente) — contacta a soporte antes de continuar')
    }
    folio = generado.folio
    trackIdSii = generado.libredteCodigoTemporal ?? null
  }

  const fechaEmision = new Date()
  const fechaDocumento = factura.fechaDocumento ?? fechaEmision
  // Cuotas/cobranza SIEMPRE sobre el total del documento SII (2026-11-17):
  // suma → cierre + flete + seguro; resta → cierre − flete − seguro.
  // La referencia FACTURA de las cuotas usa la fecha del documento.
  const cuotas = await construirCuotas(embarque.notaVentaId, totalDocumento110(factura), fechaDocumento, embarque, factura.proformaId)
  // Estado de cartera inicial (Ciclo 2): nada pagado aún → PENDIENTE (o VENCIDA si
  // alguna cuota ya nace vencida; SIN_CUOTAS si la condición no genera cuotas).
  const estadoCobranza = derivarEstadoCobranza(
    cuotas.map((c) => ({ montoCuota: c.montoCuota, saldoPendiente: c.montoCuota, fechaVencimiento: c.fechaVencimiento })),
    inicioDeHoy(),
  )

  const firmada = await repo.marcarFirmada(factura.id, { folio, trackIdSii, fechaEmision, fechaDocumento, cuotas, estadoCobranza }, userId)
  // Seguimiento automático del veredicto SII (queda ENVIADA_SII). No crítico: si
  // Redis/cola fallan, la firma ya está hecha y queda el botón manual + el resync.
  try {
    await encolarSeguimientoSii({ tipo: 'factura-exportacion', facturaId: factura.id, empresaId: factura.empresaId })
  } catch (err) {
    logger.warn({ facturaId: factura.id, err: err instanceof Error ? err.message : String(err) }, 'No se pudo encolar el seguimiento SII (se usará el botón manual / resync)')
  }
  return firmada
}

// ─── Reconciliación on-demand del veredicto real del SII (FAS-COB-SII) ────────
// El timbrado deja la Factura en ENVIADA_SII; el SII emite su veredicto después,
// de forma asíncrona. Esta consulta pregunta el estado real al SII y mueve la
// Factura a APROBADA (aceptada) o RECHAZADA (rechazada, guardando la glosa). Si
// el SII aún no se pronuncia, la deja en ENVIADA_SII. Reemplaza el supuesto
// previo de "timbrada = aprobada", que dejaba facturas rechazadas por el SII
// marcadas como aprobadas en el listado.
export async function consultarEstadoSii(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  // RECHAZADA con folio también se puede re-consultar (2026-11-18): corrige una
  // Factura marcada RECHAZADA por un veredicto mal interpretado (RLV).
  if (factura.folio == null || !esFacturaConsultableSii(factura.estado, factura.folio)) {
    throw new ValidationError('Solo se puede consultar el estado SII de una Factura ya timbrada (con folio)')
  }
  if (env.DTE_PROVIDER !== 'libredte') {
    throw new ValidationError('La consulta de estado SII requiere el proveedor LibreDTE configurado')
  }
  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) throw new ValidationError('La Empresa no tiene RUT configurado')

  // actualizar_estado (no `estado`): además de traer el veredicto, PERSISTE el
  // estado en LibreDTE, requisito para poder referenciar el DTE desde una NC.
  const r = await libredte.actualizarEstadoEmitido(TIPO_DTE_FACTURA_EXPORTACION, factura.folio, dteService.rutSinDv(emisor.rut))
  if (!r.ok || r.data == null) {
    throw new ValidationError(`No se pudo consultar el estado en el SII: ${r.error ?? 'respuesta vacía de LibreDTE'}`)
  }
  const { veredicto, glosa } = interpretarEstadoSii(r.data)
  logger.info({ facturaId: id, folio: factura.folio, veredicto }, 'Factura exportación: estado SII consultado')
  // Monitor DTE (2026-11-07): el veredicto también queda en el DocumentoDte.
  await dteService.registrarEstadoSii(ORIGEN_TIPO, factura.id, veredicto, glosa)
  if (veredicto === 'RECHAZADO') {
    const actualizada = await repo.marcarRechazada(factura.id, glosa)
    return { factura: actualizada, sii: { veredicto, glosa } }
  }
  if (veredicto === 'ACEPTADO') {
    const actualizada = await repo.marcarAprobada(factura.id)
    return { factura: actualizada, sii: { veredicto, glosa } }
  }
  return { factura, sii: { veredicto, glosa } }
}

// ─── Lecturas / anulación ────────────────────────────────────────────────────
export async function obtenerPorEmbarque(embarqueId: number) {
  return repo.getFacturaActivaPorEmbarque(embarqueId)
}

export async function obtenerFactura(id: number) {
  const factura = await repo.getFacturaByIdConHistorial(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  // Adjunta el estado del DocumentoDte (para habilitar Enviar/Firmar/Descargar
  // XML en el frontend sin exponer el XML completo).
  const dte = await dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id)
  // Resumen pre-vuelo del bloque Aduana + transporte + pesos, con los faltantes
  // marcados (el editor lo muestra en rojo antes de enviar al SII). Reusa el mismo
  // gate `requeridosAduana` que bloquea el envío.
  const embarqueDte = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  const emisorDte = embarqueDte ? await dteRepo.getEmpresaParaDte(factura.empresaId) : null
  const validacion = embarqueDte ? await construirValidacionFactura(factura, embarqueDte, emisorDte) : null
  // Reclamos aprobados del embarque + estado de su NC: alimenta el indicador
  // "reclamo aprobado — NC pendiente" / "NC de reclamo emitida".
  const reclamosRaw = await repo.getReclamosAprobadosEmbarque(factura.embarqueId)
  const reclamos = reclamosRaw.map((r) => {
    const ncAprobada = r.notasCredito.find((n) => n.estado === 'APROBADA') ?? null
    return {
      id: r.id,
      codigo: r.codigo,
      procedencia: r.procedencia,
      valorConfirmado: (r.valorConfirmado ?? 0).toString(),
      moneda: r.moneda.codigo,
      notaCredito: ncAprobada,
      // Pendiente de emitir NC si no hay una NC aprobada para el reclamo.
      ncPendiente: ncAprobada == null,
    }
  })
  return {
    ...factura,
    dte: dte ? { estado: dte.estado, folio: dte.folio, tieneXml: !!dte.xml } : null,
    reclamos,
    validacion,
  }
}

// XML timbrado del DTE (para descarga). Solo si ya fue generado.
export async function obtenerXmlFactura(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  const dte = await dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id)
  if (!dte?.xml) throw new ValidationError('Esta Factura aún no tiene XML timbrado disponible')
  return { xml: dte.xml, folio: dte.folio, codigo: factura.codigo }
}

// Rescata desde LibreDTE el PDF del DTE temporal (borrador) ya enviado al SII,
// usando el `codigo` guardado. Requiere haber enviado el borrador (enviar-sii).
export async function obtenerPdfBorrador(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  const dte = await dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id)
  if (!dte?.libredteCodigoTemporal) {
    throw new ValidationError('La Factura no tiene un borrador en el SII — envíala al SII primero (botón "Enviar borrador al SII")')
  }
  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) throw new ValidationError('La Empresa no tiene RUT configurado')
  const r = await dteService.obtenerPdfTemporal({
    tipoDte: TIPO_DTE_FACTURA_EXPORTACION,
    codigo: dte.libredteCodigoTemporal,
    rutEmisor: emisor.rut,
    rutReceptor: RUT_RECEPTOR_EXTRANJERO,
  })
  if (!r.ok) throw new ValidationError(r.error)
  return { pdf: r.pdf, codigo: factura.codigo }
}

// Rescata desde LibreDTE el PDF del DTE 110 REAL ya timbrado (timbre + folio del
// SII). Requiere la Factura APROBADA y con folio asignado (firmada).
export async function obtenerPdfTimbrado(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  // Timbrada o ANULADA (anulada con NC): el DTE original persiste en LibreDTE y su
  // PDF sigue siendo descargable. RECHAZADA queda fuera (no es válida).
  if (!esFacturaConDocumentoDescargable(factura.estado) || factura.folio == null) {
    throw new ValidationError('El PDF timbrado solo está disponible para una Factura ya timbrada (con folio del SII)')
  }
  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) throw new ValidationError('La Empresa no tiene RUT configurado')
  const r = await dteService.obtenerPdfEmitido({
    tipoDte: TIPO_DTE_FACTURA_EXPORTACION,
    folio: factura.folio,
    rutEmisor: emisor.rut,
  })
  if (!r.ok) throw new ValidationError(r.error)
  return { pdf: r.pdf, folio: factura.folio }
}

// Sugiere el tipo de cambio vigente (dólar/euro observado del Banco Central) para
// la moneda de la Factura — para el botón "Obtener" del editor. No persiste: el
// valor se guarda al editar la Factura (actualizarBorrador), que invalida el DTE
// temporal. Lanza error si la moneda es la base (no aplica) o la fuente falla.
export async function obtenerTipoCambioSugerido(id: number, fecha?: Date) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  const embarque = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(factura.embarqueId))
  if (embarque.notaVenta.moneda.esMonedaBase) {
    throw new ValidationError('La factura está en pesos (moneda base) — no requiere tipo de cambio')
  }
  // Tipo de cambio de la FECHA DEL DOCUMENTO (2026-10-06): el botón "Obtener"
  // corre antes de guardar, así que el frontend envía la fechaDocumento del
  // formulario. Si no viene, se usa la persistida; si tampoco, el valor de hoy.
  const fechaEfectiva = fecha ?? factura.fechaDocumento ?? undefined
  const tc = await obtenerTipoCambio(embarque.notaVenta.moneda.codigo, fechaEfectiva)
  if ('error' in tc) throw new ValidationError(tc.error)
  return { valor: tc.valor, fecha: tc.fecha, moneda: embarque.notaVenta.moneda.codigo, fuente: tc.fuente }
}

export async function listarFacturas(filters: FacturasExportacionListFilters) {
  const { page = 1, limit = 20 } = filters
  const { data, total } = await repo.listFacturas(filters)
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

// Listado embarque-céntrico: embarques despachados + estado Proforma/Factura.
export async function listarEmbarquesDespachados(filters: repo.EmbarquesExportacionFilters) {
  const { page = 1, limit = 20 } = filters
  const { data, total } = await repo.listEmbarquesDespachados(filters)
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

// Vuelve una Factura RECHAZADA a BORRADOR para poder editarla y reintentar.
export async function reabrirFactura(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  if (factura.estado !== 'RECHAZADA') {
    throw new ValidationError('Solo se puede reabrir una Factura rechazada')
  }
  return repo.reabrirBorrador(id)
}

export async function anularFactura(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  if (esFacturaTimbrada(factura.estado)) {
    throw new ValidationError(
      'No se puede anular directamente una Factura ya timbrada ante el SII — usa "Anular con Nota de Crédito"',
    )
  }
  return repo.anularFactura(id, userId)
}

// ─── Anular una Factura APROBADA con Nota de Crédito de Exportación (DTE 112) ──
const ORIGEN_TIPO_NC = 'nota-credito-exportacion'
const TIPO_DTE_NC_EXPORTACION = 112

export async function anularConNotaCredito(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(id))
  if (!esFacturaTimbrada(factura.estado) || factura.folio == null) {
    throw new ValidationError('Solo se puede anular con Nota de Crédito una Factura ya timbrada ante el SII')
  }

  const embarque = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(factura.embarqueId))
  // La NC 112 lleva el mismo bloque Aduana que la 110 → mismos guards.
  validarCodigosAduana(embarque)

  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas')
  }
  const codigo = await siguienteCodigo('notaCredito')
  if (!codigo) {
    throw new ValidationError('No hay un prefijo de código configurado para Notas de Crédito (Configuración › Prefijos de Código)')
  }

  const fechaFactura = factura.fechaEmision ?? factura.fechaDocumento ?? new Date()
  const payload = await construirPayloadDte(
    factura,
    embarque,
    { rut: emisor.rut, razonSocial: emisor.razonSocial, giro: emisor.giro, direccion: emisor.direccion, comuna: emisor.comuna },
    {
      tipoDte: TIPO_DTE_NC_EXPORTACION,
      incluirCuotas: false,
      incluirReferenciasFactura: false,
      referenciasExtra: [
        {
          tpoDocRef: String(TIPO_DTE_FACTURA_EXPORTACION),
          folioRef: String(factura.folio),
          fecha: fechaFactura.toISOString().slice(0, 10),
          codRef: 1, // anula documento de referencia
          razonRef: `Anula factura ${factura.codigo}`,
        },
      ],
    },
  )

  return ncService.emitirNcAnulacion({
    tipoFactura: 'EXPORTACION',
    facturaId: factura.id,
    tipoDteNc: TIPO_DTE_NC_EXPORTACION,
    facturaTipoDte: factura.tipoDte,
    facturaFolio: factura.folio,
    origenTipo: ORIGEN_TIPO_NC,
    clienteId: factura.clienteId,
    monedaId: factura.monedaId,
    montoTotal: factura.montoTotal,
    idioma: factura.idioma,
    codigo,
    payload,
    rutEmisor: emisor.rut,
    rutReceptor: RUT_RECEPTOR_EXTRANJERO,
    userId,
  })
}

// ─── NC parcial por RECLAMO aprobado (crédito al cliente, DTE 112) ─────────────
// Emite una NC por el valor confirmado de un reclamo CERRADO PROCEDENTE/PARCIAL
// del embarque de la factura, SIN anular la factura; reduce su cobranza.
export async function emitirNotaCreditoReclamo(facturaId: number, reclamoId: number, userId: string) {
  const factura = await repo.getFacturaActivaById(facturaId)
  if (!factura) throw new NotFoundError('Factura de Exportación', String(facturaId))
  if (!esFacturaTimbrada(factura.estado) || factura.folio == null) {
    throw new ValidationError('La Factura debe estar timbrada (con folio del SII) para emitir la Nota de Crédito del reclamo')
  }

  const reclamo = await repo.getReclamoParaNc(reclamoId)
  if (!reclamo) throw new NotFoundError('Reclamo', String(reclamoId))
  if (reclamo.embarqueId !== factura.embarqueId) {
    throw new ValidationError('El reclamo no corresponde al embarque de esta factura')
  }
  if (reclamo.estado !== 'CERRADO' || !(reclamo.procedencia === 'PROCEDENTE' || reclamo.procedencia === 'PARCIAL')) {
    throw new ValidationError('El reclamo debe estar cerrado como PROCEDENTE o PARCIAL para emitir su Nota de Crédito')
  }
  if (reclamo.monedaId !== factura.monedaId) {
    throw new ValidationError('La moneda del reclamo no coincide con la de la factura')
  }
  const credito = reclamo.valorConfirmado == null ? 0 : Number(reclamo.valorConfirmado)
  if (credito <= 0) throw new ValidationError('El reclamo no tiene un valor confirmado para acreditar')
  if (reclamo.notasCredito.some((n) => n.estado === 'APROBADA')) {
    throw new ValidationError('Este reclamo ya tiene una Nota de Crédito emitida')
  }

  const embarque = await repo.getEmbarqueParaFacturaDte(factura.embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(factura.embarqueId))
  // La NC 112 lleva el mismo bloque Aduana que la 110 → mismos guards.
  validarCodigosAduana(embarque)

  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas')
  }
  const codigo = await siguienteCodigo('notaCredito')
  if (!codigo) {
    throw new ValidationError('No hay un prefijo de código configurado para Notas de Crédito (Configuración › Prefijos de Código)')
  }

  const fechaFactura = factura.fechaEmision ?? factura.fechaDocumento ?? new Date()
  // El DTE va siempre en español (IDIOMA_DTE).
  const glosa = `Nota de crédito por reclamo ${reclamo.codigo}`
  const payload = await construirPayloadDte(
    factura,
    embarque,
    { rut: emisor.rut, razonSocial: emisor.razonSocial, giro: emisor.giro, direccion: emisor.direccion, comuna: emisor.comuna },
    {
      tipoDte: TIPO_DTE_NC_EXPORTACION,
      incluirCuotas: false,
      incluirReferenciasFactura: false,
      notaCreditoParcial: { monto: credito, glosa },
      referenciasExtra: [
        {
          tpoDocRef: String(TIPO_DTE_FACTURA_EXPORTACION),
          folioRef: String(factura.folio),
          fecha: fechaFactura.toISOString().slice(0, 10),
          codRef: 3, // corrige montos (crédito parcial, no anula)
          razonRef: `Reclamo ${reclamo.codigo}`,
        },
      ],
    },
  )

  return ncService.emitirNcReclamo({
    reclamoId: reclamo.id,
    facturaExportacionId: factura.id,
    tipoDteNc: TIPO_DTE_NC_EXPORTACION,
    facturaTipoDte: factura.tipoDte,
    facturaFolio: factura.folio,
    origenTipo: ORIGEN_TIPO_NC,
    clienteId: factura.clienteId,
    monedaId: factura.monedaId,
    creditoMonto: credito,
    idioma: factura.idioma,
    codigo,
    payload,
    rutEmisor: emisor.rut,
    rutReceptor: RUT_RECEPTOR_EXTRANJERO,
    userId,
  })
}

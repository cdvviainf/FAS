import { Prisma } from '@prisma/client'
import { env } from '../../../config/env.js'
import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import { logger } from '../../../lib/logger.js'
import { encolarSeguimientoSii } from './dte-seguimiento-sii.queue.js'
import { siguienteCodigo } from '../../config/prefijos-codigo/prefijos-codigo.service.js'
import { construirCuotasDesdeCondicion, cuotaParaDte, derivarEstadoCobranza, fechaEnvioDocumentosEfectiva, inicioDeHoy } from './cobranza-estado.js'
import * as ncService from './nota-credito.service.js'
import * as dteService from '../../finanzas/facturacion/dte-emitidos.service.js'
import * as dteRepo from '../../finanzas/facturacion/dte-emitidos.repository.js'
import * as libredte from '../../finanzas/facturacion/libredte.adapter.js'
import { esFacturaTimbrada, esFacturaConDocumentoDescargable, esFacturaConsultableSii, interpretarEstadoSii } from './sii-estado.js'
import { mapFacturaNacionalADte, MAX_OBSERVACIONES_SII } from '../../finanzas/facturacion/mappers/factura-nacional.mapper.js'
import { obtenerTipoCambio } from '../../finanzas/facturacion/tipo-cambio.adapter.js'
import * as proformaService from './proforma.service.js'
import { obtenerPdf } from '../../documentos/documentos.service.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import * as repo from './factura-nacional.repository.js'
import type { DimensionProforma } from './proforma.types.js'
import type { FacturaNacionalActualizarInput, FacturasNacionalListFilters } from './factura-nacional.types.js'
import { condicionPagoSii } from './condicion-pago-sii.js'
export { condicionPagoSii }

// Dimensiones por defecto para agrupar el despacho al crear la Factura Nacional
// de venta (editable luego línea a línea en el borrador).
const DIMENSIONES_VENTA = ['VARIEDAD', 'ARTICULO', 'CALIBRE', 'CATEGORIA'] as const

const ORIGEN_TIPO = 'factura-nacional'
const IVA_TASA = 0.19

const round2 = (n: number) => Math.round(n * 100) / 100
const round4 = (n: number) => Math.round(n * 10000) / 10000

// Observaciones iniciales de la Factura creada desde una Proforma (2026-11-09):
// las de la Proforma y, si la Proforma está en moneda extranjera, el NETO total
// en esa moneda (Σ líneas, sin IVA ni detalle por línea) y el tipo de cambio.
// Ej.: "USD 2.500 a 998,56". Máx. 100 caracteres (límite SII de TermPagoGlosa):
// si no cabe, se recorta el texto de la Proforma para conservar el del TC.
// Glosa del DTE 33/34 (2026-11-18, igual que la 110): el PDF de LibreDTE no
// imprime FmaPago, así que va antepuesto a las observaciones:
// "Forma pago: Crédito · {observaciones}". Tope SII 100 → las observaciones
// del usuario admiten 100 − 22 = 78 caracteres.
const SEPARADOR_GLOSA = ' · '
const glosaFormaPago = (etiqueta: string) => `Forma pago: ${etiqueta}`
export const MAX_OBSERVACIONES_NACIONAL =
  MAX_OBSERVACIONES_SII - glosaFormaPago('Contado').length - SEPARADOR_GLOSA.length
function glosaDteNacional(etiquetaFmaPago: string, observaciones: string | null): string {
  return [glosaFormaPago(etiquetaFmaPago), observaciones?.trim()].filter(Boolean).join(SEPARADOR_GLOSA)
}
function faltanteGlosaNacional(observaciones: string | null): string | null {
  const largo = observaciones?.trim().length ?? 0
  return largo > MAX_OBSERVACIONES_NACIONAL
    ? `Las observaciones son muy largas: junto con la forma de pago superan ${MAX_OBSERVACIONES_SII} caracteres — acórtalas a ${MAX_OBSERVACIONES_NACIONAL} caracteres`
    : null
}

const fmtMontoCl = new Intl.NumberFormat('es-CL', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const fmtTcCl = new Intl.NumberFormat('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
function observacionesDesdeProforma(
  observacionesProforma: string | null,
  monedaCodigo: string,
  esClp: boolean,
  tipoCambio: number,
  lineasOrigen: Array<{ cantidad: number; precioUnitario: number }>,
): string | null {
  const obs = observacionesProforma?.replace(/\s+/g, ' ').trim() ?? ''
  if (esClp) return obs ? obs.slice(0, MAX_OBSERVACIONES_NACIONAL).trim() : null
  const neto = round2(lineasOrigen.reduce((a, l) => a + round2(l.cantidad * l.precioUnitario), 0))
  const tc = `${monedaCodigo} ${fmtMontoCl.format(neto)} a ${fmtTcCl.format(tipoCambio)}`
  if (!obs) return tc
  const sep = ' / '
  const disponible = MAX_OBSERVACIONES_NACIONAL - tc.length - sep.length
  if (disponible <= 0) return tc.slice(0, MAX_OBSERVACIONES_NACIONAL)
  return `${obs.slice(0, disponible).trim()}${sep}${tc}`
}

// Tope de las columnas Decimal(14,2): 12 enteros + 2 decimales. El producto
// cantidad × precio (o un total acumulado) no puede excederlo — se valida en el
// servicio para devolver un error de negocio en vez de un fallo de BD (QA-010).
const MONTO_MAX = 999_999_999_999.99

// Normaliza un RUT para comparar (sin puntos/guion, mayúsculas) — se usa para
// verificar que el receptor no cambió entre el temporal y la firma.
const normalizarRut = (rut: string) => rut.replace(/[.\-\s]/g, '').toUpperCase()

type LineaCalculo = { exento: boolean; cantidad: number; precioUnitario: number }

// Calcula montos y el tipo de DTE a partir de las líneas: 34 (Exenta) si TODAS
// las líneas son exentas; 33 (Afecta) en cualquier otro caso. El IVA (19%) se
// aplica solo al neto (líneas afectas); los totales reales los recalcula LibreDTE
// con normalizar=1 al timbrar — estos son para registro/listado.
function calcularMontosYTipoDte(lineas: LineaCalculo[]) {
  let montoNeto = 0
  let montoExento = 0
  for (const l of lineas) {
    const montoLinea = round2(l.cantidad * l.precioUnitario)
    if (montoLinea > MONTO_MAX) {
      throw new ValidationError('El monto de una línea excede el máximo facturable — reduce la cantidad o el precio')
    }
    if (l.exento) montoExento += montoLinea
    else montoNeto += montoLinea
  }
  montoNeto = round2(montoNeto)
  montoExento = round2(montoExento)
  const montoIva = Math.round(montoNeto * IVA_TASA) // IVA en pesos enteros (CLP)
  const montoTotal = round2(montoNeto + montoIva + montoExento)
  if (montoNeto > MONTO_MAX || montoExento > MONTO_MAX || montoIva > MONTO_MAX || montoTotal > MONTO_MAX) {
    throw new ValidationError('El total de la factura excede el máximo facturable — divide el documento o ajusta las líneas')
  }
  const tipoDte = lineas.length > 0 && lineas.every((l) => l.exento) ? 34 : 33
  return { montoNeto, montoExento, montoIva, montoTotal, tipoDte }
}

// Tope de las columnas de precio Decimal(14,4): menos de 10^10 (2026-11-18).
// Sin esta validación un precio fuera de rango llegaba a Postgres como "numeric
// field overflow" (500). Caso real: Proforma a Productor en USD con el monto
// digitado en pesos → precio × tipo de cambio ≈ 20.600 millones de CLP.
const PRECIO_MAX = 9_999_999_999.9999
const fmtPrecioCl = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 })

function lineasPersistir(
  lineas: Array<{ descripcion: string; articuloId?: number | null; cantidad: number; precioUnitario: number; precioUnitarioOrigen?: number | null; exento: boolean }>,
) {
  for (const l of lineas) {
    if (Math.abs(l.precioUnitario) > PRECIO_MAX || Math.abs(l.precioUnitarioOrigen ?? 0) > PRECIO_MAX) {
      const conversion =
        l.precioUnitarioOrigen != null
          ? ` (${fmtPrecioCl.format(l.precioUnitarioOrigen)} en la moneda de origen convertido a CLP con el tipo de cambio). Revisa la moneda y el tipo de cambio del documento de origen: si el monto ya está en pesos, el documento debe estar en CLP`
          : ''
      throw new ValidationError(
        `El precio unitario de la línea "${l.descripcion.trim()}" queda en ${fmtPrecioCl.format(l.precioUnitario)} CLP, sobre el máximo permitido${conversion}.`,
      )
    }
  }
  return lineas.map((l) => ({
    descripcion: l.descripcion.trim(),
    articuloId: l.articuloId ?? null,
    cantidad: l.cantidad,
    precioUnitario: l.precioUnitario,
    precioUnitarioOrigen: l.precioUnitarioOrigen ?? null,
    exento: l.exento,
    montoLinea: round2(l.cantidad * l.precioUnitario),
  }))
}

// ─── Crear borrador desde una Proforma de Materiales ──────────────────────────
export async function crearBorradorDesdeProforma(proformaMaterialId: number, userId: string) {
  const proforma = await repo.getProformaMaterialParaFactura(proformaMaterialId)
  if (!proforma) {
    throw new ValidationError('La Proforma de Materiales no existe o no está en estado "Enviada a validación"')
  }
  const existente = await repo.getFacturaActivaPorProforma(proformaMaterialId)
  if (existente) {
    throw new ValidationError('Esta Proforma de Materiales ya tiene una Factura Nacional asociada')
  }
  if (proforma.lineas.length === 0) {
    throw new ValidationError('La Proforma no tiene líneas para facturar')
  }
  // VN3: el cliente debe ser una Entidad tipo CLIENTE_NACIONAL (cobranza.md).
  if (!proforma.entidad.tipos.includes('CLIENTE_NACIONAL')) {
    throw new ValidationError('El cliente de la Proforma no es un Cliente Nacional — no se puede facturar nacionalmente')
  }
  // La Factura Nacional es en CLP (se exige el código CLP, no la "moneda base"
  // — FAS-FN-QA-006). Si la proforma está en otra moneda, se convierte con el
  // tipo de cambio capturado en la proforma (2026-11-09, igual que la Proforma
  // de Servicios a Productor).
  const esClp = proforma.moneda.codigo === 'CLP'
  let tipoCambio = 1
  if (!esClp) {
    const tc = proforma.tipoCambio != null ? Number(proforma.tipoCambio) : null
    if (tc == null || tc <= 0) {
      throw new ValidationError('La Proforma no está en CLP y no tiene tipo de cambio — indícalo en la proforma antes de facturar')
    }
    tipoCambio = tc
  }
  const clp = await repo.getMonedaClp()
  if (!clp) throw new ValidationError('No existe la moneda CLP en el maestro de Monedas')

  // Líneas iniciales: artículo + cantidad + precio de la proforma (convertido a
  // CLP si corresponde, con el precio de origen en precioUnitarioOrigen).
  // Afecto/exento lo define el tipo de documento de la Proforma (2026-11-09):
  // 33 → todas afectas, 34 → todas exentas (sin marca por línea).
  const esExentaMat = proforma.tipoDte === 34
  const lineas = lineasPersistir(
    proforma.lineas.map((l) => ({
      descripcion: l.articulo?.descripcion ?? 'Ítem',
      articuloId: l.articuloId,
      cantidad: Number(l.cantidad),
      precioUnitario: esClp ? Number(l.precioUnitario) : round4(Number(l.precioUnitario) * tipoCambio),
      precioUnitarioOrigen: esClp ? null : Number(l.precioUnitario),
      exento: esExentaMat,
    })),
  )
  const montos = calcularMontosYTipoDte(lineas)
  const codigo = await siguienteCodigo('facturaNacional')
  if (!codigo) {
    throw new ValidationError('No hay un prefijo de código configurado para Factura Nacional (Configuración › Prefijos de Código)')
  }

  try {
    return await repo.crearBorrador(
      {
        origenClase: 'PROFORMA_MATERIAL',
        proformaMaterialId,
        observaciones: observacionesDesdeProforma(
          proforma.observaciones,
          proforma.moneda.codigo,
          esClp,
          tipoCambio,
          proforma.lineas.map((l) => ({ cantidad: Number(l.cantidad), precioUnitario: Number(l.precioUnitario) })),
        ),
        codigo,
        clienteId: proforma.entidadId,
        monedaId: esClp ? proforma.monedaId : clp.id,
        condicionPagoId: proforma.condicionPagoId,
        idioma: 'ES',
        tipoDte: montos.tipoDte,
        tipoCambio: esClp ? null : tipoCambio,
        montoNeto: montos.montoNeto,
        montoExento: montos.montoExento,
        montoIva: montos.montoIva,
        montoTotal: montos.montoTotal,
        lineas,
      },
      userId,
    )
  } catch (err) {
    // check-then-create no atómico: el índice único parcial rechaza una 2da factura.
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
      throw new ValidationError('Esta Proforma de Materiales ya tiene una Factura Nacional asociada')
    }
    throw err
  }
}

// ─── Crear borrador desde una Proforma a Productores (servicios) ──────────────
export async function crearBorradorDesdeProformaProductor(proformaProductorId: number, userId: string) {
  const proforma = await repo.getProformaProductorParaFactura(proformaProductorId)
  if (!proforma) {
    throw new ValidationError('La Proforma a Productor no existe o no está en estado "Enviada a validación"')
  }
  const existente = await repo.getFacturaActivaPorProformaProductor(proformaProductorId)
  if (existente) {
    throw new ValidationError('Esta Proforma a Productor ya tiene una Factura Nacional asociada')
  }
  if (proforma.lineas.length === 0) {
    throw new ValidationError('La Proforma no tiene líneas para facturar')
  }
  // El receptor nacional debe ser una Entidad tipo CLIENTE_NACIONAL (el productor
  // debe tener también ese tipo para poder facturarle nacionalmente).
  if (!proforma.entidad.tipos.includes('CLIENTE_NACIONAL')) {
    throw new ValidationError('El Productor no es un Cliente Nacional — agrégale ese tipo en Entidades para poder facturarle')
  }
  // La Factura Nacional es en CLP. Si la proforma está en otra moneda, se
  // convierte con el tipo de cambio capturado en la proforma (CLP por 1 unidad).
  const esClp = proforma.moneda.codigo === 'CLP'
  let tipoCambio = 1
  if (!esClp) {
    const tc = proforma.tipoCambio != null ? Number(proforma.tipoCambio) : null
    if (tc == null || tc <= 0) {
      throw new ValidationError('La Proforma no está en CLP y no tiene tipo de cambio — indícalo en la proforma antes de facturar')
    }
    tipoCambio = tc
  }
  const clp = await repo.getMonedaClp()
  if (!clp) throw new ValidationError('No existe la moneda CLP en el maestro de Monedas')

  // Líneas: descripción = glosa de la proforma; afecto/exento según el tipo de
  // documento de la Proforma (2026-11-09: 34 → todas exentas, 33 → afectas). Precio convertido a CLP si la moneda no es CLP
  // (se guarda el precio de origen en precioUnitarioOrigen).
  const lineas = lineasPersistir(
    proforma.lineas.map((l) => ({
      descripcion: l.glosa,
      // El detalle de la proforma de servicios ya no referencia un Artículo
      // (es glosa libre): la línea de la Factura queda sin artículo.
      articuloId: null,
      cantidad: Number(l.cantidad),
      precioUnitario: esClp ? Number(l.precioUnitario) : round4(Number(l.precioUnitario) * tipoCambio),
      precioUnitarioOrigen: esClp ? null : Number(l.precioUnitario),
      exento: proforma.tipoDte === 34,
    })),
  )
  const montos = calcularMontosYTipoDte(lineas)
  const codigo = await siguienteCodigo('facturaNacional')
  if (!codigo) {
    throw new ValidationError('No hay un prefijo de código configurado para Factura Nacional (Configuración › Prefijos de Código)')
  }

  try {
    return await repo.crearBorrador(
      {
        origenClase: 'PROFORMA_PRODUCTOR',
        proformaProductorId,
        observaciones: observacionesDesdeProforma(
          proforma.observaciones,
          proforma.moneda.codigo,
          esClp,
          tipoCambio,
          proforma.lineas.map((l) => ({ cantidad: Number(l.cantidad), precioUnitario: Number(l.precioUnitario) })),
        ),
        codigo,
        clienteId: proforma.entidadId,
        monedaId: esClp ? proforma.monedaId : clp.id,
        condicionPagoId: proforma.condicionPagoId,
        idioma: 'ES',
        tipoDte: montos.tipoDte,
        tipoCambio: esClp ? null : tipoCambio,
        montoNeto: montos.montoNeto,
        montoExento: montos.montoExento,
        montoIva: montos.montoIva,
        montoTotal: montos.montoTotal,
        lineas,
      },
      userId,
    )
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
      throw new ValidationError('Esta Proforma a Productor ya tiene una Factura Nacional asociada')
    }
    throw err
  }
}

// ─── Crear borrador desde un Embarque (venta NACIONAL) ────────────────────────
export async function crearBorradorDesdeEmbarque(embarqueId: number, userId: string) {
  const embarque = await repo.getEmbarqueParaFacturaNacional(embarqueId)
  if (!embarque) throw new NotFoundError('Embarque', String(embarqueId))
  if (!embarque.despachadoEn || embarque.despachoAnuladoEn) {
    throw new ValidationError('El Embarque debe estar despachado (y no anulado) para facturar')
  }
  if (embarque.notaVenta.tipoVenta !== 'NACIONAL') {
    throw new ValidationError('El Cierre Comercial del Embarque no es una venta Nacional')
  }
  if (!embarque.notaVenta.cliente.tipos.includes('CLIENTE_NACIONAL')) {
    throw new ValidationError('El cliente (exportadora) del Cierre no es un Cliente Nacional — ajústalo en Entidades')
  }
  if (await repo.getFacturaActivaPorEmbarque(embarqueId)) {
    throw new ValidationError('Este Embarque ya tiene una Factura Nacional asociada')
  }

  // Líneas agregadas del despacho (precio en la moneda de la NV, ej. USD).
  const sugeridas = await proformaService.sugerirLineas(embarqueId, [...DIMENSIONES_VENTA] as DimensionProforma[])
  if (sugeridas.length === 0) throw new ValidationError('El Embarque no tiene pallets despachados para facturar')

  // Tipo de cambio SUGERIDO (moneda de la NV → CLP). Es una sugerencia, no una
  // precondición (VN-QA-001): si la fuente falla o la moneda no tiene serie, el
  // borrador se crea igual con el TC pendiente (se completa/edita en el borrador
  // y el envío al SII lo exige). CLP no necesita conversión → TC = 1.
  const monedaOrigen = embarque.notaVenta.moneda.codigo
  let tipoCambio: number | null = null
  let fechaTipoCambio: Date | null = null
  if (monedaOrigen === 'CLP') {
    tipoCambio = 1
  } else {
    const tc = await obtenerTipoCambio(monedaOrigen, undefined)
    if (!('error' in tc)) {
      tipoCambio = tc.valor
      fechaTipoCambio = new Date(tc.fecha)
    }
  }

  const clp = await repo.getMonedaClp()
  if (!clp) throw new ValidationError('No existe la moneda CLP en el maestro de Monedas')

  const lineas = lineasPersistir(
    sugeridas.map((l) => ({
      descripcion: l.descripcion || 'Fruta',
      articuloId: null,
      cantidad: l.cantidadCajas,
      // CLP convertido; si aún no hay TC, queda 0 hasta que se cargue en el borrador.
      precioUnitario: tipoCambio != null ? round4(l.precioUnitario * tipoCambio) : 0,
      precioUnitarioOrigen: l.precioUnitario, // moneda de origen (USD/EUR)
      exento: false,
    })),
  )
  const montos = calcularMontosYTipoDte(lineas)
  const codigo = await siguienteCodigo('facturaNacional')
  if (!codigo) {
    throw new ValidationError('No hay un prefijo de código configurado para Factura Nacional (Configuración › Prefijos de Código)')
  }

  try {
    return await repo.crearBorrador(
      {
        origenClase: 'VENTA_NACIONAL',
        embarqueId,
        codigo,
        clienteId: embarque.notaVenta.clienteId,
        monedaId: clp.id,
        condicionPagoId: embarque.notaVenta.condicionPagoId,
        idioma: 'ES',
        tipoDte: montos.tipoDte,
        tipoCambio,
        fechaTipoCambio,
        montoNeto: montos.montoNeto,
        montoExento: montos.montoExento,
        montoIva: montos.montoIva,
        montoTotal: montos.montoTotal,
        lineas,
      },
      userId,
    )
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'P2002') {
      throw new ValidationError('Este Embarque ya tiene una Factura Nacional asociada')
    }
    throw err
  }
}

export async function actualizarBorrador(id: number, body: FacturaNacionalActualizarInput, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  if (factura.estado !== 'BORRADOR') throw new ValidationError('Solo se puede editar una Factura en estado Borrador')

  const data: repo.ActualizarBorradorData = {}
  if (body.fechaDocumento !== undefined) data.fechaDocumento = body.fechaDocumento ? new Date(body.fechaDocumento) : null
  if (body.observaciones !== undefined) data.observaciones = body.observaciones?.trim() || null

  if (factura.origenClase === 'VENTA_NACIONAL') {
    // Venta nacional: precios en moneda de origen (USD) → CLP con el tipo de
    // cambio (editable). El campo `precioUnitario` del request es el de ORIGEN.
    // Si el Cierre ya está en CLP no hay conversión: TC se fuerza a 1 y se
    // ignora cualquier otro valor del request (VN-QA-004).
    const monedaOrigen = factura.embarque?.notaVenta?.moneda?.codigo ?? ''
    const esClp = monedaOrigen === 'CLP'
    let tipoCambio = factura.tipoCambio != null ? Number(factura.tipoCambio) : null
    if (esClp) {
      tipoCambio = 1
      data.tipoCambio = 1
      data.fechaTipoCambio = null
    } else if (body.tipoCambio !== undefined) {
      if (body.tipoCambio == null || body.tipoCambio <= 0) throw new ValidationError('Indica un tipo de cambio válido (mayor a 0)')
      tipoCambio = body.tipoCambio
      data.tipoCambio = body.tipoCambio
      data.fechaTipoCambio = body.fechaTipoCambio ? new Date(body.fechaTipoCambio) : null // manual = sin fecha de paridad
    }
    // Líneas USD: las nuevas del request, o las existentes (para recotizar solo por TC).
    const lineasUsd =
      body.lineas !== undefined
        ? body.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: l.cantidad, precioUnitarioOrigen: l.precioUnitario }))
        : factura.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: Number(l.cantidad), precioUnitarioOrigen: Number(l.precioUnitarioOrigen ?? 0) }))
    if (body.lineas !== undefined || body.tipoCambio !== undefined) {
      if (tipoCambio == null || tipoCambio <= 0) throw new ValidationError('Falta el tipo de cambio para convertir los montos')
      if (lineasUsd.length === 0) throw new ValidationError('La Factura debe tener al menos una línea')
      const lineas = lineasPersistir(
        lineasUsd.map((l) => ({
          descripcion: l.descripcion,
          articuloId: null,
          cantidad: l.cantidad,
          precioUnitario: round4(l.precioUnitarioOrigen * tipoCambio!),
          precioUnitarioOrigen: l.precioUnitarioOrigen,
          exento: false,
        })),
      )
      const montos = calcularMontosYTipoDte(lineas)
      data.lineas = lineas
      data.tipoDte = montos.tipoDte
      data.montoNeto = montos.montoNeto
      data.montoExento = montos.montoExento
      data.montoIva = montos.montoIva
      data.montoTotal = montos.montoTotal
    }
  } else if (body.lineas !== undefined) {
    // Proforma de Materiales: líneas con artículo (CLP), afecto/exento editable.
    if (body.lineas.length === 0) throw new ValidationError('La Factura debe tener al menos una línea')
    // Aislamiento tenant: los articuloId de las líneas deben pertenecer a la
    // empresa activa (FAS-FN-QA-002).
    const articuloIds = [...new Set(body.lineas.map((l) => l.articuloId).filter((x): x is number => x != null))]
    if (articuloIds.length > 0) {
      const validos = await repo.getArticulosIdsValidos(articuloIds)
      const invalido = articuloIds.find((aid) => !validos.has(aid))
      if (invalido != null) throw new ValidationError('Una de las líneas referencia un artículo que no existe en la empresa')
    }
    // Afecto/exento lo fija el tipo de documento heredado de la Proforma
    // (2026-11-09): se ignora la marca por línea que venga en el request.
    const esExenta = factura.tipoDte === 34
    const lineas = lineasPersistir(body.lineas.map((l) => ({ ...l, exento: esExenta })))
    const montos = calcularMontosYTipoDte(lineas)
    data.lineas = lineas
    data.tipoDte = montos.tipoDte
    data.montoNeto = montos.montoNeto
    data.montoExento = montos.montoExento
    data.montoIva = montos.montoIva
    data.montoTotal = montos.montoTotal
  }
  // El repo descarta el DTE temporal descartable al editar (atómico, bajo lock),
  // así que al reenviar se reconstruye con los datos nuevos.
  return repo.actualizarBorrador(id, data, userId)
}

// Venta nacional: el Embarque de origen debe seguir despachado (no anulado) y
// con Cierre NACIONAL al emitir/firmar — no se puede timbrar fruta cuyo despacho
// se anuló (VN-QA-005).
async function revalidarEmbarqueVenta(embarqueId: number | null) {
  if (embarqueId == null) return
  const e = await repo.getEmbarqueParaFacturaNacional(embarqueId)
  if (!e || !e.despachadoEn || e.despachoAnuladoEn) {
    throw new ValidationError('El despacho del Embarque de origen fue anulado — no se puede facturar. Anula el borrador o vuelve a despachar.')
  }
  if (e.notaVenta.tipoVenta !== 'NACIONAL') {
    throw new ValidationError('El Cierre del Embarque de origen ya no es una venta Nacional')
  }
}

// Captura errores inesperados al armar/enviar el DTE con un mensaje accionable.
async function conManejoPayloadDte<T>(facturaId: number, accion: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ValidationError || e instanceof NotFoundError) throw e
    logger.error({ err: e, facturaId, accion }, 'Error inesperado al armar/enviar el DTE de Factura Nacional')
    throw new ValidationError('No se pudo armar el documento para el SII. Revisa los datos de la Factura; el detalle quedó en los logs.')
  }
}

// ─── Paso 1: Enviar borrador al SII (crea el DTE temporal) ────────────────────
export async function enviarBorradorSii(id: number, userId: string) {
  return conManejoPayloadDte(id, 'enviar-sii', () => enviarBorradorSiiInterno(id, userId))
}

async function enviarBorradorSiiInterno(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  if (factura.estado !== 'BORRADOR') throw new ValidationError('Solo se puede enviar al SII una Factura en estado Borrador')
  if (factura.lineas.length === 0) throw new ValidationError('La Factura no tiene líneas para enviar')
  if (!factura.fechaDocumento) throw new ValidationError('Indica la fecha del documento antes de enviar al SII')
  if (!factura.cliente.identificador?.trim()) {
    throw new ValidationError('El cliente no tiene RUT (identificador) configurado — complétalo en Entidades antes de facturar')
  }
  // VN3 (re-validado antes de emitir): el cliente debe seguir siendo CLIENTE_NACIONAL.
  if (!factura.cliente.tipos.includes('CLIENTE_NACIONAL')) {
    throw new ValidationError('El cliente ya no es un Cliente Nacional — no se puede emitir la factura')
  }
  if (factura.moneda.codigo !== 'CLP') {
    throw new ValidationError('La Factura Nacional solo se emite en pesos chilenos (CLP)')
  }
  // Venta nacional: los montos CLP derivan del tipo de cambio — exigirlo.
  if (factura.origenClase === 'VENTA_NACIONAL' && (factura.tipoCambio == null || Number(factura.tipoCambio) <= 0)) {
    throw new ValidationError('Indica el tipo de cambio antes de enviar al SII')
  }
  // La Proforma de origen debe seguir disponible (no anulada/facturada) — FAS-FN-QA-007.
  if (factura.proformaMaterial && factura.proformaMaterial.estado !== 'ENVIADA_VALIDACION') {
    throw new ValidationError('La Proforma de Materiales de origen ya no está disponible para facturar (fue anulada o facturada)')
  }
  if (factura.proformaProductor && factura.proformaProductor.estado !== 'ENVIADA_VALIDACION') {
    throw new ValidationError('La Proforma a Productor de origen ya no está disponible para facturar (fue anulada o facturada)')
  }
  if (factura.origenClase === 'VENTA_NACIONAL') await revalidarEmbarqueVenta(factura.embarqueId)

  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas antes de facturar')
  }

  const rutReceptor = factura.cliente.identificador.trim()
  const dirCliente = factura.cliente.direcciones[0]

  // FAS-FN-QA-009: el DTE 33/34 timbrado exige razón social, giro, dirección y
  // comuna del emisor y del receptor. Se valida aquí (antes de LibreDTE) para
  // devolver un error de negocio accionable en vez de un rechazo del SII. Misma
  // lista que el panel pre-vuelo del detalle (construirValidacionFacturaNacional).
  const validacion = construirValidacionFacturaNacional(factura, emisor)
  if (validacion.emisor.faltantes.length > 0) {
    throw new ValidationError(
      `La Empresa emisora no tiene ${validacion.emisor.faltantes.map((f) => f.toLowerCase()).join(', ')} — complétalo en Configuración → Empresas antes de enviar al SII`,
    )
  }
  if (validacion.receptor.faltantes.length > 0) {
    throw new ValidationError(
      `El cliente no tiene ${validacion.receptor.faltantes.map((f) => f.toLowerCase()).join(', ')} — complétalo en Entidades antes de enviar al SII`,
    )
  }
  const faltanteGlosa = faltanteGlosaNacional(factura.observaciones)
  if (faltanteGlosa) throw new ValidationError(faltanteGlosa)
  const cuotasDte = await construirCuotasNacional(factura, factura.fechaDocumento ?? new Date())
  const condicionSii = condicionPagoSii(cuotasDte, factura.fechaDocumento ?? new Date())
  const payload = mapFacturaNacionalADte({
    tipoDte: factura.tipoDte,
    fechaEmision: factura.fechaDocumento,
    emisor: { rut: emisor.rut, razonSocial: emisor.razonSocial, giro: emisor.giro, direccion: emisor.direccion, comuna: emisor.comuna },
    receptor: {
      rut: rutReceptor,
      razonSocial: factura.cliente.razonSocial,
      giro: factura.cliente.giro,
      direccion: dirCliente?.direccion ?? null,
      comuna: dirCliente?.comuna?.descripcion ?? null,
    },
    lineas: factura.lineas.map((l) => ({
      descripcion: l.descripcion,
      cantidad: Number(l.cantidad),
      precioUnitario: Number(l.precioUnitario),
      exento: l.exento,
      unidad: unidadItemDte(factura.origenClase, l),
    })),
    // Forma de pago + observaciones (el PDF de LibreDTE no imprime FmaPago).
    observaciones: glosaDteNacional(condicionSii.etiqueta, factura.observaciones),
    // Fecha de vencimiento y cuotas al SII (2026-11-09): mismas cuotas que se
    // generan al firmar (Condición de Pago, referencia FACTURA = fecha del
    // documento); las de zarpe/arribo/envío sin fecha conocida salen con
    // FchPago estimada y la regla real en la glosa (cuotaParaDte, 2026-12-15).
    cuotas: cuotasDte.map((c) => ({ ...cuotaParaDte(c, factura.fechaDocumento ?? new Date()), monto: c.montoCuota })),
    // Condición de pago (2026-11-11): Contado si vence el mismo día de la emisión.
    fmaPago: condicionSii.fmaPago,
    // Proforma a Productor: sin MntPagos, solo FchVenc (2026-11-11).
    omitirMntPagos: factura.origenClase === 'PROFORMA_PRODUCTOR',
  })

  const versionAlLeer = factura.actualizadoEn?.getTime() ?? null
  const temporal = await dteService.emitirDteTemporal({
    origenTipo: ORIGEN_TIPO,
    origenId: factura.id,
    tipoDte: factura.tipoDte,
    payload,
    rutEmisor: emisor.rut,
    rutReceptor,
    creadoPor: userId,
    verificarVigencia: async (tx) => {
      const actual = await tx.facturaNacional.findFirst({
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
  return repo.getFacturaActivaById(id)
}

// Unidad de medida del ítem (UnmdItem, 2026-11-18): la del maestro del Artículo
// (Proforma de Materiales); la venta nacional desde Embarque factura cajas
// (mismo criterio que el DTE 110). Proforma a Productor (glosa libre, sin
// artículo): pendiente — se omite.
const UNIDAD_CAJA_DTE = 'CAJA'
function unidadItemDte(
  origenClase: string,
  linea: { articulo: { unidad: { codigo: string } | null } | null },
): string | null {
  if (origenClase === 'VENTA_NACIONAL') return UNIDAD_CAJA_DTE
  return linea.articulo?.unidad?.codigo ?? null
}

// ─── Paso 2: Firmar (timbrado real) ──────────────────────────────────────────
export async function firmar(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  if (factura.estado !== 'BORRADOR' && factura.estado !== 'RECHAZADA') {
    throw new ValidationError('Esta Factura no está en estado para firmar')
  }
  if (!factura.cliente.tipos.includes('CLIENTE_NACIONAL')) {
    throw new ValidationError('El cliente ya no es un Cliente Nacional — no se puede firmar la factura')
  }
  if (factura.moneda.codigo !== 'CLP') {
    throw new ValidationError('La Factura Nacional solo se emite en pesos chilenos (CLP)')
  }
  if (factura.proformaMaterial && factura.proformaMaterial.estado !== 'ENVIADA_VALIDACION') {
    throw new ValidationError('La Proforma de Materiales de origen ya no está disponible para facturar (fue anulada o facturada)')
  }
  if (factura.proformaProductor && factura.proformaProductor.estado !== 'ENVIADA_VALIDACION') {
    throw new ValidationError('La Proforma a Productor de origen ya no está disponible para facturar (fue anulada o facturada)')
  }
  // FAS-PP-QA-002: para origen PROFORMA_PRODUCTOR, revalidar el Concepto de Cta.
  // Cte. ANTES de timbrar — el movimiento DEBE se crea en marcarFirmada (tras
  // consumir folio), así que un concepto faltante/bloqueado/eliminado o de
  // naturaleza HABER (R6) debe bloquear la firma antes de generar el DTE real.
  if (factura.origenClase === 'PROFORMA_PRODUCTOR' && factura.proformaProductorId != null) {
    const cc = await repo.getConceptoCtaCteDeProforma(factura.proformaProductorId)
    if (!cc?.conceptoCtaCteId || !cc.conceptoCtaCte || cc.conceptoCtaCte.eliminadoEn != null || cc.conceptoCtaCte.bloqueado) {
      throw new ValidationError('La Proforma a Productor no tiene un Concepto de Cuenta Corriente válido (falta, está bloqueado o eliminado) — corrígelo antes de firmar')
    }
    if (cc.conceptoCtaCte.naturaleza === 'HABER') {
      throw new ValidationError('El Concepto de Cuenta Corriente de la Proforma es de naturaleza HABER; una factura de venta al productor requiere DEBE o AMBOS')
    }
  }
  if (factura.origenClase === 'VENTA_NACIONAL') await revalidarEmbarqueVenta(factura.embarqueId)

  const dte = await dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id)
  if (!dte || (dte.estado !== 'TEMPORAL_CREADO' && dte.estado !== 'GENERADO')) {
    throw new ValidationError('Primero envía el borrador al SII antes de firmar')
  }

  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas')
  const rutReceptor = factura.cliente.identificador?.trim() || ''
  // FAS-FN-QA-001: el RUT del receptor debe existir y coincidir con el usado al
  // crear el temporal — si cambió, no se timbra con un receptor distinto.
  if (!rutReceptor) {
    throw new ValidationError('El cliente no tiene RUT (identificador) configurado — complétalo en Entidades antes de firmar')
  }
  if (dte.rutReceptor && normalizarRut(dte.rutReceptor) !== normalizarRut(rutReceptor)) {
    throw new ValidationError('El RUT del cliente cambió desde que se envió el borrador — reenvía el borrador al SII antes de firmar')
  }

  let folio: number
  let trackIdSii: string | null
  if (dte.estado === 'GENERADO') {
    // Reconciliación idempotente: ya timbrado en un intento previo.
    if (dte.folio == null) throw new ValidationError('El DTE quedó timbrado sin folio (dato inconsistente) — contacta a soporte')
    folio = dte.folio
    trackIdSii = dte.libredteCodigoTemporal
  } else {
    const generado = await dteService.generarDteReal({
      origenTipo: ORIGEN_TIPO,
      origenId: factura.id,
      tipoDte: factura.tipoDte,
      rutEmisor: emisor.rut,
      rutReceptor,
      creadoPor: userId,
    })
    if (generado.estado === 'GENERANDO') {
      throw new ValidationError('El timbrado de esta Factura ya está en curso — espera unos segundos y recarga')
    }
    if (generado.estado !== 'GENERADO') {
      await repo.marcarRechazada(factura.id, generado.errorMensaje ?? 'No se pudo timbrar el DTE en LibreDTE')
      throw new ValidationError(generado.errorMensaje ?? 'No se pudo timbrar el DTE en LibreDTE')
    }
    if (generado.folio == null) throw new ValidationError('El DTE se timbró sin folio (dato inconsistente) — contacta a soporte')
    folio = generado.folio
    trackIdSii = generado.libredteCodigoTemporal ?? null
  }

  const fechaEmision = new Date()
  const fechaDocumento = factura.fechaDocumento ?? fechaEmision
  // Cuotas de cartera (Ciclo 2): se generan al firmar desde la CondicionPago,
  // espejo de la Factura de Exportación (que las toma del Cierre Comercial).
  const cuotas = await construirCuotasNacional(factura, fechaDocumento)
  const estadoCobranza = derivarEstadoCobranza(
    cuotas.map((c) => ({ montoCuota: c.montoCuota, saldoPendiente: c.montoCuota, fechaVencimiento: c.fechaVencimiento })),
    inicioDeHoy(),
  )
  const firmada = await repo.marcarFirmada(
    factura.id,
    {
      folio,
      trackIdSii,
      fechaEmision,
      fechaDocumento,
      proformaMaterialId: factura.proformaMaterialId,
      proformaProductorId: factura.proformaProductorId,
      cuotas,
      estadoCobranza,
    },
    userId,
  )
  // Seguimiento automático del veredicto SII (queda ENVIADA_SII). No crítico: si
  // Redis/cola fallan, la firma ya está hecha y queda el botón manual + el resync.
  try {
    await encolarSeguimientoSii({ tipo: 'factura-nacional', facturaId: factura.id, empresaId: factura.empresaId })
  } catch (err) {
    logger.warn({ facturaId: factura.id, err: err instanceof Error ? err.message : String(err) }, 'No se pudo encolar el seguimiento SII (se usará el botón manual / resync)')
  }
  return firmada
}

// Arma las cuotas de la Factura Nacional desde su CondicionPago. Sin condición
// configurada → sin cuotas (estadoCobranza SIN_CUOTAS). FACTURA usa la fecha del
// documento; ZARPE/ARRIBO/ENVIO_DOCUMENTOS usan las del Embarque (solo
// VENTA_NACIONAL; envío de documentos desde 2026-11-13, igual que exportación).
// PROFORMA no aplica (2026-12-17): es solo de la Proforma de Exportación → null.
async function construirCuotasNacional(
  factura: { id: number; condicionPagoId: number | null; embarqueId: number | null; lineas: Array<{ cantidad: Prisma.Decimal | number }>; montoTotal: Prisma.Decimal | number },
  fechaDocumento: Date,
) {
  if (factura.condicionPagoId == null) return []
  const cuotasCondicion = await repo.getCuotasCondicionPago(factura.condicionPagoId)
  if (cuotasCondicion.length === 0) return []

  let fechaZarpe: Date | null = null
  let fechaArribo: Date | null = null
  let fechaEnvioDocumentos: Date | null = null
  if (factura.embarqueId != null) {
    const emb = await repo.getFechasEmbarque(factura.embarqueId)
    if (emb) {
      fechaZarpe = emb.reservaManual ? emb.fechaZarpeManual : emb.solicitudReserva?.fechaZarpe ?? null
      fechaArribo = emb.fechaArribo
      // Sin fecha de envío de documentos cargada → ETD + 7 días (2026-12-15).
      fechaEnvioDocumentos = fechaEnvioDocumentosEfectiva(emb.fechaEnvioDocumentos, fechaZarpe)
    }
  }
  const cantidadTotal = factura.lineas.reduce((acc, l) => acc + Number(l.cantidad), 0)
  return construirCuotasDesdeCondicion(
    cuotasCondicion.map((c) => ({
      fechaReferencia: c.fechaReferencia,
      plazoDias: c.plazoDias,
      tipoValor: c.tipoValor,
      porcentaje: c.porcentaje != null ? Number(c.porcentaje) : null,
      valorUnitario: c.valorUnitario != null ? Number(c.valorUnitario) : null,
    })),
    Number(factura.montoTotal),
    cantidadTotal,
    { FACTURA: fechaDocumento, ZARPE: fechaZarpe, ARRIBO: fechaArribo, ENVIO_DOCUMENTOS: fechaEnvioDocumentos, PROFORMA: null },
  )
}

// ─── Lecturas / anulación ─────────────────────────────────────────────────────
// Resumen pre-vuelo (2026-11-07) de los datos de emisor y receptor que van en el
// DTE 33/34 — mismo criterio que la Guía de despacho y el Generador DTE: el
// detalle lo muestra con los faltantes en rojo y deshabilita "Enviar al SII";
// enviarBorradorSiiInterno bloquea con esta misma lista.
type ContraparteCampos = { rut?: string | null; razonSocial?: string | null; giro?: string | null; direccion?: string | null; comuna?: string | null }
function camposContraparte(c: ContraparteCampos) {
  const campos = [
    { campo: 'rut', etiqueta: 'RUT', valor: c.rut ?? null },
    { campo: 'razonSocial', etiqueta: 'Razón social', valor: c.razonSocial ?? null },
    { campo: 'giro', etiqueta: 'Giro', valor: c.giro ?? null },
    { campo: 'direccion', etiqueta: 'Dirección', valor: c.direccion ?? null },
    { campo: 'comuna', etiqueta: 'Comuna', valor: c.comuna ?? null },
  ].map((x) => ({ ...x, valor: x.valor?.trim() ? x.valor.trim() : null }))
  return { campos, faltantes: campos.filter((x) => x.valor == null).map((x) => x.etiqueta) }
}

export function construirValidacionFacturaNacional(
  factura: {
    cliente: {
      identificador: string | null
      razonSocial: string | null
      giro: string | null
      direcciones: Array<{ direccion: string | null; comuna: { descripcion: string } | null }>
    }
  },
  emisor: ContraparteCampos | null,
) {
  const dir = factura.cliente.direcciones[0]
  const emisorV = camposContraparte(emisor ?? {})
  const receptorV = camposContraparte({
    rut: factura.cliente.identificador,
    razonSocial: factura.cliente.razonSocial,
    giro: factura.cliente.giro,
    direccion: dir?.direccion ?? null,
    comuna: dir?.comuna?.descripcion ?? null,
  })
  return {
    emisor: emisorV,
    receptor: receptorV,
    faltantes: [...emisorV.faltantes.map((f) => `Emisor: ${f}`), ...receptorV.faltantes.map((f) => `Receptor: ${f}`)],
  }
}

function conFaltanteGlosa<T extends { faltantes: string[] }>(v: T, observaciones: string | null): T {
  const f = faltanteGlosaNacional(observaciones)
  return f ? { ...v, faltantes: [...v.faltantes, f] } : v
}

export async function obtenerFactura(id: number) {
  const factura = await repo.getFacturaByIdConHistorial(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  const [dte, emisor] = await Promise.all([
    dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id),
    dteRepo.getEmpresaParaDte(factura.empresaId),
  ])
  // Condición de pago (Contado/Crédito) — misma regla y misma fecha que el DTE:
  // la fecha del documento (FAS-FN-FMAPAGO-001). La fecha de firma solo como
  // respaldo para facturas antiguas sin fecha del documento.
  const fechaCond = factura.fechaDocumento ?? factura.fechaEmision ?? new Date()
  const condicion = condicionPagoSii(await construirCuotasNacional(factura, fechaCond), fechaCond)
  // FN-REF-001 (QA 2026-12-29): una Factura de venta ANULADA con NC informa la
  // Factura vigente de su Embarque (si ya se refacturó), para no ofrecer
  // refacturar de nuevo y enlazar a la vigente.
  const facturaVigenteEmbarque =
    factura.estado === 'ANULADA' && factura.origenClase === 'VENTA_NACIONAL' && factura.embarqueId != null
      ? await repo.getFacturaActivaPorEmbarque(factura.embarqueId)
      : null
  return {
    ...factura,
    facturaVigenteEmbarque: facturaVigenteEmbarque ? { id: facturaVigenteEmbarque.id, codigo: facturaVigenteEmbarque.codigo } : null,
    dte: dte ? { estado: dte.estado, folio: dte.folio, tieneXml: !!dte.xml } : null,
    validacion: conFaltanteGlosa(construirValidacionFacturaNacional(factura, emisor), factura.observaciones),
    condicionPagoSii: {
      etiqueta: condicion.etiqueta,
      fechaVencimiento: condicion.fechaVencimiento ? condicion.fechaVencimiento.toISOString() : null,
    },
  }
}

// PDF de la Proforma de ORIGEN de la Factura (Productor o Materiales), servido
// bajo el permiso de Factura Nacional (FACT_NACIONAL): se resuelve la proforma a
// partir de la propia factura (FK), sin exponer proformas ajenas por id — así un
// usuario con acceso a la factura ve la proforma aunque no tenga el permiso del
// módulo de origen (FAS-IB-QA-001).
export async function obtenerPdfProformaOrigen(id: number) {
  const factura = await repo.getFacturaByIdConHistorial(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))

  let tipo: 'proforma-productor' | 'proforma-material'
  let proformaId: number | null
  if (factura.origenClase === 'PROFORMA_PRODUCTOR') {
    tipo = 'proforma-productor'
    proformaId = factura.proformaProductorId
  } else if (factura.origenClase === 'PROFORMA_MATERIAL') {
    tipo = 'proforma-material'
    proformaId = factura.proformaMaterialId
  } else {
    throw new ValidationError('Esta Factura Nacional no tiene una proforma de origen')
  }
  if (proformaId == null) throw new NotFoundError('Proforma de origen', String(id))

  const empresaId = getEmpresaIdActual()
  if (empresaId == null) throw new ValidationError('No hay empresa activa en la sesión')
  return obtenerPdf(tipo, proformaId, empresaId)
}

export async function obtenerXmlFactura(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  const dte = await dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id)
  if (!dte?.xml) throw new ValidationError('Esta Factura aún no tiene XML timbrado disponible')
  return { xml: dte.xml, folio: dte.folio, codigo: factura.codigo }
}

export async function obtenerPdfBorrador(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  const dte = await dteService.obtenerDocumentoDte(ORIGEN_TIPO, factura.id)
  if (!dte?.libredteCodigoTemporal) {
    throw new ValidationError('La Factura no tiene un borrador en el SII — envíala al SII primero')
  }
  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) throw new ValidationError('La Empresa no tiene RUT configurado')
  const r = await dteService.obtenerPdfTemporal({
    tipoDte: factura.tipoDte,
    codigo: dte.libredteCodigoTemporal,
    rutEmisor: emisor.rut,
    rutReceptor: factura.cliente.identificador?.trim() || '',
  })
  if (!r.ok) throw new ValidationError(r.error)
  return { pdf: r.pdf, codigo: factura.codigo }
}

// Rescata desde LibreDTE el PDF del DTE 33/34 REAL ya timbrado (timbre + folio
// del SII). Requiere la Factura timbrada (ENVIADA_SII/APROBADA) y con folio.
// Espejo de factura-exportacion.service.ts obtenerPdfTimbrado.
export async function obtenerPdfTimbrado(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  // Timbrada o ANULADA (anulada con NC): el DTE original persiste en LibreDTE y su
  // PDF sigue siendo descargable. RECHAZADA queda fuera (no es válida).
  if (!esFacturaConDocumentoDescargable(factura.estado) || factura.folio == null) {
    throw new ValidationError('El PDF timbrado solo está disponible para una Factura ya timbrada (con folio del SII)')
  }
  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) throw new ValidationError('La Empresa no tiene RUT configurado')
  const r = await dteService.obtenerPdfEmitido({
    tipoDte: factura.tipoDte,
    folio: factura.folio,
    rutEmisor: emisor.rut,
  })
  if (!r.ok) throw new ValidationError(r.error)
  return { pdf: r.pdf, folio: factura.folio }
}

export async function listarFacturas(filters: FacturasNacionalListFilters) {
  const { page = 1, limit = 20 } = filters
  const { data, total } = await repo.listFacturas(filters)
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

export async function listarProformasFacturables(filters: { page?: number; limit?: number; q?: string }) {
  const { page = 1, limit = 20 } = filters
  const { data, total } = await repo.listProformasFacturables(filters)
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

export async function listarEmbarquesFacturables(filters: { page?: number; limit?: number; q?: string }) {
  const { page = 1, limit = 20 } = filters
  const { data, total } = await repo.listEmbarquesFacturables(filters)
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

// Listado unificado de operaciones (embarques nacionales + proformas de
// materiales) con su estado de factura, filtrable por origen y estado.
export async function listarOperaciones(filters: {
  page?: number
  limit?: number
  q?: string
  origen?: repo.OperacionNacionalOrigen
  estado?: string
}) {
  const { page = 1, limit = 20 } = filters
  const { data, total } = await repo.listOperacionesFacturables(filters)
  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } }
}

// Tipo de cambio sugerido (moneda de origen del embarque → CLP) para el editor
// de una Factura Nacional de venta; `fecha` (YYYY-MM-DD) usa la paridad de esa
// fecha (día hábil anterior más cercano).
export async function obtenerTipoCambioSugerido(id: number, fecha?: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  if (factura.origenClase !== 'VENTA_NACIONAL' || !factura.embarqueId) {
    throw new ValidationError('El tipo de cambio solo aplica a facturas de venta nacional')
  }
  const embarque = await repo.getEmbarqueParaFacturaNacional(factura.embarqueId)
  const monedaOrigen = embarque?.notaVenta.moneda.codigo ?? ''
  const tc = await obtenerTipoCambio(monedaOrigen, fecha ? new Date(fecha) : undefined)
  if ('error' in tc) throw new ValidationError(tc.error)
  return { valor: tc.valor, fecha: tc.fecha, moneda: monedaOrigen, fuente: tc.fuente }
}

export async function reabrirFactura(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  if (factura.estado !== 'RECHAZADA') throw new ValidationError('Solo se puede reabrir una Factura rechazada')
  return repo.reabrirBorrador(id)
}

// ─── Reconciliación on-demand del veredicto real del SII (FAS-COB-SII) ────────
// El timbrado deja la Factura en ENVIADA_SII; esta consulta pregunta el veredicto
// real al SII y la mueve a APROBADA (aceptada) o RECHAZADA (rechazada, con glosa).
// Si el SII aún no se pronuncia, la deja en ENVIADA_SII.
export async function consultarEstadoSii(id: number) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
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
  // estado en LibreDTE, requisito para poder luego referenciar el DTE desde una
  // Nota de Crédito (ver nota en el adapter).
  const r = await libredte.actualizarEstadoEmitido(factura.tipoDte, factura.folio, dteService.rutSinDv(emisor.rut))
  if (!r.ok || r.data == null) {
    throw new ValidationError(`No se pudo consultar el estado en el SII: ${r.error ?? 'respuesta vacía de LibreDTE'}`)
  }
  const { veredicto, glosa } = interpretarEstadoSii(r.data)
  logger.info({ facturaId: id, folio: factura.folio, veredicto }, 'Factura nacional: estado SII consultado')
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

export async function anularFactura(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  if (esFacturaTimbrada(factura.estado)) {
    throw new ValidationError('No se puede anular directamente una Factura ya timbrada ante el SII — usa "Anular con Nota de Crédito"')
  }
  return repo.anularFactura(id, userId)
}

// ─── Anular una Factura Nacional APROBADA con Nota de Crédito (DTE 61) ─────────
const ORIGEN_TIPO_NC = 'nota-credito-nacional'
const TIPO_DTE_NC_NACIONAL = 61

export async function anularConNotaCredito(id: number, userId: string) {
  const factura = await repo.getFacturaActivaById(id)
  if (!factura) throw new NotFoundError('Factura Nacional', String(id))
  if (!esFacturaTimbrada(factura.estado) || factura.folio == null) {
    throw new ValidationError('Solo se puede anular con Nota de Crédito una Factura ya timbrada ante el SII')
  }

  const emisor = await dteRepo.getEmpresaParaDte(factura.empresaId)
  if (!emisor?.rut) {
    throw new ValidationError('La Empresa no tiene RUT configurado — complétalo en Configuración → Empresas')
  }
  const rutReceptor = factura.cliente.identificador?.trim()
  if (!rutReceptor) {
    throw new ValidationError('El cliente no tiene RUT (identificador) configurado — complétalo en Entidades')
  }
  const dirCliente = factura.cliente.direcciones[0]

  const codigo = await siguienteCodigo('notaCredito')
  if (!codigo) {
    throw new ValidationError('No hay un prefijo de código configurado para Notas de Crédito (Configuración › Prefijos de Código)')
  }

  const fechaFactura = factura.fechaEmision ?? factura.fechaDocumento ?? new Date()
  const payload = mapFacturaNacionalADte({
    // NC nacional = DTE 61 (sirve para anular tanto 33 como 34).
    tipoDte: TIPO_DTE_NC_NACIONAL,
    fechaEmision: new Date(),
    emisor: { rut: emisor.rut, razonSocial: emisor.razonSocial, giro: emisor.giro, direccion: emisor.direccion, comuna: emisor.comuna },
    receptor: {
      rut: rutReceptor,
      razonSocial: factura.cliente.razonSocial,
      giro: factura.cliente.giro,
      direccion: dirCliente?.direccion ?? null,
      comuna: dirCliente?.comuna?.descripcion ?? null,
    },
    lineas: factura.lineas.map((l) => ({
      descripcion: l.descripcion,
      cantidad: Number(l.cantidad),
      precioUnitario: Number(l.precioUnitario),
      exento: l.exento,
      unidad: unidadItemDte(factura.origenClase, l),
    })),
    observaciones: `Anula factura ${factura.codigo}`,
    referencias: [
      {
        tpoDocRef: String(factura.tipoDte), // 33 o 34
        folioRef: String(factura.folio),
        fecha: fechaFactura.toISOString().slice(0, 10),
        codRef: 1, // anula documento de referencia
        razonRef: `Anula factura ${factura.codigo}`,
      },
    ],
  })

  return ncService.emitirNcAnulacion({
    tipoFactura: 'NACIONAL',
    facturaId: factura.id,
    tipoDteNc: TIPO_DTE_NC_NACIONAL,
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
    rutReceptor,
    userId,
  })
}

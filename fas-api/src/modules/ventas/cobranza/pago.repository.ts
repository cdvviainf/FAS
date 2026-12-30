import { Prisma } from '@prisma/client'
import type { EstadoCobranza, TipoEntidad } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ValidationError } from '../../../shared/errors.js'
import { LOCK_NAMESPACE_COBRANZA_PAGO } from '../../../shared/advisory-locks.js'
import { filtroTemporadaActiva, temporadaDelRegistro } from '../../../shared/temporada-documento.js'
import { esFacturaTimbrada } from './sii-estado.js'
import {
  derivarEstadoCobranza,
  derivarEstadoCuota,
  distribuirEnCuotas,
  fechaEnvioDocumentosEfectiva,
  inicioDeHoy,
  planRefresco,
  sumarMontos,
  type FechasBase,
} from './cobranza-estado.js'
import type { CrearPagoInput, PagoAplicacionInput, PagosListFilters, TipoFacturaCobranza } from './pago.types.js'

const round2 = (n: number) => Math.round(n * 100) / 100

// Tolerancia de redondeo al comparar montos derivados (conversión de moneda):
// medio centavo, por debajo de la escala Decimal(14,2).
const EPSILON = 0.005

// Prisma Client Transaction type (el tx que recibe $transaction).
type Tx = Prisma.TransactionClient

export interface CuotaCartera {
  id: number
  numeroCuota: number
  montoCuota: number
  saldoPendiente: number
  montoPagado: number
  fechaVencimiento: Date | null
}

export interface FacturaCartera {
  tipoFactura: TipoFacturaCobranza
  id: number
  codigo: string
  clienteId: number
  monedaId: number
  estadoSii: string
  cuotas: CuotaCartera[]
}

const mapCuota = (c: {
  id: number
  numeroCuota: number
  montoCuota: Prisma.Decimal
  saldoPendiente: Prisma.Decimal
  montoPagado: Prisma.Decimal
  fechaVencimiento: Date | null
}): CuotaCartera => ({
  id: c.id,
  numeroCuota: c.numeroCuota,
  montoCuota: Number(c.montoCuota),
  saldoPendiente: Number(c.saldoPendiente),
  montoPagado: Number(c.montoPagado),
  fechaVencimiento: c.fechaVencimiento,
})

// ─── Lecturas de apoyo ──────────────────────────────────────────────────────
export async function getClienteCobranza(clienteId: number) {
  return prisma.entidad.findFirst({
    where: { id: clienteId, eliminadoEn: null },
    select: { id: true, codigo: true, descripcion: true, razonSocial: true, tipos: true },
  })
}

export async function getMonedaById(monedaId: number) {
  return prisma.moneda.findFirst({
    where: { id: monedaId, eliminadoEn: null },
    select: { id: true, codigo: true, descripcion: true },
  })
}

// Opciones de clientes para la pantalla de Cobranza (FAS-COB-PAG-R1-003): se
// expone acá, bajo VENTAS_COBRANZA, para no exigirle al usuario de Cobranza el
// permiso CONFIG_ENTIDADES del mantenedor. Solo entidades cliente (nac/ext).
export async function listClientesCobranza() {
  const data = await prisma.entidad.findMany({
    where: {
      eliminadoEn: null,
      activo: true,
      tipos: { hasSome: ['CLIENTE_NACIONAL', 'CLIENTE_EXTRANJERO'] },
    },
    select: { id: true, codigo: true, descripcion: true, razonSocial: true, tipos: true },
    orderBy: { descripcion: 'asc' },
  })
  return data
}

// Opciones de monedas para la pantalla de Cobranza (mismo criterio que clientes:
// bajo VENTAS_COBRANZA, no CONFIG_MONEDAS).
export async function listMonedasCobranza() {
  return prisma.moneda.findMany({
    where: { eliminadoEn: null },
    select: { id: true, codigo: true, descripcion: true },
    orderBy: { codigo: 'asc' },
  })
}

const cuotaSelect = {
  id: true,
  numeroCuota: true,
  fechaReferencia: true,
  plazoDias: true,
  montoCuota: true,
  saldoPendiente: true,
  montoPagado: true,
  fechaVencimiento: true,
  estado: true,
  fechaEstimadaPago: true,
} as const

// ─── Fecha Estimada de Pago (2026-12-24, cobranza.md) ────────────────────────
// Por cuota: la fijada a mano en Cobranza o, si no hay, vencimiento + días de la
// empresa (Empresa.diasFechaEstimadaPago). Fechas a medianoche UTC (solo fecha).
const DIA_MS = 24 * 60 * 60 * 1000

export async function getDiasFechaEstimadaPago(): Promise<number> {
  const empresaId = getEmpresaIdActual()
  if (empresaId == null) return 7
  const e = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { diasFechaEstimadaPago: true } })
  return e?.diasFechaEstimadaPago ?? 7
}

export function calcularFechaEstimadaPago(fechaVencimiento: Date | null, dias: number): Date | null {
  return fechaVencimiento ? new Date(fechaVencimiento.getTime() + dias * DIA_MS) : null
}

// Fija (o con null, vuelve a la calculada) la Fecha Estimada de Pago de una
// cuota de factura no eliminada de la empresa activa.
export async function actualizarFechaEstimadaPagoCuota(
  tipoFactura: TipoFacturaCobranza,
  cuotaId: number,
  fecha: Date | null,
  usuarioId: string,
) {
  const empresaId = getEmpresaIdActual()
  if (empresaId == null) throw new ValidationError('Se requiere una empresa en contexto')
  const data = { fechaEstimadaPago: fecha, fechaEstimadaPagoEditadaEn: new Date(), fechaEstimadaPagoEditadaPor: usuarioId }
  const r =
    tipoFactura === 'EXPORTACION'
      ? await prisma.facturaExportacionCuota.updateMany({ where: { id: cuotaId, empresaId, facturaExportacion: { eliminadoEn: null } }, data })
      : await prisma.facturaNacionalCuota.updateMany({ where: { id: cuotaId, empresaId, facturaNacional: { eliminadoEn: null } }, data })
  return r.count > 0
}

// Facturas (Exportación + Nacional) del cliente con saldo pendiente en cartera,
// para armar la pantalla de aplicación de pago. Filtra por estadoCobranza activo
// y, opcionalmente, por moneda.
const ESTADOS_CARTERA_ACTIVOS: EstadoCobranza[] = ['PENDIENTE', 'PARCIAL', 'VENCIDA']
// Estados SII "timbrada" (folio real): la factura ya genera cuotas de cartera
// aunque el SII aún no confirme. Mismo criterio que esFacturaTimbrada.
const ESTADOS_FACTURA_TIMBRADA: ('ENVIADA_SII' | 'APROBADA')[] = ['ENVIADA_SII', 'APROBADA']

export async function getDocumentosPendientesCliente(clienteId: number, monedaId?: number) {
  const whereBase = {
    clienteId,
    eliminadoEn: null,
    // Timbradas (ENVIADA_SII o APROBADA) entran a cartera — una factura con
    // folio ya genera cuotas, aunque el SII aún no confirme (FAS-COB-SII).
    estado: { in: ESTADOS_FACTURA_TIMBRADA },
    estadoCobranza: { in: ESTADOS_CARTERA_ACTIVOS },
    ...(monedaId ? { monedaId } : {}),
    // Cobranza filtra por la temporada del selector superior (2026-11-16).
    ...filtroTemporadaActiva(),
  }
  const [exp, nac, diasEstimada] = await Promise.all([
    prisma.facturaExportacion.findMany({
      where: whereBase,
      select: {
        id: true,
        codigo: true,
        folio: true,
        tipoDte: true,
        proforma: { select: { codigo: true } },
        monedaId: true,
        moneda: { select: { id: true, codigo: true } },
        montoTotal: true,
        estadoCobranza: true,
        fechaEmision: true,
        cuotas: { select: cuotaSelect, orderBy: { numeroCuota: 'asc' } },
      },
      orderBy: { id: 'asc' },
    }),
    prisma.facturaNacional.findMany({
      where: whereBase,
      select: {
        id: true,
        codigo: true,
        folio: true,
        tipoDte: true,
        proformaMaterial: { select: { numero: true } },
        proformaProductor: { select: { numero: true } },
        monedaId: true,
        moneda: { select: { id: true, codigo: true } },
        montoTotal: true,
        estadoCobranza: true,
        fechaEmision: true,
        cuotas: { select: cuotaSelect, orderBy: { numeroCuota: 'asc' } },
      },
      orderBy: { id: 'asc' },
    }),
    getDiasFechaEstimadaPago(),
  ])

  // N° a mostrar (2026-12-14): folio SII si la factura lo tiene; si no, el N° de
  // la Proforma de origen.
  type FilaBase = Omit<(typeof exp)[number], 'proforma'>
  const normalizar = (tipoFactura: TipoFacturaCobranza, proformaCodigo: (f: FilaBase) => string | null) => (f: FilaBase) => {
    const saldoTotal = sumarMontos(f.cuotas.map((c) => Number(c.saldoPendiente)))
    return {
      tipoFactura,
      id: f.id,
      codigo: f.codigo,
      folio: f.folio,
      tipoDte: f.tipoDte,
      proformaCodigo: proformaCodigo(f),
      moneda: f.moneda,
      montoTotal: f.montoTotal,
      estadoCobranza: f.estadoCobranza,
      fechaEmision: f.fechaEmision,
      saldoPendiente: saldoTotal,
      cuotas: f.cuotas.map((c) => ({
        ...c,
        fechaEstimadaPago: c.fechaEstimadaPago ?? calcularFechaEstimadaPago(c.fechaVencimiento, diasEstimada),
        fechaEstimadaPagoManual: c.fechaEstimadaPago != null,
      })),
    }
  }
  return [
    ...exp.map((f) => normalizar('EXPORTACION', () => f.proforma.codigo)(f)),
    ...nac.map((f) => normalizar('NACIONAL', () => f.proformaMaterial?.numero ?? f.proformaProductor?.numero ?? null)(f)),
  ]
}

// ─── Cartera por cliente (landing de Pagos) ───────────────────────────────────
export interface CarteraFacturaRaw {
  clienteId: number
  cliente: { id: number; codigo: string; descripcion: string; razonSocial: string; tipos: TipoEntidad[] }
  monedaCodigo: string
  montoTotal: number
  saldoPendiente: number
  vencido: number
}

// Todas las facturas timbradas (ENVIADA_SII/APROBADA) no eliminadas de todos los
// clientes, con sus montos por factura. El estado ANULADA (anulada con NC) ya
// queda fuera por el filtro de `estado`. El service agrega por cliente y
// convierte a USD. `vencido` = saldo de cuotas con vencimiento < hoy.
export async function getCarteraFacturasRaw(): Promise<CarteraFacturaRaw[]> {
  const hoy = inicioDeHoy()
  const where = {
    eliminadoEn: null,
    estado: { in: ESTADOS_FACTURA_TIMBRADA },
    // Cobranza filtra por la temporada del selector superior (2026-11-16).
    ...filtroTemporadaActiva(),
  }
  const carteraSelect = {
    clienteId: true,
    cliente: { select: { id: true, codigo: true, descripcion: true, razonSocial: true, tipos: true } },
    moneda: { select: { codigo: true } },
    montoTotal: true,
    cuotas: { select: { saldoPendiente: true, fechaVencimiento: true } },
  } as const
  const [exp, nac] = await Promise.all([
    prisma.facturaExportacion.findMany({ where, select: carteraSelect }),
    prisma.facturaNacional.findMany({ where, select: carteraSelect }),
  ])
  const mapFila = (f: (typeof exp)[number]): CarteraFacturaRaw => {
    const saldo = sumarMontos(f.cuotas.map((c) => Number(c.saldoPendiente)))
    const vencido = sumarMontos(
      f.cuotas.filter((c) => c.fechaVencimiento != null && c.fechaVencimiento < hoy).map((c) => Number(c.saldoPendiente)),
    )
    return {
      clienteId: f.clienteId,
      cliente: f.cliente,
      monedaCodigo: f.moneda.codigo,
      montoTotal: Number(f.montoTotal),
      saldoPendiente: saldo,
      vencido,
    }
  }
  return [...exp.map(mapFila), ...(nac as typeof exp).map(mapFila)]
}

// ─── Lectura transaccional de una factura con sus cuotas (bajo lock) ──────────
async function cargarFacturaCartera(tx: Tx, tipo: TipoFacturaCobranza, id: number): Promise<FacturaCartera> {
  if (tipo === 'EXPORTACION') {
    const f = await tx.facturaExportacion.findFirst({
      where: { id, eliminadoEn: null },
      select: { id: true, codigo: true, clienteId: true, monedaId: true, estado: true, cuotas: { select: cuotaSelect, orderBy: { numeroCuota: 'asc' } } },
    })
    if (!f) throw new ValidationError(`La Factura de Exportación #${id} no existe o fue anulada`)
    return { tipoFactura: tipo, id: f.id, codigo: f.codigo, clienteId: f.clienteId, monedaId: f.monedaId, estadoSii: f.estado, cuotas: f.cuotas.map(mapCuota) }
  }
  const f = await tx.facturaNacional.findFirst({
    where: { id, eliminadoEn: null },
    select: { id: true, codigo: true, clienteId: true, monedaId: true, estado: true, cuotas: { select: cuotaSelect, orderBy: { numeroCuota: 'asc' } } },
  })
  if (!f) throw new ValidationError(`La Factura Nacional #${id} no existe o fue anulada`)
  return { tipoFactura: tipo, id: f.id, codigo: f.codigo, clienteId: f.clienteId, monedaId: f.monedaId, estadoSii: f.estado, cuotas: f.cuotas.map(mapCuota) }
}

// Lock por factura (serializa aplicaciones concurrentes sobre el mismo saldo de
// cuotas). Mismo namespace, clave distinta a la del saldo a favor.
async function lockFactura(tx: Tx, tipo: TipoFacturaCobranza, id: number) {
  const clave = `${tipo}:${id}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_COBRANZA_PAGO}::int, hashtext(${clave}))`
}

// Lock por saldo a favor (FAS-COB-PAG-R1-001): dos aplicaciones del MISMO saldo a
// favor sobre facturas DISTINTAS tomarían locks de factura distintos y leerían
// ambas el mismo montoDisponible, gastándolo dos veces. Se toma ESTE lock antes
// del de factura (orden global saldo→factura, sin ciclo con crearPago que nunca
// bloquea saldos) y se re-lee el saldo bajo él.
async function lockSaldo(tx: Tx, saldoId: number) {
  const clave = `SALDO:${saldoId}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_COBRANZA_PAGO}::int, hashtext(${clave}))`
}

// Distribuye `monto` (en moneda de la factura) sobre las cuotas en orden
// ascendente (CB11/D10), hasta el saldoPendiente de cada una; actualiza cada
// cuota (montoPagado/saldoPendiente/estado) y muta `cuotas` en memoria para que
// el caller derive el estadoCobranza. Devuelve el detalle aplicado por cuota.
// Asume que `monto` ≤ Σ saldoPendiente (validado por el caller).
async function aplicarMontoACuotas(
  tx: Tx,
  tipo: TipoFacturaCobranza,
  cuotas: CuotaCartera[],
  monto: number,
): Promise<Array<{ cuotaId: number; monto: number }>> {
  // La matemática de la cascada vive en una función pura (testeable sin BD).
  const { aplicaciones } = distribuirEnCuotas(cuotas, monto, inicioDeHoy())
  const porId = new Map(cuotas.map((c) => [c.id, c]))
  for (const a of aplicaciones) {
    if (tipo === 'EXPORTACION') {
      await tx.facturaExportacionCuota.update({ where: { id: a.cuotaId }, data: { montoPagado: a.nuevoPagado, saldoPendiente: a.nuevoSaldo, estado: a.estado } })
    } else {
      await tx.facturaNacionalCuota.update({ where: { id: a.cuotaId }, data: { montoPagado: a.nuevoPagado, saldoPendiente: a.nuevoSaldo, estado: a.estado } })
    }
    // Muta en memoria para que el caller derive el estadoCobranza actualizado.
    const cuota = porId.get(a.cuotaId)!
    cuota.saldoPendiente = a.nuevoSaldo
    cuota.montoPagado = a.nuevoPagado
  }
  return aplicaciones.map((a) => ({ cuotaId: a.cuotaId, monto: a.monto }))
}

async function actualizarEstadoCobranzaFactura(tx: Tx, factura: FacturaCartera) {
  const estadoCobranza = derivarEstadoCobranza(
    factura.cuotas.map((c) => ({ montoCuota: c.montoCuota, saldoPendiente: c.saldoPendiente, fechaVencimiento: c.fechaVencimiento })),
    inicioDeHoy(),
  )
  if (factura.tipoFactura === 'EXPORTACION') {
    await tx.facturaExportacion.update({ where: { id: factura.id }, data: { estadoCobranza } })
  } else {
    await tx.facturaNacional.update({ where: { id: factura.id }, data: { estadoCobranza } })
  }
}

// ─── Crear pago (transacción atómica) ─────────────────────────────────────────
export async function crearPagoTransaccional(input: CrearPagoInput, codigo: string, userId: string) {
  const empresaId = getEmpresaIdActual()
  if (empresaId == null) throw new ValidationError('No hay una empresa activa')

  return prisma.$transaction(async (tx) => {
    // Toma los locks de todas las facturas destino en orden estable (tipo, id).
    const objetivos = [...input.aplicaciones].sort((a, b) =>
      a.tipoFactura === b.tipoFactura ? a.facturaId - b.facturaId : a.tipoFactura.localeCompare(b.tipoFactura),
    )
    for (const ap of objetivos) await lockFactura(tx, ap.tipoFactura, ap.facturaId)

    // Re-lee cada factura BAJO lock y valida contra su saldo real actual.
    // rawConsumido acumula SIN redondear por ítem (FAS-COB-PAG-R1-002: redondear
    // cada cociente erosionaba la suma y permitía abonar a facturas sin consumir
    // el monto equivalente del pago). Se redondea una sola vez al final.
    let rawConsumido = 0
    const plan: Array<{ ap: PagoAplicacionInput; factura: FacturaCartera }> = []
    for (const ap of input.aplicaciones) {
      const factura = await cargarFacturaCartera(tx, ap.tipoFactura, ap.facturaId)
      if (!esFacturaTimbrada(factura.estadoSii)) {
        throw new ValidationError(`La factura ${factura.codigo} no está timbrada ante el SII — no admite pagos`)
      }
      if (factura.clienteId !== input.clienteId) {
        throw new ValidationError(`La factura ${factura.codigo} pertenece a otro cliente (CB11)`)
      }
      if (factura.cuotas.length === 0) {
        throw new ValidationError(`La factura ${factura.codigo} no tiene cuotas de cartera`)
      }
      // Moneda: igual a la del pago → tipoCambio debe ser 1; distinta → requiere
      // un tipoCambio distinto de 1 (conversión, supersesión D9).
      const mismaMoneda = factura.monedaId === input.monedaId
      if (mismaMoneda && Math.abs(ap.tipoCambio - 1) > 1e-9) {
        throw new ValidationError(`La factura ${factura.codigo} está en la misma moneda del pago — el tipo de cambio debe ser 1`)
      }
      const saldoTotal = sumarMontos(factura.cuotas.map((c) => c.saldoPendiente))
      if (ap.montoAplicado > saldoTotal + EPSILON) {
        throw new ValidationError(
          `El monto aplicado a ${factura.codigo} (${ap.montoAplicado}) supera su saldo pendiente (${saldoTotal})`,
        )
      }
      // Lo que esta aplicación consume del pago (en su moneda). Si redondea a
      // menos de un centavo representable, abonaría a la factura "gratis"
      // (FAS-COB-PAG-R1-002) → se rechaza con mensaje accionable.
      const consumidoItem = ap.montoAplicado / ap.tipoCambio
      if (round2(consumidoItem) < 0.01) {
        throw new ValidationError(
          `El monto aplicado a ${factura.codigo} es demasiado pequeño para el tipo de cambio (${ap.tipoCambio}): consumiría menos de un centavo del pago`,
        )
      }
      rawConsumido += consumidoItem
      plan.push({ ap, factura })
    }

    const sumaConsumidoPago = round2(rawConsumido)
    if (sumaConsumidoPago > input.monto + EPSILON) {
      throw new ValidationError(
        `Las aplicaciones consumen ${sumaConsumidoPago} del pago, que supera su monto (${input.monto})`,
      )
    }

    // Crea el Pago (la extensión tenant reinyecta empresaId; se pasa explícito
    // por el tipado y como el resto del módulo).
    // Temporada (2026-11-16): la del selector superior (raíz sin padre).
    const temporadaId = await temporadaDelRegistro(new Date(input.fecha))
    const pago = await tx.pago.create({
      data: {
        empresaId,
        temporadaId,
        codigo,
        clienteId: input.clienteId,
        fecha: new Date(input.fecha),
        monto: input.monto,
        monedaId: input.monedaId,
        medioPago: input.medioPago,
        referencia: input.referencia ?? null,
        observacion: input.observacion ?? null,
        creadoPorId: userId,
      },
      select: { id: true },
    })

    // Aplica a cada factura (documento + cascada a cuotas).
    for (const { ap, factura } of plan) {
      const doc = await tx.pagoAplicacionDocumento.create({
        data: {
          empresaId,
          pagoId: pago.id,
          facturaExportacionId: ap.tipoFactura === 'EXPORTACION' ? ap.facturaId : null,
          facturaNacionalId: ap.tipoFactura === 'NACIONAL' ? ap.facturaId : null,
          tipoCambioAplicado: ap.tipoCambio,
          montoAplicado: ap.montoAplicado,
        },
        select: { id: true },
      })
      const detalle = await aplicarMontoACuotas(tx, ap.tipoFactura, factura.cuotas, ap.montoAplicado)
      for (const d of detalle) {
        await tx.pagoAplicacionCuota.create({
          data: {
            empresaId,
            pagoAplicacionDocumentoId: doc.id,
            facturaExportacionCuotaId: ap.tipoFactura === 'EXPORTACION' ? d.cuotaId : null,
            facturaNacionalCuotaId: ap.tipoFactura === 'NACIONAL' ? d.cuotaId : null,
            monto: d.monto,
          },
        })
      }
      await actualizarEstadoCobranzaFactura(tx, factura)
    }

    // Remanente no aplicado → saldo a favor del cliente (CB12), en la moneda del
    // pago.
    const remanente = round2(input.monto - sumaConsumidoPago)
    if (remanente >= 0.01) {
      await tx.saldoAFavorCliente.create({
        data: {
          empresaId,
          // El saldo a favor copia la temporada del pago que lo origina.
          temporadaId,
          clienteId: input.clienteId,
          monedaId: input.monedaId,
          montoOriginal: remanente,
          montoDisponible: remanente,
          pagoOrigenId: pago.id,
          creadoPorId: userId,
        },
      })
    }

    return getPagoByIdTx(tx, pago.id)
  })
}

// ─── Aplicar un saldo a favor existente a una factura (CB13) ──────────────────
export async function getSaldoAFavorActivo(id: number) {
  return prisma.saldoAFavorCliente.findFirst({
    where: { id, eliminadoEn: null },
    select: { id: true, clienteId: true, monedaId: true, montoDisponible: true },
  })
}

export async function aplicarSaldoAFavorTransaccional(
  saldoId: number,
  tipoFactura: TipoFacturaCobranza,
  facturaId: number,
  monto: number,
) {
  const empresaId = getEmpresaIdActual()
  if (empresaId == null) throw new ValidationError('No hay una empresa activa')

  return prisma.$transaction(async (tx) => {
    // Orden global de locks: saldo primero, luego factura (evita doble gasto del
    // saldo entre aplicaciones concurrentes a facturas distintas, FAS-COB-PAG-R1-001).
    await lockSaldo(tx, saldoId)
    await lockFactura(tx, tipoFactura, facturaId)
    // Re-lee el saldo bajo el lock.
    const saldo = await tx.saldoAFavorCliente.findFirst({
      where: { id: saldoId, eliminadoEn: null },
      select: { id: true, clienteId: true, monedaId: true, montoDisponible: true },
    })
    if (!saldo) throw new ValidationError('El saldo a favor no existe o fue anulado')
    const disponible = Number(saldo.montoDisponible)
    if (disponible <= 0) throw new ValidationError('El saldo a favor no tiene monto disponible')

    const factura = await cargarFacturaCartera(tx, tipoFactura, facturaId)
    if (!esFacturaTimbrada(factura.estadoSii)) throw new ValidationError(`La factura ${factura.codigo} no está timbrada ante el SII — no admite aplicaciones`)
    if (factura.clienteId !== saldo.clienteId) throw new ValidationError('El saldo a favor pertenece a otro cliente (CB13)')
    if (factura.monedaId !== saldo.monedaId) throw new ValidationError('El saldo a favor está en otra moneda que la factura (CB13)')
    if (factura.cuotas.length === 0) throw new ValidationError(`La factura ${factura.codigo} no tiene cuotas de cartera`)

    const saldoTotalFactura = sumarMontos(factura.cuotas.map((c) => c.saldoPendiente))
    if (monto > disponible + EPSILON) throw new ValidationError(`El monto a aplicar (${monto}) supera el saldo a favor disponible (${disponible})`)
    if (monto > saldoTotalFactura + EPSILON) throw new ValidationError(`El monto a aplicar (${monto}) supera el saldo pendiente de la factura (${saldoTotalFactura})`)

    await aplicarMontoACuotas(tx, tipoFactura, factura.cuotas, monto)
    await actualizarEstadoCobranzaFactura(tx, factura)

    await tx.saldoAFavorAplicacion.create({
      data: {
        empresaId,
        saldoAFavorId: saldo.id,
        facturaExportacionId: tipoFactura === 'EXPORTACION' ? facturaId : null,
        facturaNacionalId: tipoFactura === 'NACIONAL' ? facturaId : null,
        monto,
      },
    })
    await tx.saldoAFavorCliente.update({
      where: { id: saldo.id },
      data: { montoDisponible: round2(disponible - monto) },
    })

    return cargarFacturaCartera(tx, tipoFactura, facturaId)
  })
}

// ─── Liberar lo pagado a una factura anulada con NC (CB17, 2026-12-30) ────────
// Se llama DENTRO de la transacción que marca la NC APROBADA y la factura
// ANULADA. Lo aplicado a la factura (pagos vigentes + saldos a favor vigentes,
// ambos en la moneda de la factura) pasa a UN saldo a favor del cliente ligado
// a la NC. Las cuotas de la factura anulada quedan como historial. Toma el lock
// de la factura (mismo que crearPago/aplicarSaldo): un pago concurrente espera y
// luego ve la factura ANULADA.
export async function liberarPagosDeFacturaAnulada(
  tx: Tx,
  tipo: TipoFacturaCobranza,
  facturaId: number,
  notaCreditoId: number,
  userId: string,
): Promise<{ saldoAFavorId: number; monto: number } | null> {
  await lockFactura(tx, tipo, facturaId)
  const filtroFactura = tipo === 'EXPORTACION' ? { facturaExportacionId: facturaId } : { facturaNacionalId: facturaId }
  const [pagado, desdeSaldos] = await Promise.all([
    tx.pagoAplicacionDocumento.aggregate({ where: { ...filtroFactura, pago: { eliminadoEn: null } }, _sum: { montoAplicado: true } }),
    tx.saldoAFavorAplicacion.aggregate({ where: { ...filtroFactura, saldoAFavor: { eliminadoEn: null } }, _sum: { monto: true } }),
  ])
  const total = round2(Number(pagado._sum.montoAplicado ?? 0) + Number(desdeSaldos._sum.monto ?? 0))
  if (total < 0.01) return null

  const ya = await tx.saldoAFavorCliente.findFirst({ where: { notaCreditoOrigenId: notaCreditoId, eliminadoEn: null }, select: { id: true } })
  if (ya) return null // idempotente: la NC ya liberó su saldo

  const factura =
    tipo === 'EXPORTACION'
      ? await tx.facturaExportacion.findFirst({ where: { id: facturaId }, select: { empresaId: true, temporadaId: true, clienteId: true, monedaId: true } })
      : await tx.facturaNacional.findFirst({ where: { id: facturaId }, select: { empresaId: true, temporadaId: true, clienteId: true, monedaId: true } })
  if (!factura) throw new ValidationError(`La factura #${facturaId} no existe`)
  const saldo = await tx.saldoAFavorCliente.create({
    data: {
      empresaId: factura.empresaId,
      // La temporada de la factura anulada (el saldo hereda de su origen).
      temporadaId: factura.temporadaId,
      clienteId: factura.clienteId,
      monedaId: factura.monedaId,
      montoOriginal: total,
      montoDisponible: total,
      notaCreditoOrigenId: notaCreditoId,
      creadoPorId: userId,
    },
    select: { id: true },
  })
  return { saldoAFavorId: saldo.id, monto: total }
}

// ─── Eliminar un pago (2026-12-30, CB16b) ─────────────────────────────────────
// Soft delete del pago REABRIENDO el saldo de las facturas a las que se aplicó:
// cada cuota recupera exactamente lo que este pago le abonó (PagoAplicacionCuota)
// y se re-derivan los estados de cuota y de cobranza. Su saldo a favor generado
// (remanente) se elimina con él, solo si no se usó. Se rechaza si alguna factura
// del pago fue anulada (su monto ya quedó como saldo a favor por la NC, CB17).
// Las aplicaciones quedan como historial del pago eliminado (se leen siempre a
// través del pago, que filtra eliminadoEn).
// Locks: pago → saldo → facturas (orden estable); compatible con crearPago
// (solo facturas), aplicarSaldo (saldo → factura) y eliminarSaldo (saldo).
export async function eliminarPagoTransaccional(pagoId: number, userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_COBRANZA_PAGO}::int, hashtext(${`PAGO:${pagoId}`}))`
    const leerPago = () =>
      tx.pago.findFirst({
        where: { id: pagoId, eliminadoEn: null },
        select: {
          id: true,
          codigo: true,
          saldoAFavorGenerado: {
            select: { id: true, montoOriginal: true, montoDisponible: true, eliminadoEn: true, _count: { select: { aplicaciones: true } } },
          },
          aplicaciones: {
            select: {
              facturaExportacionId: true,
              facturaNacionalId: true,
              detalleCuotas: { select: { facturaExportacionCuotaId: true, facturaNacionalCuotaId: true, monto: true } },
            },
          },
        },
      })
    const inicial = await leerPago()
    if (!inicial) throw new ValidationError('El pago no existe o ya fue eliminado')
    if (inicial.saldoAFavorGenerado) await lockSaldo(tx, inicial.saldoAFavorGenerado.id)
    const objetivos = [
      ...new Map(
        inicial.aplicaciones.map((a) => {
          const tipo: TipoFacturaCobranza = a.facturaExportacionId != null ? 'EXPORTACION' : 'NACIONAL'
          const id = (a.facturaExportacionId ?? a.facturaNacionalId)!
          return [`${tipo}:${id}`, { tipo, id }] as const
        }),
      ).values(),
    ].sort((a, b) => (a.tipo === b.tipo ? a.id - b.id : a.tipo.localeCompare(b.tipo)))
    for (const o of objetivos) await lockFactura(tx, o.tipo, o.id)

    // Re-lectura bajo locks.
    const pago = await leerPago()
    if (!pago) throw new ValidationError('El pago no existe o ya fue eliminado')
    const saldo = pago.saldoAFavorGenerado
    if (saldo && saldo.eliminadoEn == null) {
      if (saldo._count.aplicaciones > 0 || Math.abs(Number(saldo.montoDisponible) - Number(saldo.montoOriginal)) > EPSILON) {
        throw new ValidationError(
          `El saldo a favor que generó el pago ${pago.codigo} ya se aplicó a facturas: no se puede eliminar el pago`,
        )
      }
    }

    const hoy = inicioDeHoy()
    for (const o of objetivos) {
      const factura =
        o.tipo === 'EXPORTACION'
          ? await tx.facturaExportacion.findFirst({ where: { id: o.id }, select: { codigo: true, estado: true, eliminadoEn: true } })
          : await tx.facturaNacional.findFirst({ where: { id: o.id }, select: { codigo: true, estado: true, eliminadoEn: true } })
      if (!factura) throw new ValidationError(`La factura #${o.id} del pago no existe`)
      if (factura.estado === 'ANULADA' || factura.eliminadoEn != null) {
        throw new ValidationError(
          `El pago ${pago.codigo} está aplicado a la factura ${factura.codigo}, que fue anulada: ese monto ya quedó como saldo a favor del cliente. No se puede eliminar el pago`,
        )
      }
    }

    // Revierte lo abonado por cuota.
    const porCuota = new Map<string, number>()
    for (const a of pago.aplicaciones) {
      for (const d of a.detalleCuotas) {
        const clave = d.facturaExportacionCuotaId != null ? `EXPORTACION:${d.facturaExportacionCuotaId}` : `NACIONAL:${d.facturaNacionalCuotaId}`
        porCuota.set(clave, round2((porCuota.get(clave) ?? 0) + Number(d.monto)))
      }
    }
    for (const [clave, monto] of porCuota) {
      const [tipo, idTxt] = clave.split(':')
      const id = Number(idTxt)
      const c =
        tipo === 'EXPORTACION'
          ? await tx.facturaExportacionCuota.findFirst({ where: { id }, select: { montoCuota: true, montoPagado: true, saldoPendiente: true, fechaVencimiento: true } })
          : await tx.facturaNacionalCuota.findFirst({ where: { id }, select: { montoCuota: true, montoPagado: true, saldoPendiente: true, fechaVencimiento: true } })
      if (!c) throw new ValidationError('Una cuota del pago ya no existe — contacta a soporte')
      const nuevoPagado = round2(Number(c.montoPagado) - monto)
      const nuevoSaldo = round2(Number(c.saldoPendiente) + monto)
      if (nuevoPagado < -EPSILON || nuevoSaldo > Number(c.montoCuota) + EPSILON) {
        throw new ValidationError(`Los montos de una cuota del pago ${pago.codigo} no cuadran (pagado/saldo) — contacta a soporte`)
      }
      const data = {
        montoPagado: Math.max(0, nuevoPagado),
        saldoPendiente: Math.min(Number(c.montoCuota), nuevoSaldo),
        estado: derivarEstadoCuota(Number(c.montoCuota), Math.min(Number(c.montoCuota), nuevoSaldo), c.fechaVencimiento, hoy),
      }
      if (tipo === 'EXPORTACION') await tx.facturaExportacionCuota.update({ where: { id }, data })
      else await tx.facturaNacionalCuota.update({ where: { id }, data })
    }
    for (const o of objetivos) await actualizarEstadoCobranzaFactura(tx, await cargarFacturaCartera(tx, o.tipo, o.id))

    const ahora = new Date()
    if (saldo && saldo.eliminadoEn == null) {
      await tx.saldoAFavorCliente.update({ where: { id: saldo.id }, data: { eliminadoEn: ahora, eliminadoPor: userId } })
    }
    await tx.pago.update({ where: { id: pago.id }, data: { eliminadoEn: ahora, eliminadoPor: userId } })
    return { id: pago.id, codigo: pago.codigo, facturasReabiertas: objetivos.length }
  })
}

// ─── Eliminar un saldo a favor (2026-12-14) ───────────────────────────────────
// Soft delete del saldo a favor y de su Pago de origen, solo si NADA se usó:
// el pago no se aplicó a ninguna factura (fue íntegro a saldo a favor) y el
// saldo no tiene aplicaciones (disponible = original). Así ninguna cuota ni
// estado de cobranza cambia. Bajo el lock del saldo (mismo que aplicar), para
// no eliminar un saldo que otra transacción está aplicando.
export async function eliminarSaldoAFavorTransaccional(saldoId: number, userId: string) {
  return prisma.$transaction(async (tx) => {
    await lockSaldo(tx, saldoId)
    const saldo = await tx.saldoAFavorCliente.findFirst({
      where: { id: saldoId, eliminadoEn: null },
      select: {
        id: true,
        montoOriginal: true,
        montoDisponible: true,
        notaCreditoOrigenId: true,
        _count: { select: { aplicaciones: true } },
        pagoOrigen: { select: { id: true, codigo: true, eliminadoEn: true, _count: { select: { aplicaciones: true } } } },
      },
    })
    if (!saldo) throw new ValidationError('El saldo a favor no existe o ya fue eliminado')
    // CB17: el saldo liberado por la anulación de una factura es plata del
    // cliente ya pagada — no se elimina, se aplica a otra factura.
    if (saldo.notaCreditoOrigenId != null) {
      throw new ValidationError('Este saldo a favor viene de lo pagado a una factura anulada con Nota de Crédito: no se puede eliminar, aplícalo a otra factura')
    }
    if (saldo._count.aplicaciones > 0 || Math.abs(Number(saldo.montoDisponible) - Number(saldo.montoOriginal)) > EPSILON) {
      throw new ValidationError('El saldo a favor ya se aplicó (total o parcialmente) a facturas: no se puede eliminar')
    }
    if (saldo.pagoOrigen && saldo.pagoOrigen._count.aplicaciones > 0) {
      throw new ValidationError(
        `El pago ${saldo.pagoOrigen.codigo} también se aplicó a facturas: solo se puede eliminar un pago que quedó completo como saldo a favor`,
      )
    }
    const ahora = new Date()
    await tx.saldoAFavorCliente.update({ where: { id: saldo.id }, data: { eliminadoEn: ahora, eliminadoPor: userId } })
    if (saldo.pagoOrigen && saldo.pagoOrigen.eliminadoEn == null) {
      await tx.pago.update({ where: { id: saldo.pagoOrigen.id }, data: { eliminadoEn: ahora, eliminadoPor: userId } })
    }
    return { id: saldo.id, pagoId: saldo.pagoOrigen?.id ?? null }
  })
}

// Saldos a favor disponibles de todos los clientes (columna Anticipos de la
// cartera, 2026-12-14). Temporada del selector superior, como la cartera.
export async function getCarteraSaldosRaw() {
  const filas = await prisma.saldoAFavorCliente.findMany({
    where: { eliminadoEn: null, montoDisponible: { gt: 0 }, ...filtroTemporadaActiva() },
    select: {
      clienteId: true,
      cliente: { select: { id: true, codigo: true, descripcion: true, razonSocial: true, tipos: true } },
      moneda: { select: { codigo: true } },
      montoDisponible: true,
    },
  })
  return filas.map((f) => ({ clienteId: f.clienteId, cliente: f.cliente, monedaCodigo: f.moneda.codigo, monto: Number(f.montoDisponible) }))
}

// ─── Lecturas de pagos / saldo a favor ────────────────────────────────────────
const pagoInclude = {
  cliente: { select: { id: true, codigo: true, descripcion: true, razonSocial: true } },
  moneda: { select: { id: true, codigo: true, descripcion: true } },
  aplicaciones: {
    select: {
      id: true,
      montoAplicado: true,
      tipoCambioAplicado: true,
      facturaExportacionId: true,
      facturaExportacion: { select: { codigo: true } },
      facturaNacionalId: true,
      facturaNacional: { select: { codigo: true } },
    },
  },
  saldoAFavorGenerado: { select: { id: true, montoOriginal: true, montoDisponible: true } },
} satisfies Prisma.PagoInclude

async function getPagoByIdTx(tx: Tx, id: number) {
  return tx.pago.findFirst({ where: { id }, include: pagoInclude })
}

export async function getPagoById(id: number) {
  return prisma.pago.findFirst({ where: { id, eliminadoEn: null }, include: pagoInclude })
}

export async function listPagos(filters: PagosListFilters) {
  const { page, limit } = filters
  const where: Prisma.PagoWhereInput = {
    eliminadoEn: null,
    // Temporada del selector superior (2026-11-16).
    ...filtroTemporadaActiva(),
    ...(filters.clienteId ? { clienteId: filters.clienteId } : {}),
    ...(filters.desde || filters.hasta
      ? {
          fecha: {
            ...(filters.desde ? { gte: new Date(filters.desde) } : {}),
            ...(filters.hasta ? { lte: new Date(`${filters.hasta}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
  }
  const [data, total] = await Promise.all([
    prisma.pago.findMany({ where, include: pagoInclude, orderBy: { id: 'desc' }, skip: (page - 1) * limit, take: limit }),
    prisma.pago.count({ where }),
  ])
  return { data, meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) } }
}

// ─── Ciclo 3: barrido diario de vencimientos (CB14/CB15) ──────────────────────
// Empresas activas para iterar el barrido (Empresa NO es modelo tenant: se lee
// sin contexto de empresa, devuelve todas).
export async function getEmpresasActivas() {
  return prisma.empresa.findMany({ where: { activo: true, eliminadoEn: null }, select: { id: true } })
}

const EMBARQUE_FECHAS_SELECT = {
  reservaManual: true,
  fechaZarpeManual: true,
  fechaArribo: true,
  fechaEnvioDocumentos: true,
  solicitudReserva: { select: { fechaZarpe: true } },
} as const

type EmbarqueFechas = {
  reservaManual: boolean
  fechaZarpeManual: Date | null
  fechaArribo: Date | null
  fechaEnvioDocumentos: Date | null
  solicitudReserva: { fechaZarpe: Date | null } | null
} | null

// Fechas base para los vencimientos (CB6): FACTURA = fecha del documento;
// ZARPE/ARRIBO/ENVIO_DOCUMENTOS del Embarque (si lo hay; envío de documentos
// desde 2026-11-13); PROFORMA = fecha de la Proforma de exportación (2026-12-17; la Nacional no la usa).
function fechasBase(fechaDocumento: Date | null, fechaEmision: Date | null, emb: EmbarqueFechas, fechaProforma: Date | null): FechasBase {
  const zarpe = emb ? (emb.reservaManual ? emb.fechaZarpeManual : emb.solicitudReserva?.fechaZarpe ?? null) : null
  // Sin fecha de envío de documentos cargada → ETD + 7 días (2026-12-15).
  return { FACTURA: fechaDocumento ?? fechaEmision ?? null, ZARPE: zarpe, ARRIBO: emb?.fechaArribo ?? null, ENVIO_DOCUMENTOS: fechaEnvioDocumentosEfectiva(emb?.fechaEnvioDocumentos, zarpe), PROFORMA: fechaProforma }
}

// Refresca UNA factura bajo su advisory lock (serializa con los pagos, FAS-COB-
// PAG-R1-001): recalcula vencimientos desde las fechas base actuales (CB6/D7),
// re-deriva el estado de cada cuota (CB14) y el estadoCobranza (CB15). Devuelve
// cuántas cuotas cambiaron y si cambió el estado de la factura.
async function refrescarFacturaCartera(tipo: TipoFacturaCobranza, facturaId: number, fechas: FechasBase, hoy: Date) {
  return prisma.$transaction(async (tx) => {
    await lockFactura(tx, tipo, facturaId)
    const cuotas =
      tipo === 'EXPORTACION'
        ? await tx.facturaExportacionCuota.findMany({ where: { facturaExportacionId: facturaId }, select: cuotaSelect, orderBy: { numeroCuota: 'asc' } })
        : await tx.facturaNacionalCuota.findMany({ where: { facturaNacionalId: facturaId }, select: cuotaSelect, orderBy: { numeroCuota: 'asc' } })

    const plan = planRefresco(
      cuotas.map((c) => ({
        id: c.id,
        fechaReferencia: c.fechaReferencia,
        plazoDias: c.plazoDias,
        montoCuota: Number(c.montoCuota),
        saldoPendiente: Number(c.saldoPendiente),
        fechaVencimiento: c.fechaVencimiento,
        estado: c.estado,
      })),
      fechas,
      hoy,
    )

    for (const u of plan.cuotaUpdates) {
      if (tipo === 'EXPORTACION') {
        await tx.facturaExportacionCuota.update({ where: { id: u.id }, data: { fechaVencimiento: u.fechaVencimiento, estado: u.estado } })
      } else {
        await tx.facturaNacionalCuota.update({ where: { id: u.id }, data: { fechaVencimiento: u.fechaVencimiento, estado: u.estado } })
      }
    }

    let facturaCambio = 0
    if (tipo === 'EXPORTACION') {
      const upd = await tx.facturaExportacion.updateMany({ where: { id: facturaId, estadoCobranza: { not: plan.estadoCobranza } }, data: { estadoCobranza: plan.estadoCobranza } })
      facturaCambio = upd.count
    } else {
      const upd = await tx.facturaNacional.updateMany({ where: { id: facturaId, estadoCobranza: { not: plan.estadoCobranza } }, data: { estadoCobranza: plan.estadoCobranza } })
      facturaCambio = upd.count
    }
    return { cuotas: plan.cuotaUpdates.length, factura: facturaCambio }
  })
}

// Refresca la cartera activa de la EMPRESA ACTIVA en contexto (Ciclo 3): recorre
// sus facturas con estadoCobranza activo (PENDIENTE/PARCIAL/VENCIDA) y refresca
// cada una bajo su lock. Las SIN_CUOTAS y PAGADA se omiten (nada que hacer).
export async function refrescarCarteraEmpresaActual(hoy: Date) {
  if (getEmpresaIdActual() == null) throw new ValidationError('El barrido de vencimientos requiere una empresa en contexto')

  const [exp, nac] = await Promise.all([
    prisma.facturaExportacion.findMany({
      where: { eliminadoEn: null, estadoCobranza: { in: ESTADOS_CARTERA_ACTIVOS } },
      select: { id: true, fechaDocumento: true, fechaEmision: true, embarque: { select: EMBARQUE_FECHAS_SELECT }, proforma: { select: { fechaDocumento: true, fechaEmision: true } } },
    }),
    prisma.facturaNacional.findMany({
      where: { eliminadoEn: null, estadoCobranza: { in: ESTADOS_CARTERA_ACTIVOS } },
      select: { id: true, fechaDocumento: true, fechaEmision: true, embarque: { select: EMBARQUE_FECHAS_SELECT } },
    }),
  ])

  const totales = { facturas: 0, cuotas: 0 }
  for (const f of exp) {
    const r = await refrescarFacturaCartera('EXPORTACION', f.id, fechasBase(f.fechaDocumento, f.fechaEmision, f.embarque, f.proforma.fechaDocumento ?? f.proforma.fechaEmision), hoy)
    totales.facturas += r.factura
    totales.cuotas += r.cuotas
  }
  for (const f of nac) {
    const r = await refrescarFacturaCartera('NACIONAL', f.id, fechasBase(f.fechaDocumento, f.fechaEmision, f.embarque, null), hoy) // PROFORMA: solo exportación
    totales.facturas += r.factura
    totales.cuotas += r.cuotas
  }
  return totales
}

export async function getSaldosAFavorCliente(clienteId: number) {
  return prisma.saldoAFavorCliente.findMany({
    // Temporada del selector superior (2026-11-16).
    where: { clienteId, eliminadoEn: null, montoDisponible: { gt: 0 }, ...filtroTemporadaActiva() },
    select: {
      id: true,
      montoOriginal: true,
      montoDisponible: true,
      fecha: true,
      moneda: { select: { id: true, codigo: true, descripcion: true } },
      pagoOrigen: { select: { id: true, codigo: true } },
      // Saldo liberado por la anulación de una factura con NC (CB17).
      notaCreditoOrigen: {
        select: { id: true, codigo: true, facturaExportacion: { select: { codigo: true } }, facturaNacional: { select: { codigo: true } } },
      },
    },
    orderBy: { id: 'desc' },
  })
}

import type { TipoEntidad } from '@/features/entidades/types'
// Tipos del módulo Cobranza / Pagos (Ciclo 2, Docs/cobranza.md).

export type TipoFacturaCobranza = 'EXPORTACION' | 'NACIONAL'
export type MedioPago = 'TRANSFERENCIA' | 'CHEQUE' | 'EFECTIVO' | 'OTRO'
export type EstadoCobranza = 'SIN_CUOTAS' | 'PENDIENTE' | 'PARCIAL' | 'PAGADA' | 'VENCIDA'
export type EstadoCuota = 'PENDIENTE' | 'PARCIAL' | 'PAGADA' | 'VENCIDA'

export interface MonedaRef {
  id: number
  codigo: string
  descripcion?: string
}

export interface CuotaCartera {
  id: number
  numeroCuota: number
  montoCuota: string
  saldoPendiente: string
  montoPagado: string
  fechaVencimiento: string | null
  estado: EstadoCuota
  // Fecha Estimada de Pago (2026-12-24): la fijada a mano o vencimiento + días de la empresa.
  fechaEstimadaPago: string | null
  fechaEstimadaPagoManual: boolean
}

export interface DocumentoPendiente {
  tipoFactura: TipoFacturaCobranza
  id: number
  codigo: string
  // Folio SII (si está timbrada) y N° de la Proforma de origen (2026-12-14).
  folio: number | null
  tipoDte: number
  proformaCodigo: string | null
  moneda: MonedaRef
  montoTotal: string
  estadoCobranza: EstadoCobranza | null
  fechaEmision: string | null
  saldoPendiente: number
  cuotas: CuotaCartera[]
}

export interface SaldoAFavor {
  id: number
  montoOriginal: string
  montoDisponible: string
  fecha: string
  moneda: MonedaRef
  pagoOrigen: { id: number; codigo: string } | null
  // Saldo liberado por la anulación de una factura con NC (CB17, 2026-12-30).
  notaCreditoOrigen: {
    id: number
    codigo: string
    facturaExportacion: { codigo: string } | null
    facturaNacional: { codigo: string } | null
  } | null
}

export interface PagoAplicacionRef {
  id: number
  montoAplicado: string
  tipoCambioAplicado: string
  facturaExportacionId: number | null
  facturaExportacion: { codigo: string } | null
  facturaNacionalId: number | null
  facturaNacional: { codigo: string } | null
}

export interface Pago {
  id: number
  codigo: string
  fecha: string
  monto: string
  medioPago: MedioPago
  referencia: string | null
  observacion: string | null
  cliente: { id: number; codigo: string; descripcion: string; razonSocial: string | null }
  moneda: MonedaRef
  aplicaciones: PagoAplicacionRef[]
  saldoAFavorGenerado: { id: number; montoOriginal: string; montoDisponible: string } | null
}

export interface PagosListResponse {
  data: Pago[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

// Payload de POST /pagos.
export interface PagoAplicacionInput {
  tipoFactura: TipoFacturaCobranza
  facturaId: number
  montoAplicado: number
  tipoCambio: number
}

export interface CrearPagoInput {
  clienteId: number
  fecha: string
  monto: number
  monedaId: number
  medioPago: MedioPago
  referencia?: string | null
  observacion?: string | null
  aplicaciones: PagoAplicacionInput[]
}

export interface AplicarSaldoInput {
  tipoFactura: TipoFacturaCobranza
  facturaId: number
  monto: number
}

export interface ClienteOption {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string | null
  tipos: TipoEntidad[]
}

// ─── Cartera por cliente (landing de Pagos, montos en USD) ────────────────────
export type EstadoDeuda = 'AL_DIA' | 'PENDIENTE' | 'VENCIDA'

export interface CarteraClienteRow {
  clienteId: number
  cliente: { id: number; codigo: string; descripcion: string; razonSocial: string; tipos: TipoEntidad[] }
  facturado: number
  pagado: number
  pendiente: number
  vencido: number
  // Saldo a favor disponible del cliente (anticipos), en USD (2026-12-14).
  anticipos: number
  estado: EstadoDeuda
}

export interface CarteraResumenResponse {
  data: CarteraClienteRow[]
  moneda: string // 'USD'
  tipoCambioUsd: number
  fechaTipoCambio: string
  monedasSinTipoCambio: string[]
}

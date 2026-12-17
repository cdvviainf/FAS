import type { TipoDteProforma } from '@/lib/tipo-documento-proforma'
export interface MantenedorRef {
  id: number
  codigo: string
  descripcion: string
}

export interface EntidadRef {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string
}

export type EstadoProformaMaterial = 'BORRADOR' | 'ENVIADA_VALIDACION' | 'FACTURADA' | 'ANULADA'

export const ESTADO_PROFORMA_MATERIAL_LABELS: Record<EstadoProformaMaterial, string> = {
  BORRADOR: 'Borrador',
  ENVIADA_VALIDACION: 'Enviada a Validación',
  FACTURADA: 'Facturada',
  ANULADA: 'Anulada',
}

export interface CondicionPagoRef {
  id: number
  codigo: string
  descripcion: string
}

export type FechaReferenciaPago = 'FACTURA' | 'ZARPE' | 'ENVIO_DOCUMENTOS' | 'ARRIBO' | 'PROFORMA'

export interface ProformaMaterialCuotaPagoItem {
  id: number
  fechaReferencia: FechaReferenciaPago
  plazoDias: number
  porcentaje: string | null
  descripcion: string | null
}

export interface ProformaMaterialLineaItem {
  id: number
  articuloId: number
  articulo: MantenedorRef & { unidad: MantenedorRef }
  cantidad: string
  precioUnitario: string
  monto: string
}

export interface ProformaMaterialMovimientoRef {
  id: number
  fechaMovimiento: string
  guiaReferencia: string | null
  bodegaOrigen: MantenedorRef | null
  tipoMovimiento: MantenedorRef
}

export interface ProformaMaterialListItem {
  id: number
  numero: string
  estado: EstadoProformaMaterial
  entidadId: number
  entidad: EntidadRef
  moneda: MantenedorRef
  movimiento: { id: number; fechaMovimiento: string }
  creadoEn: string
}

export interface ProformaMaterialDetalle extends Omit<ProformaMaterialListItem, 'movimiento'> {
  movimientoId: number
  movimiento: ProformaMaterialMovimientoRef
  monedaId: number
  formaPagoId: number | null
  formaPago: MantenedorRef | null
  condicionPagoId: number | null
  condicionPago: CondicionPagoRef | null
  // Tipo de cambio CLP por 1 unidad (2026-11-09) — null si la moneda es CLP.
  tipoCambio: string | null
  // 33 Factura Nacional / 34 Factura Exenta (2026-11-09).
  tipoDte: TipoDteProforma
  observaciones: string | null
  lineas: ProformaMaterialLineaItem[]
  cuotasPago: ProformaMaterialCuotaPagoItem[]
  creadoEn: string
  creadoPor: string
}

export interface ProformaMaterialListResponse {
  data: ProformaMaterialListItem[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

export interface ProformaMaterialCreateInput {
  movimientoId: number
  formaPagoId?: number | null
  condicionPagoId?: number | null
  monedaId: number
  tipoCambio?: number | null
  tipoDte?: TipoDteProforma
  observaciones?: string | null
}

export type ProformaMaterialUpdateInput = Partial<Omit<ProformaMaterialCreateInput, 'movimientoId'>>

export interface ProformaMaterialLineaUpdateInput {
  precioUnitario: number
}

export interface ProformaMaterialListFilters {
  page?: number
  limit?: number
  entidadId?: number
  estado?: EstadoProformaMaterial
}

// Landing movimiento-céntrico: Movimiento que requiere proforma + estado de su
// proforma (null = pendiente de emitir).
export interface MovimientoRequiereProforma {
  id: number
  fechaMovimiento: string
  guiaReferencia: string | null
  entidad: { id: number; codigo: string; descripcion: string; razonSocial: string } | null
  bodegaOrigen: { id: number; codigo: string; descripcion: string } | null
  tipoMovimiento: { id: number; codigo: string; descripcion: string }
  proforma: { id: number; numero: string; estado: EstadoProformaMaterial } | null
}

export interface MovimientosRequierenProformaResponse {
  data: MovimientoRequiereProforma[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

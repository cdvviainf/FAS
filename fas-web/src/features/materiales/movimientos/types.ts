import type { TipoEntidad } from '@/features/entidades/types'

export type EstadoMovimiento = 'BORRADOR' | 'CONFIRMADO'

export const ESTADO_MOVIMIENTO_LABELS: Record<EstadoMovimiento, string> = {
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
}

// Estado del DTE (Guía de Despacho electrónica, tipo 52) de un Movimiento —
// Fase 1: solo llega hasta TEMPORAL_CREADO (ver DocumentoDte en fas-api).
export type EstadoDocumentoDte = 'PENDIENTE' | 'EMITIENDO' | 'TEMPORAL_CREADO' | 'ERROR'

export interface GuiaDespachoDte {
  id: number
  estado: EstadoDocumentoDte
  libredteCodigoTemporal: string | null
  errorMensaje: string | null
}

export interface MovimientoDetalleItem {
  id: number
  articuloId: number
  articulo: { id: number; codigo: string; descripcion: string }
  cantidad: string
  precioUnitario: string | null
}

export interface Movimiento {
  id: number
  estado: EstadoMovimiento
  tipoMovimientoId: number
  tipoMovimiento: {
    id: number; codigo: string; descripcion: string; clase: string
    emiteDTE: boolean; requierePrecio: boolean; entidadRelacionada: TipoEntidad | null
    requiereOC: boolean
  }
  entidadId: number | null
  entidad: { id: number; codigo: string; descripcion: string; razonSocial: string } | null
  // Vincula el ingreso a stock con la Orden de Compra de Materiales que lo
  // autoriza (materiales.md R22) — solo aplica a movimientos clase ENTRADA.
  ordenCompraMaterialId: number | null
  ordenCompraMaterial: { id: number; numero: string; estado: string; entidadProveedorId: number } | null
  // R23: si este movimiento ES el reverso de otro (generado por "Anular
  // recepción"), apunta al original — siempre null para movimientos normales.
  movimientoInversoDeId: number | null
  // R23: si esta recepción YA fue anulada, apunta al movimiento de reverso
  // generado — null si aún no se ha anulado (o si no aplica).
  movimientoReverso: { id: number } | null
  fechaRegistro: string
  fechaMovimiento: string
  bodegaOrigenId: number | null
  bodegaOrigen: { id: number; codigo: string; descripcion: string } | null
  bodegaDestinoId: number | null
  bodegaDestino: { id: number; codigo: string; descripcion: string } | null
  guiaReferencia: string | null
  observacion: string | null
  transporteEntidadId: number | null
  transporteEntidad: { id: number; codigo: string; descripcion: string; razonSocial: string } | null
  choferRut: string | null
  choferNombre: string | null
  placaCamion: string | null
  placaRemolque: string | null
  horaSalida: string | null
  horaEstimadaLlegada: string | null
  detalle: MovimientoDetalleItem[]
  usuarioId: string
  creadoEn: string
}

// Cabecera únicamente — el tipo de movimiento queda fijo tras crear (ver
// movimientos.types.ts en fas-api); si se eligió mal, se elimina el borrador
// y se crea uno nuevo.
export interface MovimientoCreateInput {
  tipoMovimientoId: number
  fechaMovimiento: string
}

export interface MovimientoUpdateInput {
  entidadId?: number | null
  // Solo aplicable a movimientos clase ENTRADA — vincula el ingreso a stock
  // con la Orden de Compra de Materiales que lo autoriza (materiales.md R22).
  ordenCompraMaterialId?: number | null
  fechaMovimiento?: string
  bodegaOrigenId?: number | null
  bodegaDestinoId?: number | null
  guiaReferencia?: string | null
  observacion?: string | null
  transporteEntidadId?: number | null
  choferRut?: string | null
  choferNombre?: string | null
  placaCamion?: string | null
  placaRemolque?: string | null
  horaSalida?: string | null
  horaEstimadaLlegada?: string | null
}

export interface MovimientoDetalleInput {
  articuloId: number
  cantidad: number
  precioUnitario?: number | null
}

// OC de Materiales para recepcionar (2026-12-01, R22 — parciales + tolerancia).
export interface OcRecepcionOpcion {
  id: number
  numero: string
  fecha: string
  entidadProveedorId: number
  entidadProveedor: { id: number; codigo: string; descripcion: string; razonSocial: string | null }
}

export interface OcRecepcionArticulo {
  articuloId: number
  articulo: { id: number; codigo: string; descripcion: string; unidad: { id: number; codigo: string; descripcion: string } | null } | null
  cantidadOc: string
  recibido: string
  pendiente: string
  maximoRecibible: string
  precioUnitario: string
}

export interface OcRecepcionDetalle {
  id: number
  numero: string
  estado: string
  entidadProveedorId: number
  entidadProveedor: { id: number; codigo: string; descripcion: string; razonSocial: string | null }
  toleranciaPct: string
  articulos: OcRecepcionArticulo[]
}

export interface MovimientoListResponse {
  data: Movimiento[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

// Error de una fila al importar líneas desde Excel (espejo de ErrorFila del
// motor de carga masiva del backend).
export interface ErrorImportacionFila {
  hoja: string
  fila: number
  columna?: string
  codigo: string
  mensaje: string
}

export interface ImportacionDetalleResultado {
  importadas: number
  total: number
  errores: ErrorImportacionFila[]
}

export interface MovimientoListFilters {
  tipoMovimientoId?: number
  estado?: EstadoMovimiento
  fechaDesde?: string
  fechaHasta?: string
  bodegaId?: number
  // R25: solo Movimiento CONFIRMADO, clase SALIDA, tipoMovimiento.generaProforma
  // = true, sin Proforma de Venta vigente — candidatos para crear una.
  elegibleProforma?: boolean
  page?: number
  limit?: number
}

// Movimiento CONFIRMADO (2026-12-15): PATCH /movimientos/:id/cabecera.
export interface MovimientoCabeceraConfirmadoInput {
  fechaMovimiento?: string
  guiaReferencia?: string | null
  observacion?: string | null
}

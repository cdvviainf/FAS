export interface MantenedorRef {
  id: number
  codigo: string
  descripcion: string
}

export interface CondicionPagoRef {
  id: number
  codigo: string
  descripcion: string
}

export type FechaReferenciaPago = 'FACTURA' | 'ZARPE' | 'ENVIO_DOCUMENTOS' | 'ARRIBO' | 'PROFORMA'
export type TipoValorCuota = 'PORCENTAJE' | 'MONTO_UNITARIO'

// Snapshot inmutable de las cuotas de la Forma de Pago al momento de guardar
// el Cierre Comercial (ver Docs/ventas.md R12) — no cambia si se edita la
// CondicionPago después. `montoCalculado` (cuotas MONTO_UNITARIO) sí se
// recalcula cada vez que se agrega un detalle nuevo, para reflejar la fruta
// comprometida real.
export interface NotaVentaCuotaPagoRef {
  id: number
  fechaReferencia: FechaReferenciaPago
  plazoDias: number
  tipoValor: TipoValorCuota
  porcentaje: string | null
  valorUnitario: string | null
  monedaId: number | null
  moneda: MantenedorRef | null
  unidadId: number | null
  unidad: MantenedorRef | null
  montoCalculado: string | null
  descripcion: string | null
}

export interface NotaVentaDetalleItem {
  id: number
  notaVentaId: number
  fechaCompromiso: string
  especieId: number
  especie: MantenedorRef
  // Varias variedades (2026-12-14): lista, o variedadesTodas = "Todas".
  variedadesTodas: boolean
  variedades: { variedadId: number; variedad: MantenedorRef }[]
  articuloId: number
  articulo: MantenedorRef & { descripcionComercial?: string | null; etiqueta: MantenedorRef | null; kgNetoEnvase: string | null; kgBrutoEnvase: string | null }
  // Etiqueta (Marca) de la línea, resuelta en el backend (FIJA/DINÁMICA).
  etiquetaId: number | null
  etiqueta: MantenedorRef | null
  categoriaId: number | null
  categoria: MantenedorRef | null
  tipoPalletId: number | null
  tipoPallet: MantenedorRef | null
  cantidadPallets: number
  cajasPorPallet: number
  cajas: number
  precio: string
  calibres: { calibre: MantenedorRef & { orden?: number } }[]
  // Calidad / Condición "hasta" de la línea (2026-11-09, antes en el
  // encabezado): admite todo lo de orden <= al elegido. null = sin restricción.
  notaCalidadHastaId: number | null
  notaCalidadHasta: (MantenedorRef & { orden: number }) | null
  notaCondicionHastaId: number | null
  notaCondicionHasta: (MantenedorRef & { orden: number }) | null
  // Presentación de calibres en el PDF (sin efecto funcional).
  calibreModo: CalibreModo
}

export type CalibreModo = 'ESPECIFICOS' | 'RANGO'

export type EstadoOcCierre = 'PENDIENTE' | 'COMPLETA'

export const ESTADO_OC_CIERRE_LABELS: Record<EstadoOcCierre, string> = {
  PENDIENTE: 'Pendiente',
  COMPLETA: 'Completa',
}

export interface NotaVentaListItem {
  id: number
  // Soft delete (2026-12-10): el listado muestra los Cierres eliminados (solo vista).
  eliminadoEn?: string | null
  folio: number
  fecha: string
  temporadaId: number | null
  clienteId: number
  cliente: { id: number; codigo: string; descripcion: string; razonSocial: string }
  mercado: MantenedorRef
  moneda: MantenedorRef
  // Tipo de Venta (columna "Venta" del listado, 2026-12-28).
  tipoVenta: 'EXPORTACION' | 'NACIONAL'
  // Bloqueo del Cierre (2026-09-28): cerrado = solo lectura hasta reabrir.
  cerradoEn: string | null
  cerradoPor: string | null
  // Creador y si el usuario actual puede editar el Cierre (2026-11-09).
  creadoPorNombre?: string | null
  puedeEditar?: boolean
  // Especies distintas de las líneas (solo el listado, 2026-12-09).
  especies?: { id: number; descripcion: string }[]
}

// Solo el listado trae este campo calculado (2026-08-23) — el GET de un
// Cierre individual no lo agrega, por eso vive aparte de NotaVentaListItem
// en vez de heredarlo NotaVentaDetalle. PENDIENTE si queda alguna caja sin
// comprometer por una OC vigente (o el Cierre no tiene líneas todavía);
// COMPLETA si toda la fruta ya está cubierta. Ver compras.md §4.3.
// Resumen de Solicitud de Reserva (ventas.md §4.3, 2026-09-05) para la
// columna "Estado Reserva" — un Cierre puede tener más de un Embarque (R7),
// por eso es un conteo por estado en vez de un único valor.
export interface ResumenReservaCierre {
  totalEmbarques: number
  pendientes: number
  solicitadas: number
  confirmadas: number
}

export interface NotaVentaListItemConEstadoOc extends NotaVentaListItem {
  estadoOc: EstadoOcCierre
  resumenReserva: ResumenReservaCierre
}

export interface NotaVentaDetalle extends NotaVentaListItem {
  exportadorId: number | null
  exportador: { id: number; codigo: string; descripcion: string; razonSocial: string } | null
  responsableVentaId: string | null
  responsableVenta: { id: string; nombre: string; email: string } | null
  compradorContactoId: number | null
  compradorContacto: { id: number; nombre: string; email: string | null; telefono: string | null; whatsapp: string | null } | null
  notifyId: number | null
  notify: { id: number; codigo: string; descripcion: string; razonSocial: string } | null
  consignatarioId: number | null
  consignatario: { id: number; codigo: string; descripcion: string; razonSocial: string } | null
  tipoEmbarqueId: number
  tipoEmbarque: MantenedorRef
  mercadoId: number
  paisDestinoId: number
  paisDestino: MantenedorRef
  puertoDestinoId: number | null
  puertoDestino: MantenedorRef | null
  direccionId: number | null
  direccion: { id: number; codigo: string; direccion: string } | null
  direccionDetalle: string | null
  monedaId: number
  modalidadVentaId: number | null
  modalidadVenta: MantenedorRef | null
  clausulaVentaId: number | null
  clausulaVenta: MantenedorRef | null
  tipoFleteId: number | null
  tipoFlete: MantenedorRef | null
  tipoBlId: number | null
  tipoBl: MantenedorRef | null
  condicionPagoId: number | null
  formaPagoId?: number | null
  condicionPago: CondicionPagoRef | null
  cuotasPago: NotaVentaCuotaPagoRef[]
  observaciones: string | null
  contratoNaviero: 'AGROSAN_AGL' | 'CLIENTE'
  detalles: NotaVentaDetalleItem[]
  // Edición restringida al creador (2026-11-09), calculado por el backend para
  // el usuario actual.
  creadoPor: string
  creadoPorNombre: string | null
  puedeEditar: boolean
}

export interface NotaVentaListResponse {
  data: NotaVentaListItemConEstadoOc[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

export interface NotaVentaCreateInput {
  fecha: string
  tipoVenta?: 'EXPORTACION' | 'NACIONAL'
  clienteId: number
  exportadorId?: number | null
  responsableVentaId?: string | null
  compradorContactoId?: number | null
  notifyId?: number | null
  consignatarioId?: number | null
  tipoEmbarqueId: number
  mercadoId: number
  paisDestinoId: number
  puertoDestinoId?: number | null
  direccionId?: number | null
  monedaId: number
  modalidadVentaId?: number | null
  clausulaVentaId?: number | null
  tipoFleteId?: number | null
  tipoBlId?: number | null
  condicionPagoId?: number | null
  formaPagoId?: number | null
  observaciones?: string | null
  contratoNaviero?: 'AGROSAN_AGL' | 'CLIENTE'
}

export type NotaVentaUpdateInput = Partial<NotaVentaCreateInput>

export interface NotaVentaDetalleCreateInput {
  fechaCompromiso: string
  especieId: number
  variedadIds: number[]
  variedadesTodas: boolean
  articuloId: number
  // Opcional: FIJA la resuelve el backend; DINÁMICA debe venir elegida.
  etiquetaId?: number | null
  categoriaId?: number | null
  tipoPalletId?: number | null
  cantidadPallets: number
  cajasPorPallet: number
  cajas: number
  precio: number
  calibreIds: number[]
  calibreModo?: CalibreModo
  notaCalidadHastaId?: number | null
  notaCondicionHastaId?: number | null
}

// Factura Nacional (DTE 33 Afecta / 34 Exenta). Primera entrega: origen =
// Proforma de Materiales. Ver Docs/cobranza.md (supersesión Factura Nacional).

export type EstadoFacturaNacional = 'BORRADOR' | 'ENVIADA_SII' | 'APROBADA' | 'RECHAZADA' | 'ANULADA'
export type OrigenFacturaNacional = 'PROFORMA_MATERIAL' | 'PROFORMA_PRODUCTOR' | 'VENTA_NACIONAL'

export const ESTADO_FN_LABELS: Record<EstadoFacturaNacional, string> = {
  BORRADOR: 'Borrador',
  ENVIADA_SII: 'Enviada al SII',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  ANULADA: 'Anulada',
}

// Estado de una operación en el listado unificado: su factura, o "Sin factura".
export type EstadoOperacionNacional = 'SIN_FACTURA' | EstadoFacturaNacional
export const ESTADO_OPERACION_LABELS: Record<EstadoOperacionNacional, string> = {
  SIN_FACTURA: 'Sin factura',
  ...ESTADO_FN_LABELS,
}

// Fila del listado unificado: una operación (embarque de venta nacional o
// proforma de materiales) anotada con su Factura Nacional activa (o null).
export interface OperacionNacional {
  tipoOperacion: 'EMBARQUE' | 'PROFORMA'
  origenClase: OrigenFacturaNacional
  operacionId: number
  referencia: string
  cliente: { id: number; razonSocial: string } | null
  fecha: string | null
  factura: { id: number; codigo: string; estado: EstadoFacturaNacional; folio: number | null; tipoDte: number; montoTotal: string } | null
}

export interface OperacionesNacionalResponse {
  data: OperacionNacional[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

export interface OperacionesNacionalFilters {
  page?: number
  limit?: number
  q?: string
  origen?: OrigenFacturaNacional
  estado?: EstadoOperacionNacional
}

export const ORIGEN_FN_LABELS: Record<OrigenFacturaNacional, string> = {
  PROFORMA_MATERIAL: 'Proforma de Materiales',
  PROFORMA_PRODUCTOR: 'Proforma de Productor',
  VENTA_NACIONAL: 'Factura Fruta',
}

interface MantenedorRef {
  id: number
  codigo: string
  descripcion: string
}

export interface FacturaNacionalLinea {
  id: number
  descripcion: string
  articuloId: number | null
  articulo: MantenedorRef | null
  cantidad: string
  precioUnitario: string // CLP (convertido en VENTA_NACIONAL)
  precioUnitarioOrigen: string | null // USD (VENTA_NACIONAL)
  exento: boolean
  montoLinea: string
}

// Línea editable en el borrador (lo que se envía en el PATCH). En VENTA_NACIONAL
// `precioUnitario` es el precio de ORIGEN (USD); el backend lo convierte a CLP.
export interface FacturaNacionalLineaInput {
  descripcion: string
  articuloId?: number | null
  cantidad: number
  precioUnitario: number
  exento: boolean
}

export interface FacturaNacionalClienteRef {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string | null
  identificador: string | null
  giro: string | null
  tipos: string[]
  direcciones: { direccion: string | null; comuna: { descripcion: string } | null }[]
}

// Estado del DocumentoDte asociado (solo en el detalle) — habilita Enviar/Firmar/XML.
export interface FacturaNacionalDteEstado {
  estado: string
  folio: number | null
  tieneXml: boolean
}

export interface FacturaNacional {
  id: number
  origenClase: OrigenFacturaNacional
  proformaMaterialId: number | null
  proformaMaterial: { id: number; numero: string; estado: string } | null
  proformaProductorId: number | null
  proformaProductor: { id: number; numero: string; estado: string } | null
  embarqueId: number | null
  // Factura vigente del Embarque cuando esta está ANULADA con NC y ya se refacturó (2026-12-29).
  facturaVigenteEmbarque?: { id: number; codigo: string } | null
  embarque: { id: number; numeroInstructivo: string; notaVenta: { moneda: { codigo: string } } } | null
  tipoCambio: string | null
  fechaTipoCambio: string | null
  codigo: string
  clienteId: number
  cliente: FacturaNacionalClienteRef
  monedaId: number
  moneda: MantenedorRef & { esMonedaBase: boolean }
  condicionPagoId: number | null
  condicionPago: MantenedorRef | null
  montoNeto: string
  montoExento: string
  montoIva: string
  montoTotal: string
  idioma: string
  estado: EstadoFacturaNacional
  fechaDocumento: string | null
  fechaEmision: string | null
  observaciones: string | null
  errorMensajeSii: string | null
  tipoDte: number
  folio: number | null
  trackIdSii: string | null
  actualizadoEn: string | null
  creadoEn: string
  lineas: FacturaNacionalLinea[]
  // Notas de Crédito de anulación emitidas sobre esta factura (Ciclo 4).
  notasCredito?: NotaCreditoNacionalRef[]
  // Solo en el detalle (obtenerFactura).
  dte?: FacturaNacionalDteEstado | null
  // Resumen pre-vuelo de emisor/receptor (2026-11-07), solo en el detalle.
  validacion?: ValidacionFacturaNacional
  // Condición de pago (2026-11-11): Contado si vence el mismo día de la emisión,
  // si no Crédito. Solo en el detalle; se calcula con lo guardado.
  condicionPagoSii?: { etiqueta: 'Contado' | 'Crédito'; fechaVencimiento: string | null }
}

export interface CampoContraparteDte {
  campo: string
  etiqueta: string
  valor: string | null
}
export interface ContraparteValidacion {
  campos: CampoContraparteDte[]
  faltantes: string[]
}
export interface ValidacionFacturaNacional {
  emisor: ContraparteValidacion
  receptor: ContraparteValidacion
  faltantes: string[]
}

export interface NotaCreditoNacionalRef {
  id: number
  codigo: string
  tipoDte: number
  estado: 'BORRADOR' | 'APROBADA' | 'RECHAZADA'
  folio: number | null
}

export interface FacturaNacionalActualizarInput {
  fechaDocumento?: string | null
  observaciones?: string | null
  tipoCambio?: number | null
  fechaTipoCambio?: string | null
  lineas?: FacturaNacionalLineaInput[]
}

// Embarque de venta NACIONAL disponible para facturar (despachado, sin factura).
export interface EmbarqueFacturable {
  id: number
  numeroInstructivo: string
  despachadoEn: string | null
  notaVenta: { folio: number; cliente: { id: number; razonSocial: string | null } }
}

export interface EmbarquesFacturablesResponse {
  data: EmbarqueFacturable[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

export interface TipoCambioSugerido {
  valor: number
  fecha: string
  moneda: string
  fuente?: string | null
}

export interface FacturasNacionalListFilters {
  page?: number
  limit?: number
  estado?: EstadoFacturaNacional
  q?: string
}

export interface FacturasNacionalListResponse {
  data: FacturaNacional[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

// Proforma de Materiales disponible para facturar (ENVIADA_VALIDACION, sin
// Factura Nacional activa).
export interface ProformaFacturable {
  id: number
  numero: string
  entidad: { id: number; razonSocial: string | null }
  moneda: MantenedorRef
  _count: { lineas: number }
  creadoEn: string
}

export interface ProformasFacturablesResponse {
  data: ProformaFacturable[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

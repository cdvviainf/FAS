export type DimensionProforma = 'VARIEDAD' | 'ARTICULO' | 'CALIBRE' | 'CATEGORIA' | 'MARCA'
export type EstadoProforma = 'EMITIDA' | 'ANULADA'

export const DIMENSION_LABELS: Record<DimensionProforma, string> = {
  VARIEDAD: 'Variedad',
  ARTICULO: 'Artículo',
  CALIBRE: 'Calibre',
  CATEGORIA: 'Categoría',
  MARCA: 'Marca',
}

interface MantenedorRef {
  id: number
  codigo: string
  descripcion: string
}

// Flags de la cláusula de venta (Incoterm) que exigen Flete/Seguro.
export interface ClausulaVentaFlags {
  descripcion: string
  requiereFlete: boolean
  requiereSeguro: boolean
}

export interface ProformaLineaSugerida {
  descripcion: string
  especieId: number
  variedadId: number | null
  articuloId: number | null
  calibreId: number | null
  categoriaId: number | null
  etiquetaId: number | null
  cantidadCajas: number
  montoLinea: number
  precioUnitario: number
  // "Separar cantidades": sublínea (texto + valor unitario, misma cantidad).
  separacion?: SeparacionLinea | null
}

export interface SeparacionLinea {
  descripcion: string
  precioUnitario: number
}

export interface ProformaLineaInput {
  descripcion: string
  especieId: number
  variedadId?: number | null
  articuloId?: number | null
  calibreId?: number | null
  categoriaId?: number | null
  etiquetaId?: number | null
  cantidadCajas: number
  precioUnitario: number
  separacion?: SeparacionLinea | null
}

export interface ProformaLinea {
  id: number
  descripcion: string
  especieId: number
  variedadId: number | null
  articuloId: number | null
  calibreId: number | null
  categoriaId: number | null
  etiquetaId: number | null
  cantidadCajas: number
  precioUnitario: string
  montoLinea: string
  separacionDescripcion: string | null
  separacionPrecioUnitario: string | null
}

export interface Proforma {
  id: number
  codigo: string
  embarqueId: number
  embarque: { id: number; numeroInstructivo: string; notaVentaId?: number }
  clienteId: number
  cliente: MantenedorRef
  monedaId: number
  moneda: MantenedorRef
  condicionPagoId: number | null
  condicionPago: MantenedorRef | null
  idioma: string
  dimensionesAgrupacion: DimensionProforma[]
  montoTotal: string
  montoFlete: string | null
  montoSeguro: string | null
  fleteSumaAlPrecio: boolean
  fechaDocumento: string | null
  observaciones: string | null
  estado: EstadoProforma
  fechaEmision: string
  lineas: ProformaLinea[]
}

export interface ProformaEmitirInput {
  dimensiones: DimensionProforma[]
  idioma: string
  fechaDocumento?: string | null
  lineas: ProformaLineaInput[]
  montoFlete?: number | null
  montoSeguro?: number | null
  fleteSumaAlPrecio?: boolean
  observaciones?: string | null
}

// Respuesta del endpoint de sugerencia de líneas: incluye la cláusula de venta
// del Embarque para decidir si se piden Flete/Seguro, la nota de venta (para el
// link al Cierre Comercial) y los mantenedores sin descripción extranjera.
export interface ProformaSugerenciaResponse {
  data: ProformaLineaSugerida[]
  clausula: ClausulaVentaFlags | null
  notaVentaId: number | null
  // N° de Instructivo del Embarque — "Incluir LOTE" en Observaciones.
  numeroInstructivo: string | null
  faltantesExtranjera: string[]
}

export interface ProformasListFilters {
  page?: number
  limit?: number
  embarqueId?: number
  clienteId?: number
  estado?: EstadoProforma
  folio?: string
}

export interface ProformasListResponse {
  data: Proforma[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

// ─── Factura de Exportación (DTE 110) ────────────────────────────────────────

export type EstadoFacturaExportacion = 'BORRADOR' | 'ENVIADA_SII' | 'APROBADA' | 'RECHAZADA' | 'ANULADA'

export interface FacturaExportacionLinea {
  id: number
  descripcion: string
  especieId: number
  variedadId: number | null
  articuloId: number | null
  calibreId: number | null
  categoriaId: number | null
  etiquetaId: number | null
  cantidadCajas: number
  precioUnitario: string
  montoLinea: string
  separacionDescripcion: string | null
  separacionPrecioUnitario: string | null
}

export interface FacturaExportacionCuota {
  id: number
  numeroCuota: number
  fechaReferencia: 'FACTURA' | 'ZARPE' | 'ENVIO_DOCUMENTOS' | 'ARRIBO' | 'PROFORMA'
  plazoDias: number
  montoCuota: string
  fechaVencimiento: string | null
  estado: string
}

export interface FacturaExportacion {
  id: number
  codigo: string
  embarqueId: number
  embarque: {
    id: number
    numeroInstructivo: string
    notaVentaId?: number
    // Cláusula de Venta oficial del Embarque (2026-12-07).
    clausulaVenta: ClausulaVentaFlags | null
  }
  proformaId: number
  proforma: { id: number; codigo: string } | null
  clienteId: number
  cliente: MantenedorRef
  monedaId: number
  moneda: MantenedorRef
  condicionPagoId: number | null
  condicionPago: MantenedorRef | null
  dimensionesAgrupacion: DimensionProforma[]
  idioma: string
  fechaDocumento: string | null
  montoTotal: string
  montoFlete: string | null
  montoSeguro: string | null
  // Si true, el flete/seguro se SUMAN al precio de venta en vez de restar.
  fleteSumaAlPrecio: boolean
  // Flete/Seguro en el documento del SII: recargo o descuento global (2026-11-17).
  // Tipo de cambio (pesos por unidad de la moneda extranjera) y fecha de la
  // paridad observada. Null cuando la moneda es la base (CLP) o no se capturó.
  tipoCambio: string | null
  fechaTipoCambio: string | null
  observaciones: string | null
  estado: EstadoFacturaExportacion
  errorMensajeSii: string | null
  fechaEmision: string | null
  tipoDte: number
  folio: number | null
  trackIdSii: string | null
  lineas: FacturaExportacionLinea[]
  cuotas: FacturaExportacionCuota[]
  // Notas de Crédito de anulación emitidas sobre esta factura (Ciclo 4).
  notasCredito?: NotaCreditoRef[]
  // Estado del DocumentoDte (solo en el detalle) — habilita Enviar/Firmar/XML.
  dte?: { estado: string; folio: number | null; tieneXml: boolean } | null
  // Reclamos aprobados del embarque (solo en el detalle) con el estado de su NC.
  reclamos?: FacturaReclamoRef[]
  // Resumen pre-vuelo del bloque Aduana + transporte + pesos (solo en el detalle),
  // con los faltantes marcados. null si no se pudo resolver el embarque.
  validacion?: FacturaValidacion | null
}

// Ítem del bloque Aduana del resumen pre-vuelo. `falta` = requerido sin Código
// de Aduana (o sin selección) — el editor lo marca en rojo.
export interface FacturaAduanaItem {
  etiqueta: string
  valor: string | null
  codigoAduana: string | null
  requerido: boolean
  falta: boolean
}

// Dato del receptor (cliente extranjero) del DTE 110 — 2026-11-07.
export interface FacturaReceptorItem {
  campo: string
  etiqueta: string
  valor: string | null
  falta: boolean
}

export interface FacturaValidacion {
  bloqueAduana: FacturaAduanaItem[]
  receptor: FacturaReceptorItem[]
  transporte: {
    naviera: string | null
    nave: string | null
    booking: string | null
    contenedor: string | null
    sello: string | null
    awbBl: string | null
    dus: string | null
  }
  pesos: { pesoNeto: number | null; pesoBruto: number | null; totBultos: number }
  // Bloqueadores (igual que el gate del envío al SII). Vacío = se puede enviar.
  faltantes: string[]
}

export interface FacturaReclamoRef {
  id: number
  codigo: string
  procedencia: string
  valorConfirmado: string
  moneda: string
  notaCredito: { id: number; codigo: string; estado: string; folio: number | null } | null
  // Pendiente de emitir NC (no hay una NC aprobada para el reclamo).
  ncPendiente: boolean
}

export interface NotaCreditoRef {
  id: number
  codigo: string
  tipoDte: number
  estado: 'BORRADOR' | 'APROBADA' | 'RECHAZADA'
  folio: number | null
}

// Fila del listado embarque-céntrico (landing de Exportación).
export interface EmbarqueExportacionRow {
  id: number
  numeroInstructivo: string
  despachadoEn: string | null
  notaVenta: { clienteId: number; cliente: { id: number; razonSocial: string } } | null
  proformas: { id: number; codigo: string; estado: EstadoProforma }[]
  facturasExportacion: { id: number; codigo: string; estado: EstadoFacturaExportacion; folio: number | null }[]
}

export interface EmbarquesExportacionListResponse {
  data: EmbarqueExportacionRow[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

export interface FacturaExportacionActualizarInput {
  dimensiones: DimensionProforma[]
  lineas: ProformaLineaInput[]
  idioma?: 'ES' | 'EN'
  fechaDocumento?: string | null
  montoFlete?: number | null
  montoSeguro?: number | null
  fleteSumaAlPrecio?: boolean
  tipoCambio?: number | null
  // Fecha de la paridad observada (ISO YYYY-MM-DD) cuando viene de "Obtener";
  // null en ingreso manual. BRT-R1-003.
  fechaTipoCambio?: string | null
  observaciones?: string | null
}

// Respuesta del endpoint de tipo de cambio sugerido (dólar/euro observado).
export interface TipoCambioSugerido {
  valor: number
  fecha: string
  moneda: string
  fuente?: string | null
}

export interface FacturasExportacionListFilters {
  page?: number
  limit?: number
  embarqueId?: number
  clienteId?: number
  estado?: EstadoFacturaExportacion
  folio?: string
}

export interface FacturasExportacionListResponse {
  data: FacturaExportacion[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

export const FECHA_REFERENCIA_LABELS: Record<FacturaExportacionCuota['fechaReferencia'], string> = {
  FACTURA: 'Factura',
  ZARPE: 'Zarpe',
  ENVIO_DOCUMENTOS: 'Envío de documentos',
  ARRIBO: 'Arribo',
  PROFORMA: 'Proforma',
}


export interface EmbarqueNotaVentaRef {
  id: number
  folio: number
  tipoVenta?: 'EXPORTACION' | 'NACIONAL'
  // Solo en el listado (2026-09-30) — Cliente/Mercado.
  cliente?: { id: number; codigo: string; descripcion: string; razonSocial: string }
  mercado?: { id: number; codigo: string; descripcion: string }
}

// Detalle enriquecido de la NV (2026-09-28) — para la información base de la
// reserva. Solo viene en el detalle del Embarque, no en el listado.
export interface EmbarqueNotaVentaDetalleRef extends EmbarqueNotaVentaRef {
  tipoEmbarque: MantenedorRef | null
  clienteId: number
  tipoVenta?: 'EXPORTACION' | 'NACIONAL'
  // País/Puerto del Cierre — solo referencia; los oficiales son los del Embarque.
  paisDestino: MantenedorRef | null
  puertoDestino: MantenedorRef | null
  consignatario: { id: number; razonSocial: string } | null
  detalles: { especie: MantenedorRef }[]
}

export interface MantenedorRef {
  id: number
  codigo: string
  descripcion: string
}

export interface EntidadParteRef {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string
}

export interface OpcionesComercialesEmbarque {
  exportadores: EntidadParteRef[]
  notifies: EntidadParteRef[]
  consignatarios: EntidadParteRef[]
  clausulasVenta: MantenedorRef[]
  modalidadesVenta: MantenedorRef[]
  tiposFlete: MantenedorRef[]
}

export interface DatosComercialesInput {
  exportadorId?: number | null
  consignatarioId?: number | null
  notifyId?: number | null
  clausulaVentaId?: number | null
  modalidadVentaId?: number | null
  tipoFleteId?: number | null
}

export interface EntidadRef {
  id: number
  codigo: string
  descripcion: string
}

// Origen de un Pallet (compras.md §4.4/§4.5) — de qué OC (modo COMPRA) o de
// qué Instructivo(s) de Embalaje (modo PROCESO) viene, para la trazabilidad
// Cierre Comercial ↔ Embarque ↔ Pallet (2026-09-02).
export interface PalletOrigenRecepcion {
  planta: EntidadRef
  ordenCompra: { id: number; numero: string } | null
  instructivos: Array<{ instructivo: { id: number; numero: number } }>
}

export interface PalletLineaResumen {
  especieId: number
  especie: MantenedorRef
  variedadId: number
  variedad: MantenedorRef
  categoriaId: number
  categoria: MantenedorRef
  articuloId: number
  articulo: MantenedorRef & { kgNetoEnvase: string | null }
  calibreId: number
  calibre: MantenedorRef
  cajas: number
  // Antigüedad del Pallet en Seleccionar Pallets = la mayor entre sus líneas
  // (compras.md §4.10) — null en PalletLinea históricas, cae a Pallet.creadoEn.
  fechaEmbalaje: string | null
}

export interface PalletResumen {
  id: number
  numeroPallet: string
  origen: 'COMPRA' | 'PROCESO'
  creadoEn: string
  productor: EntidadRef
  notaCalidadId: number | null
  notaCalidad: MantenedorRef | null
  notaCondicionId: number | null
  notaCondicion: MantenedorRef | null
  completo: boolean
  // Solo en pallets-disponibles (2026-12-20): si se puede seleccionar según
  // las reglas de validación de la empresa (pallet calificado o no exigido).
  seleccionable?: boolean
  recepcion: PalletOrigenRecepcion
  lineas: PalletLineaResumen[]
}

// Estado de la Solicitud de Reserva con AGL360 (ventas.md §4.3, 2026-09-05).
export type EstadoReservaEmbarque = 'PENDIENTE' | 'SOLICITADA' | 'CONFIRMADA'

export const ESTADO_RESERVA_LABELS: Record<EstadoReservaEmbarque, string> = {
  PENDIENTE: 'Pendiente',
  SOLICITADA: 'Solicitada',
  CONFIRMADA: 'Confirmada',
}

export interface SolicitudReserva {
  id: number
  referenciaFas: string
  numeroBooking: string | null
  naviera: string | null
  nave: string | null
  numeroContenedor: string | null
  numeroSello: string | null
  fechaZarpe: string | null
  fechaRetiroPlanta: string | null
  enviadoEn: string
  confirmadoEn: string | null
}

// Datos de booking tipeados a mano (2026-09-07, ventas.md §4.3 — Gestor
// Logístico sin integración, o "Dejar Manual" tras un fallo de AGL360).
// `navieraManual` (texto libre) salió de acá (2026-09-21) — pasó a
// `navieraId` en DatosInstructivo, compartido con el Instructivo de Embarque.
export interface DatosReservaManual {
  numeroBookingManual: string | null
  naveManual: string | null
  numeroContenedorManual: string | null
  numeroSelloManual: string | null
  fechaZarpeManual: string | null
}

export interface DatosReservaManualInput {
  numeroBooking?: string | null
  nave?: string | null
  numeroContenedor?: string | null
  fechaZarpe?: string | null
}

// Un rango de stacking (ventas.md R11, 2026-09-22) — un Embarque puede tener
// varios (ej. dos días de stacking con ventanas distintas).
export interface StackingRango {
  id: number
  desde: string
  hasta: string
}

export interface StackingRangoInput {
  desde: string
  hasta: string
}

// Instructivo de Embarque (2026-09-21, ventas.md R11 + gap analysis) —
// campos compartidos por todo el Embarque, independientes de reservaManual.
// fechaArribo/observacionesInstructivo (2026-09-22) son generales, todo el
// Instructivo. Stacking vive aparte (`EmbarqueDetalle.stackingRangos`, ver
// abajo) — no es un campo escalar, es una lista.
export interface DatosInstructivo {
  puertoZarpeId: number | null
  puertoZarpe: MantenedorRef | null
  voyageNumber: string | null
  deposito: string | null
  awbBl: string | null
  numeroDus: string | null
  fechaEnvioDocumentos: string | null
  cutoffDate: string | null
  tipoBultos: string | null
  agenteAduanaId: number | null
  agenteAduana: EntidadRef | null
  embarcadorId: number | null
  embarcador: EntidadRef | null
  navieraId: number | null
  naviera: EntidadRef | null
  fechaArribo: string | null
  observacionesInstructivo: string | null
}

export interface DatosInstructivoInput {
  puertoZarpeId?: number | null
  voyageNumber?: string | null
  deposito?: string | null
  awbBl?: string | null
  numeroDus?: string | null
  fechaEnvioDocumentos?: string | null
  cutoffDate?: string | null
  tipoBultos?: string | null
  agenteAduanaId?: number | null
  embarcadorId?: number | null
  navieraId?: number | null
  fechaArribo?: string | null
  // `undefined` = no tocar los rangos existentes; `[]` = borrarlos todos.
  stackingRangos?: StackingRangoInput[]
  observacionesInstructivo?: string | null
}

// Hitos por Planta/punto de retiro (ventas.md R11) — generados vía el botón
// "Generar Instructivos", nunca creados a mano. Stacking ya no vive acá (ver
// DatosInstructivo arriba) — "Observaciones" acá es propia de esta Planta.
export interface InstructivoHijo {
  id: number
  codigo: string
  secuencia: number
  plantaId: number
  planta: EntidadRef
  fechaCargaPlanta: string | null
  observaciones: string | null
}

export interface InstructivoHijoUpdateInput {
  fechaCargaPlanta?: string | null
  observaciones?: string | null
}

export interface Embarque extends DatosReservaManual, DatosInstructivo {
  // Especies distintas de las líneas del Cierre (solo el listado, 2026-12-09).
  especies?: { id: number; descripcion: string }[]
  id: number
  // Soft delete (2026-12-10): el listado muestra los Embarques eliminados (solo vista).
  eliminadoEn?: string | null
  eliminadoPor?: string | null
  notaVentaId: number
  notaVenta: EmbarqueNotaVentaRef
  numeroInstructivo: string
  // Nullable (2026-09-07, IMP-QA-R1-014): Embarques creados antes de este
  // campo (o vía fixtures de test que insertan directo por Prisma) no
  // tienen gestor — la API/UI debe tratarlo como legacy, nunca asumir que
  // siempre existe.
  gestorLogisticoId: number | null
  gestorLogistico: EntidadRef | null
  estadoReserva: EstadoReservaEmbarque
  reservaManual: boolean
  // "Efectivamente despachado" = despachadoEn && !despachoAnuladoEn — ver
  // estaDespachado() abajo. despachadoEn/despachadoPor quedan como registro
  // histórico de la ÚLTIMA confirmación, no se limpian al anular
  // (2026-09-22, "Anular Despacho" — decisión de negocio Christian).
  despachadoEn: string | null
  despachadoPor: string | null
  despachoAnuladoEn: string | null
  despachoAnuladoPor: string | null
  // Información base de la reserva (2026-09-28).
  fechaCompromiso: string | null
  temperatura: number | null
  cbm: number | null
  // Tipo de Contenedor (2026-11-26) — reemplaza al Tipo de BL (que vive solo en el Cierre).
  tipoContenedorId: number | null
  tipoContenedor: MantenedorRef | null
  // Puerto de Destino OFICIAL del Embarque (2026-12-07): se copia del Cierre al
  // generarlo y se corrige en la información base de la reserva.
  puertoDestinoId: number | null
  puertoDestino: MantenedorRef | null
  // País de Destino OFICIAL del Embarque (2026-12-07), mismo criterio que el puerto.
  paisDestinoId: number | null
  paisDestino: MantenedorRef | null
  // Partes y condiciones comerciales OFICIALES del Embarque (2026-12-07):
  // copiadas del Cierre al generarlo, editables en el Embarque.
  exportadorId: number | null
  exportador: EntidadParteRef | null
  consignatarioId: number | null
  consignatario: EntidadParteRef | null
  notifyId: number | null
  notify: EntidadParteRef | null
  clausulaVentaId: number | null
  clausulaVenta: MantenedorRef | null
  modalidadVentaId: number | null
  modalidadVenta: MantenedorRef | null
  tipoFleteId: number | null
  tipoFlete: MantenedorRef | null
  creadoEn: string
  // `reclamos` = cantidad de reclamos activos del Embarque (solo en list()) —
  // alimenta la columna "Reclamo" Sí/No.
  _count: { pallets: number; reclamos?: number }
  // Estado combinado del listado (2026-09-30, solo en la respuesta de
  // list()) — Reserva hasta que se despacha, ahí refleja el despacho.
  estadoListado?: EstadoEmbarqueListado
  // Guía de Despacho por fila (2026-10-12, solo en list()): estado de la guía
  // PROPIA (DTE 52) para el link al PDF cuando la emitimos nosotros.
  guiaDespacho?: { pdfDisponible: boolean; estado: EstadoDocumentoDte | null; folio: number | null }
}

export type EstadoEmbarqueListado = 'PENDIENTE' | 'SOLICITADA' | 'CONFIRMADA' | 'DESPACHADO' | 'DESPACHO_ANULADO' | 'ELIMINADO'

export const ESTADO_EMBARQUE_LISTADO_LABELS: Record<EstadoEmbarqueListado, string> = {
  PENDIENTE: 'Pendiente',
  SOLICITADA: 'Solicitada',
  CONFIRMADA: 'Confirmada',
  DESPACHADO: 'Despachado',
  DESPACHO_ANULADO: 'Despacho Anulado',
  ELIMINADO: 'Eliminado',
}

// Único punto de verdad para "¿está despachado ahora mismo?" — no leer
// `despachadoEn` solo, porque queda seteado incluso después de anular.
export function estaDespachado(embarque: Pick<Embarque, 'despachadoEn' | 'despachoAnuladoEn'>): boolean {
  return !!embarque.despachadoEn && !embarque.despachoAnuladoEn
}

// Reconciliación de Packing List (compras.md §9.3, cierra EP-QA-003) — a lo
// más una por Embarque, cada subida nueva reemplaza la anterior.
export type EstadoPackingList = 'OK' | 'DISCREPANCIA'

export interface PackingListEmbarque {
  id: number
  templateCargaId: number
  nombreArchivo: string
  mime: string
  tamano: number
  estado: EstadoPackingList
  discrepancias: string[]
  numerosPallet: string[]
  // Termógrafo(s) declarados en el archivo (2026-10-12) — columna opcional.
  termografos: string[]
  cargadoEn: string
  cargadoPor: string
}

// Cobertura del Packing List parcializado (2026-09-28): unión de los archivos
// activos vs. pallets reservados.
export interface PackingListCobertura {
  archivos: number
  cubiertos: number
  totalReservados: number
  completo: boolean
  hayDiscrepancia: boolean
}

export interface EmbarqueDetalle extends Omit<Embarque, '_count' | 'notaVenta'> {
  notaVenta: EmbarqueNotaVentaDetalleRef
  pallets: PalletResumen[]
  solicitudReserva: SolicitudReserva | null
  instructivosHijos: InstructivoHijo[]
  stackingRangos: StackingRango[]
  packingList: PackingListEmbarque | null
  packingLists: PackingListEmbarque[]
  packingListCobertura: PackingListCobertura
}

// numeroInstructivo ya no se ingresa manualmente (2026-08-13, ventas.md R10):
// se calcula en el backend a partir del folio de la NV y el prefijo
// configurado para su Tipo de Embarque. gestorLogisticoId (2026-09-07,
// ventas.md §4.3) se elige junto al resto — determina si se intenta la
// reserva automática o si el Embarque nace en modo manual.
export interface EmbarqueCreateInput {
  notaVentaId: number
  gestorLogisticoId: number
  forzarSinReserva?: boolean
  contenedores?: DatosContenedorInput[]
}

// Información base por contenedor (2026-09-30) — uno por Embarque a generar.
export interface DatosContenedorInput {
  temperatura?: number | null
  cbm?: number | null
  tipoContenedorId?: number | null
}

export interface EmbarqueListResponse {
  data: Embarque[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

// ─── Guía de Despacho (DTE 52, 2026-10-09) ──────────────────────────────────

export type EstadoDocumentoDte =
  | 'PENDIENTE'
  | 'EMITIENDO'
  | 'TEMPORAL_CREADO'
  | 'GENERANDO'
  | 'GENERADO'
  | 'ERROR'

export interface DocumentoDteResumen {
  id: number
  tipoDte: number
  estado: EstadoDocumentoDte
  libredteCodigoTemporal: string | null
  folio: number | null
  errorMensaje: string | null
}

// Valores precargados en el popup (guardados o defaults del backend).
export interface GuiaDespachoDatos {
  indTraslado: number | null
  transporteId: number | null
  choferChileno: boolean
  choferRut: string
  choferNombre: string
  patenteCamion: string
  patenteRemolque: string
  dirOrigen: string
  comunaOrigen: string
  dirDestino: string
  comunaDestino: string
}

export interface GuiaDespachoPlantaDireccion {
  id: number
  direccion: string | null
  comuna: string | null
}

export interface GuiaDespachoPlanta {
  instructivoHijoId: number
  nombre: string
  direccion: string | null
  comuna: string | null
  // Todas las direcciones de la planta, para elegir el origen de la guía.
  direcciones: GuiaDespachoPlantaDireccion[]
}

export interface GuiaDespachoAgente {
  id: number
  razonSocial: string
  rut: string | null
  direccion: string | null
  comuna: string | null
}

// Ítem del bloque Aduana del resumen pre-vuelo (lo que irá al SII). `falta` =
// requerido sin Código de Aduana — el popup lo marca en rojo.
export interface GuiaDespachoAduanaItem {
  etiqueta: string
  valor: string | null
  codigoAduana: string | null
  requerido: boolean
  falta: boolean
}

export interface GuiaDespachoValidacion {
  bloqueAduana: GuiaDespachoAduanaItem[]
  // Receptor = Agente de Aduana: exige RUT + dirección del puerto de zarpe.
  receptor: {
    etiqueta: string
    razonSocial: string | null
    rut: string | null
    direccion: string | null
    comuna: string | null
    ok: boolean
    falta: boolean
  }
  // Lista de bloqueadores (igual que el gate del emit). Vacía = se puede emitir.
  faltantes: string[]
}

export interface GuiaDespachoResponse {
  despachado: boolean
  documento: DocumentoDteResumen | null
  datos: GuiaDespachoDatos
  // Plantas de origen del embarque (para elegir el origen de la guía).
  plantas: GuiaDespachoPlanta[]
  // Agente de aduana = receptor en exportación (IndTraslado 8). null si no hay.
  agente: GuiaDespachoAgente | null
  // Resumen pre-vuelo del bloque Aduana + receptor con faltantes marcados.
  validacion: GuiaDespachoValidacion
}

export interface EmitirGuiaDespachoInput {
  indTraslado: number
  transporteId?: number | null
  choferChileno?: boolean
  choferRut?: string | null
  choferNombre?: string | null
  patenteCamion?: string | null
  patenteRemolque?: string | null
  instructivoHijoId?: number | null
  direccionOrigenId?: number | null
  dirOrigen?: string | null
  comunaOrigen?: string | null
  dirDestino?: string | null
  comunaDestino?: string | null
}

// Catálogo SII de motivo de traslado (IndTraslado) para la Guía de Despacho.
// Los motivos de VENTA (1=Venta, 2=Ventas por efectuar) se excluyen por ahora:
// requieren receptor comprador y precios reales que esta guía aún no resuelve
// (FAS-GD-R1-002) — el backend también los rechaza.
export const IND_TRASLADO_OPCIONES: { value: number; label: string }[] = [
  { value: 8, label: 'Traslado para exportación (no venta)' },
  { value: 5, label: 'Traslado interno' },
  { value: 3, label: 'Consignación' },
  { value: 4, label: 'Entrega gratuita' },
  { value: 6, label: 'Otros traslados no venta' },
  { value: 7, label: 'Guía de devolución' },
]

// IndTraslado 8 = Guía de EXPORTACIÓN: receptor = Agente de Aduana, $1/caja
// exento, bloque Aduana. El frontend muestra el receptor resuelto (read-only).
export const INDTRASLADO_EXPORTACION = 8

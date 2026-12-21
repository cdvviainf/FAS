export interface MantenedorRef {
  id: number
  codigo: string
  descripcion: string
}

// orden: secuencia del calibre dentro de su especie — usado para graficar la
// distribución de calibres en el orden real del maestro, no alfabético.
export interface CalibreRef extends MantenedorRef {
  orden: number
}

export type OrigenStock = 'COMPRA' | 'PROCESO'
export type EstadoStock = 'CARGADA' | 'VALIDADA'

export const ESTADO_STOCK_LABELS: Record<EstadoStock, string> = {
  CARGADA: 'Cargada',
  VALIDADA: 'Validada',
}

export interface PredioCsg {
  id: number
  codigo: string
  descripcion: string
  codigoCsg: string | null
  nombreCsg: string | null
}

// Una fila por PalletLinea — el filtrado, la agrupación y la antigüedad se
// resuelven acá en el cliente sobre el dataset completo (ver
// stock-fruta-client.tsx). El backend no aplica filtros (compras.md §11).
export interface StockDetalleRow {
  palletLineaId: number
  palletId: number
  numeroPallet: string
  especieId: number
  especie: MantenedorRef
  // Nivel de agrupador "Artículo" (Embalaje, 2026-09-30) — entre Especie y
  // Variedad, igual que Calibre.
  articuloId: number
  articulo: MantenedorRef
  variedadId: number
  variedad: MantenedorRef
  categoriaId: number
  categoria: MantenedorRef
  calibreId: number
  calibre: CalibreRef
  productorId: number
  productor: MantenedorRef
  origen: OrigenStock
  estado: EstadoStock
  plantaId: number
  planta: MantenedorRef
  fechaRecepcion: string
  // Antigüedad se calcula sobre esta fecha cuando existe (compras.md §4.10);
  // null en PalletLinea históricas — se cae a fechaRecepcion en ese caso.
  fechaEmbalaje: string | null
  packingId: number | null
  packing: MantenedorRef | null
  // Predio de origen (CSG) de la línea — null en cargas sin predio.
  predioId: number | null
  predio: PredioCsg | null
  cajas: number
  kg: number
  // Nota de Calidad/Condición y Completo/Incompleto (2026-09-02) — a nivel de
  // Pallet, no de línea (se repiten idénticas en todas las líneas de un
  // mismo pallet).
  notaCalidadId: number | null
  notaCalidad: MantenedorRef | null
  notaCondicionId: number | null
  notaCondicion: MantenedorRef | null
  completo: boolean
}

// Edición de Stock (2026-09-28, OPER_STOCK_EDICION) — lote (pallet + líneas).
export interface LoteLinea {
  id: number
  especieId: number
  variedadId: number
  categoriaId: number
  articuloId: number
  calibreId: number
  cajas: number
  fechaEmbalaje: string | null
  etiquetaId: number | null
  packingId: number | null
  predioId: number | null
}

export interface Lote {
  id: number
  numeroPallet: string
  embarqueId: number | null
  productorId: number
  notaCalidadId: number | null
  notaCondicionId: number | null
  completo: boolean
  // Datos de despacho por pallet (2026-12-20, modo RECEPCION).
  numeroGuiaDespacho?: string | null
  emisorGuiaId?: number | null
  termografo?: string | null
  temperatura?: string | number | null
  lineas: LoteLinea[]
}

export interface LoteLineaInput {
  id?: number
  especieId: number
  variedadId: number
  categoriaId: number
  articuloId: number
  calibreId: number
  cajas: number
  fechaEmbalaje?: string | null
  etiquetaId?: number | null
  packingId?: number | null
  predioId?: number | null
}

export interface LoteEditarInput {
  numeroPallet?: string
  productorId?: number
  notaCalidadId?: number | null
  notaCondicionId?: number | null
  completo?: boolean
  numeroGuiaDespacho?: string | null
  emisorGuiaId?: number | null
  termografo?: string | null
  temperatura?: number | null
  lineas: LoteLineaInput[]
}

export type AntiguedadBucket = 'fresh' | 'mid' | 'old'

export const ANTIGUEDAD_LABELS: Record<AntiguedadBucket, string> = {
  fresh: '0–7 días',
  mid: '8–15 días',
  old: '+15 días',
}

export function diasAntiguedad(fechaRecepcionIso: string, referencia: Date = new Date()): number {
  const fecha = new Date(fechaRecepcionIso)
  return Math.round((referencia.getTime() - fecha.getTime()) / 86_400_000)
}

export function bucketAntiguedad(dias: number): AntiguedadBucket {
  if (dias <= 7) return 'fresh'
  if (dias <= 15) return 'mid'
  return 'old'
}

export type OrigenStock = 'COMPRA' | 'PROCESO'
export type EstadoStock = 'CARGADA' | 'VALIDADA'

interface Mantenedor {
  id: number
  codigo: string
  descripcion: string
}

// orden: secuencia del calibre dentro de su especie (mantenedores-generales.md)
// — usado para graficar la distribución de calibres en el orden real, no alfabético.
interface CalibreConOrden extends Mantenedor {
  orden: number
}

export interface PredioCsg {
  id: number
  codigo: string
  descripcion: string
  codigoCsg: string | null
  nombreCsg: string | null
}

// Una fila por PalletLinea — el reporte en pantalla (fas-web) resuelve
// filtros, agrupación por especie/variedad/calibre/categoría y antigüedad
// (hoy - fechaRecepcion) en el cliente, sobre el dataset completo devuelto
// acá; no hay filtros server-side (2026-08-24, ver compras.md §11).
export interface StockDetalleRow {
  palletLineaId: number
  palletId: number
  numeroPallet: string
  especieId: number
  especie: Mantenedor
  // Nivel de agrupador "Artículo" (Embalaje, 2026-09-30) — entre Especie y
  // Variedad, igual que Calibre.
  articuloId: number
  articulo: Mantenedor
  variedadId: number
  variedad: Mantenedor
  categoriaId: number
  categoria: Mantenedor
  calibreId: number
  calibre: CalibreConOrden
  productorId: number
  productor: Mantenedor
  origen: OrigenStock
  // Estado de la Recepción que generó el Pallet (CARGADA|VALIDADA) — RECHAZADA
  // nunca llega acá porque una Recepción rechazada no genera Pallets.
  estado: EstadoStock
  // Planta de la Recepción que generó el Pallet (compras.md §4.4) — siempre
  // presente, a diferencia de packing/etiqueta que son por línea.
  plantaId: number
  planta: Mantenedor
  fechaRecepcion: Date
  // Antigüedad del stock se calcula sobre esta fecha cuando existe
  // (compras.md §4.10) — null en PalletLinea históricas anteriores a esa
  // fecha; el frontend cae a fechaRecepcion en ese caso.
  fechaEmbalaje: Date | null
  // Packing donde se embaló la línea (compras.md §4.10) — null en
  // PalletLinea históricas.
  packingId: number | null
  packing: Mantenedor | null
  // Predio de origen de la línea (2026-11-19): su código CSG se muestra en el
  // Stock. Null en líneas sin predio (cargas anteriores al 2026-11-13).
  predioId: number | null
  predio: PredioCsg | null
  cajas: number
  // cajas × Articulo.kgNetoEnvase de la línea (peso neto de fruta, sin el
  // embalaje) — 0 si el artículo no tiene kgNetoEnvase configurado.
  kg: number
  // Nota de Calidad/Condición y Completo/Incompleto (compras.md §4.8,
  // 2026-09-02) — a nivel de Pallet, no de línea (se repiten idénticas en
  // todas las líneas de un mismo pallet).
  notaCalidadId: number | null
  notaCalidad: Mantenedor | null
  notaCondicionId: number | null
  notaCondicion: Mantenedor | null
  completo: boolean
}

export interface PalletUpdateInput {
  notaCalidadId?: number | null
  notaCondicionId?: number | null
  completo?: boolean
}

// Edición de Stock (2026-09-28) — lote completo (pallet + líneas).
export interface LoteLineaInput {
  id?: number
  especieId: number
  variedadId: number
  categoriaId: number
  articuloId: number
  calibreId: number
  cajas: number
  fechaEmbalaje?: Date | null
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
  // Datos de despacho por pallet (2026-12-20, empresas.md "Fase 2"): null = borrar.
  numeroGuiaDespacho?: string | null
  emisorGuiaId?: number | null
  termografo?: string | null
  temperatura?: number | null
  lineas: LoteLineaInput[]
}

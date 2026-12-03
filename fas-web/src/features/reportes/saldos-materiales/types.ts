import type { TipoArticulo } from '@/features/materiales/articulos/types'

// Una fila = un SaldoArticulo (Artículo x Bodega) — ya es el grano más fino
// posible, a diferencia de Stock de Fruta (que abre por pallet dentro de
// cada combinación especie/variedad/calibre/categoría): acá no hay nada más
// que expandir, por eso la grilla es plana (fas-api/movimientos.repository.ts#listSaldos).
export interface SaldoMaterialRow {
  articuloId: number
  bodegaId: number
  cantidad: number
  costoPromedio: number
  articulo: {
    id: number
    codigo: string
    descripcion: string
    tipo: TipoArticulo
    stockCritico: number | null
    controlaStock: boolean
    unidad: { id: number; codigo: string; descripcion: string }
  }
  bodega: { id: number; codigo: string; descripcion: string }
}

// Una fila = bodega TERCEROS × entidad × artículo (materiales.md R27).
// entidad null = movimientos anteriores a R27 que no indicaron entidad.
export interface SaldoTerceroRow {
  bodegaId: number
  entidadId: number | null
  articuloId: number
  enviado: number
  devuelto: number
  saldo: number
  costoPromedio: number | null
  valor: number | null
  bodega: { id: number; codigo: string; descripcion: string }
  entidad: { id: number; codigo: string; descripcion: string; identificador: string | null } | null
  articulo: {
    id: number
    codigo: string
    descripcion: string
    tipo: TipoArticulo
    unidad: { id: number; codigo: string; descripcion: string }
  }
}

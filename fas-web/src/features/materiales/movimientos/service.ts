import { api } from '@/lib/api'
import type {
  Movimiento,
  MovimientoCreateInput,
  MovimientoUpdateInput,
  MovimientoCabeceraConfirmadoInput,
  MovimientoDetalleInput,
  MovimientoDetalleItem,
  MovimientoListResponse,
  MovimientoListFilters,
  GuiaDespachoDte,
  ImportacionDetalleResultado,
  OcRecepcionOpcion,
  OcRecepcionDetalle,
} from './types'

export const movimientosService = {
  async list(filters: MovimientoListFilters = {}): Promise<MovimientoListResponse> {
    const sp: Record<string, string> = {}
    if (filters.tipoMovimientoId) sp.tipoMovimientoId = String(filters.tipoMovimientoId)
    if (filters.estado) sp.estado = filters.estado
    if (filters.fechaDesde) sp.fechaDesde = filters.fechaDesde
    if (filters.fechaHasta) sp.fechaHasta = filters.fechaHasta
    if (filters.bodegaId) sp.bodegaId = String(filters.bodegaId)
    if (filters.elegibleProforma) sp.elegibleProforma = 'true'
    if (filters.page) sp.page = String(filters.page)
    if (filters.limit) sp.limit = String(filters.limit)
    return api.get('materiales/movimientos', { searchParams: sp }).json()
  },
  async getById(id: number): Promise<{ data: Movimiento }> {
    return api.get(`materiales/movimientos/${id}`).json()
  },
  async create(data: MovimientoCreateInput): Promise<{ data: Movimiento }> {
    return api.post('materiales/movimientos', { json: data }).json()
  },
  async update(id: number, data: MovimientoUpdateInput): Promise<{ data: Movimiento }> {
    return api.patch(`materiales/movimientos/${id}`, { json: data }).json()
  },
  async updateCabeceraConfirmado(id: number, data: MovimientoCabeceraConfirmadoInput): Promise<{ data: Movimiento }> {
    return api.patch(`materiales/movimientos/${id}/cabecera`, { json: data }).json()
  },
  async remove(id: number): Promise<void> {
    await api.delete(`materiales/movimientos/${id}`)
  },
  async addLinea(id: number, data: MovimientoDetalleInput): Promise<{ data: MovimientoDetalleItem }> {
    return api.post(`materiales/movimientos/${id}/detalle`, { json: data }).json()
  },
  async addLineasLote(id: number, lineas: MovimientoDetalleInput[]): Promise<{ data: { creadas: number } }> {
    return api.post(`materiales/movimientos/${id}/detalle/lote`, { json: { lineas } }).json()
  },
  async ordenesCompraRecepcion(entidadId?: number | null): Promise<{ data: OcRecepcionOpcion[] }> {
    const sp: Record<string, string> = {}
    if (entidadId) sp.entidadId = String(entidadId)
    return api.get('materiales/movimientos/ordenes-compra-recepcion', { searchParams: sp }).json()
  },
  async ordenCompraRecepcion(ocId: number): Promise<{ data: OcRecepcionDetalle }> {
    return api.get(`materiales/movimientos/ordenes-compra-recepcion/${ocId}`).json()
  },
  async updateLinea(id: number, detalleId: number, data: MovimientoDetalleInput): Promise<{ data: MovimientoDetalleItem }> {
    return api.patch(`materiales/movimientos/${id}/detalle/${detalleId}`, { json: data }).json()
  },
  async removeLinea(id: number, detalleId: number): Promise<void> {
    await api.delete(`materiales/movimientos/${id}/detalle/${detalleId}`)
  },
  async confirmar(id: number): Promise<{ data: Movimiento }> {
    return api.post(`materiales/movimientos/${id}/confirmar`).json()
  },
  async anularRecepcion(id: number): Promise<{ data: Movimiento }> {
    return api.post(`materiales/movimientos/${id}/anular-recepcion`).json()
  },
  async emitirGuiaDespacho(id: number): Promise<{ data: GuiaDespachoDte }> {
    return api.post(`materiales/movimientos/${id}/guia-despacho/emitir`).json()
  },

  // Descarga el Excel base para importar líneas (hoja Líneas + referencia
  // Artículos con dropdown).
  async descargarPlantillaDetalle(): Promise<void> {
    const blob = await api.get('materiales/movimientos/plantilla-detalle').blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'Movimiento_Lineas_base.xlsx'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  },

  // Importa líneas al detalle de un movimiento en BORRADOR desde un Excel.
  async importarDetalle(id: number, archivo: File): Promise<{ data: ImportacionDetalleResultado }> {
    const form = new FormData()
    form.append('archivo', archivo)
    return api.post(`materiales/movimientos/${id}/detalle/importar`, { body: form, timeout: 120_000 }).json()
  },
}

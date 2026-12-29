import { api } from '@/lib/api'
import type {
  ElegibilidadCierre,
  OrdenCompraListResponse,
  OrdenCompraDetalle,
  OrdenCompraCreateInput,
  OrdenCompraUpdateInput,
  OrdenCompraLineaCreateInput,
  OrdenCompraLineaItem,
  EstadoOrdenCompra,
  NotaVentaDetalleDisponibilidad,
  SolicitudInspeccionOpcionOc,
  InstructivoOpcionOc,
} from './types'

export const ordenesCompraService = {
  async list(params: { page?: number; limit?: number; entidadProductorId?: number; estado?: EstadoOrdenCompra | string; temporadaId?: number; especieId?: number; q?: string; incluirEliminados?: boolean } = {}): Promise<OrdenCompraListResponse> {
    const sp: Record<string, string> = {}
    if (params.page) sp.page = String(params.page)
    if (params.limit) sp.limit = String(params.limit)
    if (params.entidadProductorId) sp.entidadProductorId = String(params.entidadProductorId)
    if (params.estado) sp.estado = params.estado
    if (params.temporadaId) sp.temporadaId = String(params.temporadaId)
    if (params.especieId) sp.especieId = String(params.especieId)
    if (params.q) sp.q = params.q
    if (params.incluirEliminados) sp.incluirEliminados = 'true'
    return api.get('compras/ordenes-compra', { searchParams: sp }).json()
  },

  // incluirEliminado (2026-12-10): la pantalla de detalle muestra también una OC eliminada (solo vista).
  async getById(id: number, incluirEliminado = false): Promise<{ data: OrdenCompraDetalle }> {
    return api.get(`compras/ordenes-compra/${id}`, incluirEliminado ? { searchParams: { incluirEliminado: 'true' } } : undefined).json()
  },

  async create(data: OrdenCompraCreateInput): Promise<{ data: OrdenCompraDetalle }> {
    return api.post('compras/ordenes-compra', { json: data }).json()
  },

  async update(id: number, data: OrdenCompraUpdateInput): Promise<{ data: OrdenCompraDetalle }> {
    return api.patch(`compras/ordenes-compra/${id}`, { json: data }).json()
  },

  async remove(id: number): Promise<void> {
    await api.delete(`compras/ordenes-compra/${id}`)
  },

  async addLinea(id: number, data: OrdenCompraLineaCreateInput): Promise<{ data: OrdenCompraLineaItem }> {
    return api.post(`compras/ordenes-compra/${id}/lineas`, { json: data }).json()
  },

  async updateLinea(id: number, lineaId: number, data: OrdenCompraLineaCreateInput): Promise<{ data: OrdenCompraLineaItem }> {
    return api.patch(`compras/ordenes-compra/${id}/lineas/${lineaId}`, { json: data }).json()
  },

  async removeLinea(id: number, lineaId: number): Promise<void> {
    await api.delete(`compras/ordenes-compra/${id}/lineas/${lineaId}`)
  },

  // Solo el precio de la línea, en cualquier estado de la OC (2026-12-29).
  async actualizarPrecioLinea(id: number, lineaId: number, precio: number): Promise<{ data: OrdenCompraLineaItem }> {
    return api.put(`compras/ordenes-compra/${id}/lineas/${lineaId}/precio`, { json: { precio } }).json()
  },

  // Vincular (id) o desvincular (null) una línea existente al Cierre de la OC (2026-12-14).
  async vincularLineaCierre(id: number, lineaId: number, notaVentaDetalleId: number | null): Promise<{ data: OrdenCompraLineaItem }> {
    return api.put(`compras/ordenes-compra/${id}/lineas/${lineaId}/cierre`, { json: { notaVentaDetalleId } }).json()
  },

  // Selector de Cierre de una OC ya creada (2026-12-17): qué Cierres cubren sus
  // líneas; los demás se muestran deshabilitados con el motivo.
  async getElegibilidadCierres(ordenCompraId: number, notaVentaIds: number[]): Promise<{ data: ElegibilidadCierre[] }> {
    return api
      .get(`compras/ordenes-compra/${ordenCompraId}/cierres-elegibilidad`, { searchParams: { notaVentaIds: notaVentaIds.join(',') } })
      .json()
  },

  async getDisponibilidadCierre(notaVentaId: number): Promise<{ data: NotaVentaDetalleDisponibilidad[] }> {
    return api.get(`compras/ordenes-compra/notas-venta/${notaVentaId}/disponibilidad`).json()
  },

  // Inspecciones de Compra del productor de la OC (selector opcional,
  // 2026-11-16). En edición se manda la OC para incluir las ya vinculadas.
  async opcionesSolicitudes(params: { entidadProductorId: number; ordenCompraId?: number }): Promise<{ data: SolicitudInspeccionOpcionOc[] }> {
    const sp = new URLSearchParams({ entidadProductorId: String(params.entidadProductorId) })
    if (params.ordenCompraId) sp.set('ordenCompraId', String(params.ordenCompraId))
    return api.get('compras/ordenes-compra/opciones-solicitudes', { searchParams: sp }).json()
  },

  // Instructivos de Embalaje del productor de la OC (documento de respaldo
  // alternativo, 2026-11-30). En edición incluye los ya vinculados.
  async opcionesInstructivos(params: { entidadProductorId: number; ordenCompraId?: number }): Promise<{ data: InstructivoOpcionOc[] }> {
    const sp = new URLSearchParams({ entidadProductorId: String(params.entidadProductorId) })
    if (params.ordenCompraId) sp.set('ordenCompraId', String(params.ordenCompraId))
    return api.get('compras/ordenes-compra/opciones-instructivos', { searchParams: sp }).json()
  },
}

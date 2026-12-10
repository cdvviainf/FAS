import { api } from '@/lib/api'
import type {
  NotaVentaListResponse,
  NotaVentaDetalle,
  NotaVentaCreateInput,
  NotaVentaUpdateInput,
  NotaVentaDetalleCreateInput,
  NotaVentaDetalleItem,
} from './types'

export const notasVentaService = {
  async list(params: { page?: number; limit?: number; clienteId?: number; temporadaId?: number; especieId?: number; q?: string; estadoOc?: string; incluirEliminados?: boolean } = {}): Promise<NotaVentaListResponse> {
    const sp: Record<string, string> = {}
    if (params.page) sp.page = String(params.page)
    if (params.limit) sp.limit = String(params.limit)
    if (params.clienteId) sp.clienteId = String(params.clienteId)
    if (params.temporadaId) sp.temporadaId = String(params.temporadaId)
    if (params.especieId) sp.especieId = String(params.especieId)
    if (params.q) sp.q = params.q
    if (params.estadoOc) sp.estadoOc = params.estadoOc
    if (params.incluirEliminados) sp.incluirEliminados = 'true'
    return api.get('ventas/notas-venta', { searchParams: sp }).json()
  },

  // incluirEliminado (2026-12-10): la pantalla de detalle muestra también un Cierre eliminado (solo vista).
  async getById(id: number, incluirEliminado = false): Promise<{ data: NotaVentaDetalle }> {
    return api.get(`ventas/notas-venta/${id}`, incluirEliminado ? { searchParams: { incluirEliminado: 'true' } } : undefined).json()
  },

  // Exportador por defecto (EXPORTADORA de la empresa activa) para precargar el form.
  async exportadorPredeterminado(): Promise<{ data: { id: number; codigo: string; descripcion: string; razonSocial: string } | null }> {
    return api.get('ventas/notas-venta/exportador-predeterminado').json()
  },

  // Responsables de venta para el selector (con permiso de Cierre Comercial).
  async responsablesVenta(): Promise<{ data: { id: string; nombre: string; email: string }[] }> {
    return api.get('ventas/notas-venta/responsables-venta').json()
  },

  async create(data: NotaVentaCreateInput): Promise<{ data: NotaVentaDetalle }> {
    return api.post('ventas/notas-venta', { json: data }).json()
  },

  async update(id: number, data: NotaVentaUpdateInput): Promise<{ data: NotaVentaDetalle }> {
    return api.patch(`ventas/notas-venta/${id}`, { json: data }).json()
  },

  async remove(id: number): Promise<void> {
    await api.delete(`ventas/notas-venta/${id}`)
  },

  async addDetalle(id: number, data: NotaVentaDetalleCreateInput): Promise<{ data: NotaVentaDetalleItem }> {
    return api.post(`ventas/notas-venta/${id}/detalles`, { json: data }).json()
  },

  async updateDetalle(id: number, detalleId: number, data: NotaVentaDetalleCreateInput): Promise<{ data: NotaVentaDetalleItem }> {
    return api.patch(`ventas/notas-venta/${id}/detalles/${detalleId}`, { json: data }).json()
  },

  async removeDetalle(id: number, detalleId: number): Promise<void> {
    await api.delete(`ventas/notas-venta/${id}/detalles/${detalleId}`)
  },

  // Duplicar (2026-11-05): crea un Cierre nuevo (abierto) con encabezado y líneas.
  async duplicar(id: number): Promise<{ data: NotaVentaDetalle }> {
    return api.post(`ventas/notas-venta/${id}/duplicar`).json()
  },

  async cerrar(id: number): Promise<{ data: NotaVentaDetalle }> {
    return api.post(`ventas/notas-venta/${id}/cerrar`).json()
  },

  async reabrir(id: number): Promise<{ data: NotaVentaDetalle }> {
    return api.post(`ventas/notas-venta/${id}/reabrir`).json()
  },
}

import { api } from '@/lib/api'
import type {
  SolicitudInspeccion,
  SolicitudListResponse,
  SolicitudListFilters,
  SolicitudCreateInput,
  SolicitudUpdateInput,
  SolicitudAdjunto,
  EtapaAdjunto,
  SolicitudCerrarInput,
  SolicitudCierreBorradorInput,
} from './types'

export const solicitudesService = {
  async list(filters: SolicitudListFilters = {}): Promise<SolicitudListResponse> {
    const sp: Record<string, string> = {}
    if (filters.q) sp.q = filters.q
    if (filters.page) sp.page = String(filters.page)
    if (filters.limit) sp.limit = String(filters.limit)
    if (filters.estado) sp.estado = filters.estado
    if (filters.temporadaId) sp.temporadaId = String(filters.temporadaId)
    if (filters.entidadProductorId) sp.entidadProductorId = String(filters.entidadProductorId)
    if (filters.usuarioAsignadoId) sp.usuarioAsignadoId = filters.usuarioAsignadoId
    if (filters.fechaDesde) sp.fechaDesde = filters.fechaDesde
    if (filters.fechaHasta) sp.fechaHasta = filters.fechaHasta
    if (filters.especieId) sp.especieId = String(filters.especieId)
    return api.get('calidad/solicitudes', { searchParams: sp }).json()
  },

  async getById(id: number): Promise<{ data: SolicitudInspeccion }> {
    return api.get(`calidad/solicitudes/${id}`).json()
  },

  async create(data: SolicitudCreateInput): Promise<{ data: SolicitudInspeccion }> {
    return api.post('calidad/solicitudes', { json: data }).json()
  },

  async update(id: number, data: SolicitudUpdateInput): Promise<{ data: SolicitudInspeccion }> {
    return api.patch(`calidad/solicitudes/${id}`, { json: data }).json()
  },

  async remove(id: number): Promise<void> {
    await api.delete(`calidad/solicitudes/${id}`)
  },

  async notificar(id: number): Promise<{ data: SolicitudInspeccion }> {
    return api.post(`calidad/solicitudes/${id}/notificar`).json()
  },

  async guardarCierre(id: number, data: SolicitudCierreBorradorInput): Promise<{ data: SolicitudInspeccion }> {
    return api.put(`calidad/solicitudes/${id}/cierre`, { json: data }).json()
  },

  async cerrar(id: number, data: SolicitudCerrarInput = {}): Promise<{ data: SolicitudInspeccion }> {
    return api.post(`calidad/solicitudes/${id}/cerrar`, { json: data }).json()
  },

  // "Cancelada" (2026-12-14): cierra la solicitud solo con el motivo.
  async cancelar(id: number, comentario: string): Promise<{ data: SolicitudInspeccion }> {
    return api.post(`calidad/solicitudes/${id}/cancelar`, { json: { comentario } }).json()
  },

  // Usuarios con permiso "Inspector Calidad" (opciones de "Quién asiste").
  // Plantas activas con sus direcciones (lugar de la visita, 2026-11-30).
  async plantas(): Promise<{ data: { id: number; codigo: string; descripcion: string; direcciones: { id: number; descripcion: string; direccion: string; comuna: { id: number; descripcion: string } | null }[] }[] }> {
    return api.get('calidad/solicitudes/plantas').json()
  },

  // Usuarios activos con email: notificados que agrega Calidad (2026-11-30).
  async usuariosNotificables(): Promise<{ data: { id: string; nombre: string; email: string }[] }> {
    return api.get('calidad/solicitudes/usuarios-notificables').json()
  },

  async inspectores(): Promise<{ data: { id: string; nombre: string; email: string | null }[] }> {
    return api.get('calidad/solicitudes/inspectores').json()
  },

  async reabrir(id: number): Promise<{ data: SolicitudInspeccion }> {
    return api.post(`calidad/solicitudes/${id}/reabrir`).json()
  },

  async subirAdjunto(id: number, archivo: File, etapa: EtapaAdjunto): Promise<{ data: SolicitudAdjunto }> {
    const formData = new FormData()
    formData.append('file', archivo)
    return api
      .post(`calidad/solicitudes/${id}/adjuntos`, { body: formData, searchParams: { etapa } })
      .json()
  },

  async eliminarAdjunto(id: number, adjuntoId: number): Promise<void> {
    await api.delete(`calidad/solicitudes/${id}/adjuntos/${adjuntoId}`)
  },

  urlDescargaAdjunto(id: number, adjuntoId: number): string {
    // Ruta relativa (mismo origen) para que el navegador envíe la cookie de
    // sesión — ver comentario en src/lib/api.ts.
    return `/api/calidad/solicitudes/${id}/adjuntos/${adjuntoId}/descarga`
  },
}

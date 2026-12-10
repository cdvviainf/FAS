import { api } from '@/lib/api'
import type {
  DatosComercialesInput,
  DatosInstructivoInput,
  DatosReservaManualInput,
  DocumentoDteResumen,
  Embarque,
  EmbarqueCreateInput,
  EmbarqueDetalle,
  EmbarqueListResponse,
  EmitirGuiaDespachoInput,
  GuiaDespachoResponse,
  InstructivoHijo,
  InstructivoHijoUpdateInput,
  OpcionesComercialesEmbarque,
  PackingListEmbarque,
  PalletResumen,
} from './types'

export const embarquesService = {
  async list(params: { notaVentaId?: number; page?: number; limit?: number; estado?: string; sort?: string; temporadaId?: number; especieId?: number; q?: string; incluirEliminados?: boolean } = {}): Promise<EmbarqueListResponse> {
    const sp: Record<string, string> = {}
    if (params.notaVentaId) sp.notaVentaId = String(params.notaVentaId)
    if (params.page) sp.page = String(params.page)
    if (params.limit) sp.limit = String(params.limit)
    if (params.estado) sp.estado = params.estado
    if (params.sort) sp.sort = params.sort
    if (params.temporadaId) sp.temporadaId = String(params.temporadaId)
    if (params.especieId) sp.especieId = String(params.especieId)
    if (params.q) sp.q = params.q
    if (params.incluirEliminados) sp.incluirEliminados = 'true'
    return api.get('ventas/embarques', { searchParams: sp }).json()
  },

  // incluirEliminado (2026-12-10): la pantalla de detalle muestra también un Embarque eliminado (solo vista).
  async getById(id: number, incluirEliminado = false): Promise<{ data: EmbarqueDetalle }> {
    return api.get(`ventas/embarques/${id}`, incluirEliminado ? { searchParams: { incluirEliminado: 'true' } } : undefined).json()
  },

  async create(data: EmbarqueCreateInput): Promise<{ data: Embarque }> {
    return api.post('ventas/embarques', { json: data }).json()
  },

  // Generación múltiple: una reserva/Embarque por contenedor (2026-09-28).
  async estimacionContenedores(notaVentaId: number): Promise<{ data: { totalPallets: number; contenedoresSugeridos: number; palletsPorContenedor: number } }> {
    return api.get('ventas/embarques/estimacion-contenedores', { searchParams: { notaVentaId: String(notaVentaId) } }).json()
  },

  async createMultiples(data: EmbarqueCreateInput & { cantidad: number }): Promise<{ data: { embarques: Embarque[]; creados: number; aglFallo: boolean } }> {
    return api.post('ventas/embarques/multiples', { json: data }).json()
  },

  // ─── Seleccionar Pallets ──────────────────────────────────────────────────

  async listarPalletsDisponibles(id: number): Promise<{ data: PalletResumen[] }> {
    return api.get(`ventas/embarques/${id}/pallets-disponibles`).json()
  },

  async agregarPallets(id: number, palletIds: number[]): Promise<{ data: EmbarqueDetalle }> {
    return api.post(`ventas/embarques/${id}/pallets`, { json: { palletIds } }).json()
  },

  // Elimina un Embarque vacío generado por error; su N° queda libre (2026-12-03).
  async remove(id: number): Promise<void> {
    await api.delete(`ventas/embarques/${id}`)
  },

  async quitarPallet(id: number, palletId: number): Promise<{ data: EmbarqueDetalle }> {
    return api.delete(`ventas/embarques/${id}/pallets/${palletId}`).json()
  },

  // ─── Despachar ────────────────────────────────────────────────────────────

  async despachar(id: number): Promise<{ data: EmbarqueDetalle }> {
    return api.patch(`ventas/embarques/${id}/despachar`).json()
  },

  async anularDespacho(id: number): Promise<{ data: EmbarqueDetalle }> {
    return api.patch(`ventas/embarques/${id}/anular-despacho`).json()
  },

  // ─── Packing List (compras.md §9.3, cierra EP-QA-003) ────────────────────

  async subirPackingList(id: number, templateCargaId: number, archivo: File): Promise<{ data: PackingListEmbarque }> {
    const formData = new FormData()
    formData.append('file', archivo)
    return api
      .post(`ventas/embarques/${id}/packing-list`, { body: formData, searchParams: { templateCargaId: String(templateCargaId) } })
      .json()
  },

  // Descarga del archivo de Packing List (2026-10-12, FAS-EMB-LIST-R1-001):
  // SIEMPRE vía `api` (ky adjunta X-Empresa-Id) — un <a href> plano perdería la
  // empresa activa en multiempresa y podría traer el archivo de otra empresa.
  async descargarPackingList(id: number, packingListId: number, nombreArchivo: string): Promise<void> {
    const blob = await api
      .get(`ventas/embarques/${id}/packing-list/descarga`, { searchParams: { packingListId: String(packingListId) } })
      .blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = nombreArchivo
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  },

  // Emisión del Packing List (reporte Excel, 2026-10-25): descarga el .xlsx
  // generado por FAS con el estado actual de los pallets del Embarque.
  async emitirPackingList(id: number, nombreArchivo: string): Promise<void> {
    const blob = await api.get(`ventas/embarques/${id}/packing-list/emitir`).blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = nombreArchivo
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  },

  // Formato base del Packing List específico del embarque, guiado por los
  // pallets reservados (valores únicos precargados, multivalor con dropdown;
  // columna Emisor con dropdown de productores/plantas + la empresa).
  async descargarFormatoPackingList(id: number, templateCargaId: number, nombreArchivo: string): Promise<void> {
    const blob = await api
      .get(`ventas/embarques/${id}/packing-list/formato`, { searchParams: { templateCargaId: String(templateCargaId) } })
      .blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = nombreArchivo
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  },

  // Packing parcializado (2026-09-28): eliminar un archivo de la carga.
  async eliminarPackingList(id: number, packingListId: number): Promise<{ data: EmbarqueDetalle }> {
    return api.delete(`ventas/embarques/${id}/packing-list/${packingListId}`).json()
  },

  // ─── Solicitud de Reserva (ventas.md §4.3) ────────────────────────────────

  async solicitarReserva(id: number): Promise<{ data: EmbarqueDetalle }> {
    return api.post(`ventas/embarques/${id}/solicitud-reserva`).json()
  },

  async dejarReservaManual(id: number): Promise<{ data: EmbarqueDetalle }> {
    return api.post(`ventas/embarques/${id}/reserva-manual`).json()
  },

  // Sello/precinto del contenedor — editable en ambos modos de reserva.
  async actualizarSello(id: number, numeroSello: string | null): Promise<{ data: EmbarqueDetalle }> {
    return api.patch(`ventas/embarques/${id}/sello`, { json: { numeroSello } }).json()
  },
  async guardarDatosReservaManual(id: number, data: DatosReservaManualInput): Promise<{ data: EmbarqueDetalle }> {
    return api.patch(`ventas/embarques/${id}/datos-reserva`, { json: data }).json()
  },

  // Partes y condiciones comerciales del Embarque (2026-12-07).
  async opcionesComerciales(id: number): Promise<{ data: OpcionesComercialesEmbarque }> {
    return api.get(`ventas/embarques/${id}/opciones-comerciales`).json()
  },
  async guardarDatosComerciales(id: number, data: DatosComercialesInput): Promise<{ data: EmbarqueDetalle }> {
    return api.patch(`ventas/embarques/${id}/datos-comerciales`, { json: data }).json()
  },

  // Información base de la reserva (2026-09-28): fecha compromiso, temperatura,
  // CBM, tipo de contenedor.
  async guardarDatosReservaBase(
    id: number,
    data: {
      fechaCompromiso?: string | null
      temperatura?: number | null
      cbm?: number | null
      tipoContenedorId?: number | null
      puertoDestinoId?: number | null
      paisDestinoId?: number
    },
  ): Promise<{ data: EmbarqueDetalle }> {
    return api.patch(`ventas/embarques/${id}/datos-reserva-base`, { json: data }).json()
  },

  // ─── Instructivo de Embarque (2026-09-21, ventas.md R11) ──────────────────

  async guardarDatosInstructivo(id: number, data: DatosInstructivoInput): Promise<{ data: EmbarqueDetalle }> {
    return api.patch(`ventas/embarques/${id}/datos-instructivo`, { json: data }).json()
  },

  async listarInstructivosHijos(id: number): Promise<{ data: InstructivoHijo[] }> {
    return api.get(`ventas/embarques/${id}/instructivos`).json()
  },

  async generarInstructivosHijos(id: number): Promise<{ data: InstructivoHijo[] }> {
    return api.post(`ventas/embarques/${id}/instructivos/generar`).json()
  },

  async actualizarInstructivoHijo(id: number, instructivoId: number, data: InstructivoHijoUpdateInput): Promise<{ data: InstructivoHijo }> {
    return api.patch(`ventas/embarques/${id}/instructivos/${instructivoId}`, { json: data }).json()
  },

  // ─── Guía de Despacho (DTE 52, 2026-10-09) ────────────────────────────────

  async obtenerGuiaDespacho(id: number): Promise<{ data: GuiaDespachoResponse }> {
    return api.get(`ventas/embarques/${id}/guia-despacho`).json()
  },

  async emitirGuiaDespacho(id: number, data: EmitirGuiaDespachoInput): Promise<{ data: DocumentoDteResumen }> {
    return api.post(`ventas/embarques/${id}/guia-despacho/emitir`, { json: data }).json()
  },

  async firmarGuiaDespacho(id: number): Promise<{ data: DocumentoDteResumen }> {
    return api.post(`ventas/embarques/${id}/guia-despacho/firmar`).json()
  },

  // Abre el PDF de la Guía de Despacho en pestaña nueva (2026-10-12,
  // FAS-EMB-LIST-R1-001): vía `api` (ky adjunta X-Empresa-Id), no <a href>.
  async abrirGuiaDespachoPdf(id: number): Promise<void> {
    const blob = await api.get(`ventas/embarques/${id}/guia-despacho/pdf`).blob()
    const url = URL.createObjectURL(blob)
    window.open(url, '_blank', 'noopener,noreferrer')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  },
}

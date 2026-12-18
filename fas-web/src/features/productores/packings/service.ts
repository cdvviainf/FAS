import { api } from '@/lib/api'

// Packings del Productor (2026-12-17, "tal como Plantas"): sugieren y acotan el
// Packing de las líneas en la carga de stock de la Recepción y en la carga asistida.
export interface PackingDelProductor {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string | null
  activo: boolean
  csp: string | null
  nombreSag: string | null
}

export const packingsProductorService = {
  async list(entidadId: number): Promise<{ data: PackingDelProductor[] }> {
    return api.get(`productores/${entidadId}/packings`).json()
  },
  async replace(entidadId: number, packingIds: number[]): Promise<{ data: PackingDelProductor[] }> {
    return api.put(`productores/${entidadId}/packings`, { json: { packingIds } }).json()
  },
  async add(entidadId: number, packingId: number): Promise<{ data: PackingDelProductor[] }> {
    return api.post(`productores/${entidadId}/packings`, { json: { packingId } }).json()
  },
}

export const packingsProductorKeys = {
  all: ['packings-productor'] as const,
  productor: (entidadId: number) => ['packings-productor', entidadId] as const,
}

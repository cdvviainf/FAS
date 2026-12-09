import { api } from '@/lib/api'

// Plantas habituales del Productor (D14, Docs/carga-asistida/fas-integracion.md §4.2).
export interface PlantaHabitual {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string | null
  activo: boolean
}

export const plantasHabitualesService = {
  async list(entidadId: number): Promise<{ data: PlantaHabitual[] }> {
    return api.get(`productores/${entidadId}/plantas`).json()
  },
  async replace(entidadId: number, plantaIds: number[]): Promise<{ data: PlantaHabitual[] }> {
    return api.put(`productores/${entidadId}/plantas`, { json: { plantaIds } }).json()
  },
  async add(entidadId: number, plantaId: number): Promise<{ data: PlantaHabitual[] }> {
    return api.post(`productores/${entidadId}/plantas`, { json: { plantaId } }).json()
  },
}

export const plantasHabitualesKeys = {
  all: ['plantas-habituales'] as const,
  productor: (entidadId: number) => ['plantas-habituales', entidadId] as const,
}

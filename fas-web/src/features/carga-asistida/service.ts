import type { Alias, FormatoAprendido, Paginado, Uso } from '@agtechlive/data-norm'
import { api } from '@/lib/api'

// Carga asistida con DataNorm (Docs/carga-asistida/fas-integracion.md §5.2).

export type EstadoSesionCarga =
  | 'EN_REVISION'
  | 'PROCESANDO'
  | 'FALTAN_DATOS'
  | 'PROPUESTA'
  | 'CONFIRMANDO'
  | 'CARGADA'
  | 'ERROR'
  | 'DESCARTADA'

export const ESTADO_SESION_LABELS: Record<EstadoSesionCarga, string> = {
  EN_REVISION: 'Revisión en curso',
  PROCESANDO: 'Procesando',
  FALTAN_DATOS: 'Faltan datos',
  PROPUESTA: 'Propuesta',
  CONFIRMANDO: 'Cargando líneas',
  CARGADA: 'Cargada',
  ERROR: 'Con error',
  DESCARTADA: 'Descartada',
}

export interface MensajeResultado {
  fila?: number
  campo?: string
  mensaje: string
}

export interface SesionCarga {
  id: number
  codigo: string
  estado: EstadoSesionCarga
  recepcionId: number | null
  revisionVenceEn: string | null
  usuarioId: string
  resultado: {
    mensaje?: string
    errores?: MensajeResultado[]
    advertencias?: MensajeResultado[]
    detalle?: { diferencias?: string[] } | null
  } | null
  creadoEn: string
}

export interface SesionAbierta {
  sesion: SesionCarga
  url: string
  token: string
  venceEn: string
}

export const cargaAsistidaService = {
  async disponible(): Promise<{ data: { disponible: boolean } }> {
    return api.get('carga-asistida/disponible').json()
  },
  async listarSesiones(recepcionId: number): Promise<{ data: SesionCarga[] }> {
    return api.get('carga-asistida/sesiones', { searchParams: { recepcionId: String(recepcionId) } }).json()
  },
  async obtenerSesion(id: number): Promise<{ data: SesionCarga }> {
    return api.get(`carga-asistida/sesiones/${id}`).json()
  },
  // Crea la sesión o continúa la revisión guardada del usuario (reabre la misma
  // revisión en DataNorm con un token nuevo). El token se usa solo para abrir
  // la pantalla de DataNorm y nunca se guarda.
  async abrir(recepcionId: number): Promise<{ data: SesionAbierta }> {
    return api.post('carga-asistida/sesiones', { json: { recepcionId } }).json()
  },
  async descartar(id: number): Promise<{ data: SesionCarga }> {
    return api.post(`carga-asistida/sesiones/${id}/descartar`).json()
  },
  async reintentar(id: number): Promise<{ data: SesionCarga }> {
    return api.post(`carga-asistida/sesiones/${id}/reintentar`).json()
  },
}

export const cargaAsistidaKeys = {
  all: ['carga-asistida'] as const,
  disponible: ['carga-asistida', 'disponible'] as const,
  sesiones: (recepcionId: number) => ['carga-asistida', 'sesiones', recepcionId] as const,
  sesion: (id: number) => ['carga-asistida', 'sesion', id] as const,
}

// ─── Panel de aprendizaje (proxy a DataNorm con el espacio de la empresa) ──

export const aprendizajeService = {
  async formatos(page: number): Promise<Paginado<FormatoAprendido>> {
    return api.get('carga-asistida/aprendizaje/formatos', { searchParams: { page: String(page), limit: '20' } }).json()
  },
  async alias(page: number): Promise<Paginado<Alias>> {
    return api.get('carga-asistida/aprendizaje/alias', { searchParams: { page: String(page), limit: '20' } }).json()
  },
  async uso(): Promise<{ data: Uso }> {
    return api.get('carga-asistida/aprendizaje/uso').json()
  },
  async estadoFormato(id: number, activo: boolean): Promise<void> {
    await api.patch(`carga-asistida/aprendizaje/formatos/${id}`, { json: { activo } })
  },
  async estadoAlias(id: number, activo: boolean): Promise<void> {
    await api.patch(`carga-asistida/aprendizaje/alias/${id}`, { json: { activo } })
  },
}

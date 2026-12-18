export type TipoEntidad =
  | 'CLIENTE_NACIONAL'
  | 'CLIENTE_EXTRANJERO'
  | 'NOTIFY'
  | 'CONSIGNATARIO'
  | 'NAVIERA'
  | 'AGENTE_ADUANA'
  | 'COMPANIA_EMBARQUE'
  | 'PROVEEDOR'
  | 'EMPRESA_TRANSPORTE'
  | 'PRODUCTOR'
  | 'EXPORTADORA'
  | 'PLANTA'
  | 'GESTOR_LOGISTICO'
  | 'PACKING'

export const TIPO_ENTIDAD_LABELS: Record<TipoEntidad, string> = {
  CLIENTE_NACIONAL: 'Cliente',
  CLIENTE_EXTRANJERO: 'Cliente Extranjero',
  NOTIFY: 'Notify',
  CONSIGNATARIO: 'Consignatario',
  NAVIERA: 'Naviera',
  AGENTE_ADUANA: 'Agente Aduana',
  COMPANIA_EMBARQUE: 'Compañía Embarque',
  PROVEEDOR: 'Proveedor',
  EMPRESA_TRANSPORTE: 'Empresa Transporte',
  PRODUCTOR: 'Productor',
  EXPORTADORA: 'Exportadora',
  PLANTA: 'Planta',
  GESTOR_LOGISTICO: 'Gestor Logístico',
  PACKING: 'Packing',
}

export const TIPOS_ENTIDAD_ORDEN: TipoEntidad[] = [
  'CLIENTE_NACIONAL',
  'PRODUCTOR',
  'PLANTA',
  'PACKING',
  'EMPRESA_TRANSPORTE',
  'COMPANIA_EMBARQUE',
  'PROVEEDOR',
  'CLIENTE_EXTRANJERO',
  'AGENTE_ADUANA',
  'CONSIGNATARIO',
  'NOTIFY',
  'NAVIERA',
  'EXPORTADORA',
  'GESTOR_LOGISTICO',
]

export interface PaisOption {
  id: number
  codigo: string
  descripcion: string
  esPaisNacional: boolean
}

export interface ComunaOption {
  id: number
  codigo: string
  descripcion: string
}

export interface DireccionItem {
  id: number
  codigo: string
  descripcion: string
  paisId: number
  comunaId: number | null
  direccion: string
  esPorDefecto: boolean
  latitud: string | number | null
  longitud: string | number | null
  puertoId: number | null
  pais: { id: number; codigo: string; descripcion: string }
  comuna: { id: number; codigo: string; descripcion: string } | null
  puerto: { id: number; codigo: string; descripcion: string } | null
}

// Notify / Consignatarios de un Cliente Extranjero (2026-11-05, rev.): OTRAS
// entidades en ese rol, en orden. El propio cliente actúa como tal si tiene el
// tipo NOTIFY/CONSIGNATARIO (va siempre primero en el Cierre).
export type RolRelacionCliente = 'NOTIFY' | 'CONSIGNATARIO'

export interface EntidadRelacionada {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string
  tipos: TipoEntidad[]
  activo?: boolean
  eliminadoEn?: string | null
}

export interface RelacionClienteItem {
  rol: RolRelacionCliente
  orden: number
  entidadId: number
  entidad: EntidadRelacionada
}

export interface ContactoItem {
  id: number
  codigo: string
  nombre: string
  rut: string | null
  whatsapp: string | null
  email: string | null
  telefono: string | null
  tipo: string | null
  esRepresentanteLegal: boolean
  // Comprador del Cliente (el Cierre preselecciona el primero).
  esComprador?: boolean
  esDocumental?: boolean
}

export interface EntidadListItem {
  id: number
  codigo: string
  descripcion: string
  razonSocial: string
  tipos: TipoEntidad[]
  activo: boolean
  creadoEn: string
  pais: { id: number; codigo: string; descripcion: string }
}

export interface EntidadDetalle {
  id: number
  codigo: string
  descripcion: string
  descripcionExtranjera: string | null
  razonSocial: string
  giro: string | null
  identificador: string | null
  email: string | null
  telefono: string | null
  codigoExterno: string | null
  csp: string | null
  // Nombre SAG del Packing (2026-12-17).
  nombreSag: string | null
  taxId: string | null
  activo: boolean
  tipos: TipoEntidad[]
  paisId: number
  pais: { id: number; codigo: string; descripcion: string; esPaisNacional: boolean }
  direcciones: DireccionItem[]
  contactos: ContactoItem[]
  relacionesComoCliente?: RelacionClienteItem[]
}

export interface EntidadListResponse {
  data: EntidadListItem[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}

export interface EntidadCreateInput {
  codigo: string
  descripcion: string
  descripcionExtranjera?: string
  razonSocial: string
  giro?: string
  identificador?: string
  paisId: number
  email?: string
  telefono?: string
  codigoExterno?: string
  csp?: string
  nombreSag?: string
  taxId?: string
  activo: boolean
  tipos: TipoEntidad[]
  notifyIds?: number[]
  consignatarioIds?: number[]
  // Productor que es su propio Packing (2026-12-17): se crea una Entidad
  // Packing aparte (mismo RUT) con estos datos, asociada al Productor.
  packingPropio?: PackingPropioInput
}

export interface PackingPropioInput {
  descripcion: string
  nombreSag: string
  csp: string
}

export interface DireccionCreateInput {
  codigo: string
  descripcion: string
  paisId: number
  comunaId?: number | null
  direccion: string
  esPorDefecto: boolean
  latitud?: number | null
  longitud?: number | null
  // Puerto asociado (opcional): define a qué puerto corresponde esta dirección;
  // usado para elegir la dirección del agente de aduana en la Guía de exportación.
  puertoId?: number | null
}

export interface ContactoCreateInput {
  codigo: string
  nombre: string
  rut?: string
  whatsapp?: string
  email?: string
  telefono?: string
  tipo?: string
  esRepresentanteLegal: boolean
  esComprador?: boolean
  esDocumental?: boolean
}

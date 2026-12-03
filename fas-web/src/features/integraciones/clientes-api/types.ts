// Clientes de la API Externa (Docs/api-externa.md §3).

export type EstadoClienteApi = 'ACTIVO' | 'INACTIVO' | 'REVOCADO' | 'EXPIRADO'

export interface ClienteApi {
  id: number
  nombre: string
  clientId: string
  endpoints: string[]
  maestros: string[]
  activo: boolean
  expiraEn: string | null
  ultimoUsoEn: string | null
  revocadoEn: string | null
  creadoEn: string
  creadoPorNombre?: string
  revocadoPorNombre?: string | null
  usuario: { id: string; nombre: string; email: string }
  estado: EstadoClienteApi
}

// Respuesta de crear / regenerar secreto: el secreto viene UNA sola vez.
export interface ClienteApiConSecreto extends ClienteApi {
  clientSecret: string
}

export interface CatalogoEndpoint {
  codigo: string
  etiqueta: string
  metodo: string
  ruta: string
  descripcion: string
  otorgable: boolean
}

export interface CatalogoMaestro {
  codigo: string
  descripcion: string
  grupo: string
  otorgable: boolean
}

export interface CatalogoClientesApi {
  endpoints: CatalogoEndpoint[]
  maestros: CatalogoMaestro[]
}

export interface ClienteApiInput {
  nombre: string
  usuarioId: string
  expiraEn: string | null
  endpoints: string[]
  maestros: string[]
}

export interface ClienteApiUpdateInput extends Partial<ClienteApiInput> {
  activo?: boolean
}

export interface UsuarioOpcion {
  id: string
  nombre: string
  email: string
}

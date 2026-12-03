import { api } from '@/lib/api'
import type {
  CatalogoClientesApi,
  ClienteApi,
  ClienteApiConSecreto,
  ClienteApiInput,
  ClienteApiUpdateInput,
  UsuarioOpcion,
} from './types'

export const clientesApiService = {
  async list(): Promise<{ data: ClienteApi[] }> {
    return api.get('config/clientes-api').json()
  },
  async catalogo(): Promise<{ data: CatalogoClientesApi }> {
    return api.get('config/clientes-api/catalogo').json()
  },
  async usuarios(): Promise<{ data: UsuarioOpcion[] }> {
    return api.get('config/clientes-api/usuarios').json()
  },
  async create(data: ClienteApiInput): Promise<{ data: ClienteApiConSecreto }> {
    return api.post('config/clientes-api', { json: data }).json()
  },
  async update(id: number, data: ClienteApiUpdateInput): Promise<{ data: ClienteApi }> {
    return api.patch(`config/clientes-api/${id}`, { json: data }).json()
  },
  async regenerarSecreto(id: number): Promise<{ data: ClienteApiConSecreto }> {
    return api.post(`config/clientes-api/${id}/regenerar-secreto`).json()
  },
  async revocar(id: number): Promise<{ data: ClienteApi }> {
    return api.post(`config/clientes-api/${id}/revocar`).json()
  },
}

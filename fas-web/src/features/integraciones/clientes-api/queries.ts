import { queryOptions } from '@tanstack/react-query'
import { clientesApiService } from './service'

export const clientesApiKeys = {
  all: ['clientes-api'] as const,
  list: () => ['clientes-api', 'list'] as const,
  catalogo: () => ['clientes-api', 'catalogo'] as const,
  usuarios: () => ['clientes-api', 'usuarios'] as const,
}

export function clientesApiListOptions() {
  return queryOptions({ queryKey: clientesApiKeys.list(), queryFn: () => clientesApiService.list(), staleTime: 15_000 })
}

export function catalogoClientesApiOptions() {
  return queryOptions({ queryKey: clientesApiKeys.catalogo(), queryFn: () => clientesApiService.catalogo(), staleTime: 5 * 60_000 })
}

export function usuariosClientesApiOptions(enabled: boolean) {
  return queryOptions({
    queryKey: clientesApiKeys.usuarios(),
    queryFn: () => clientesApiService.usuarios(),
    staleTime: 60_000,
    enabled,
  })
}

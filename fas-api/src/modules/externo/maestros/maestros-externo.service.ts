import { ValidationError } from '../../../shared/errors.js'
import * as repo from './maestros-externo.repository.js'
import type { MaestroExterno, MaestroQuery } from './maestros-externo.schema.js'

export async function listarMaestro(maestro: MaestroExterno, query: MaestroQuery) {
  if (query.especieId != null && !repo.maestroPorEspecie(maestro)) {
    throw new ValidationError(`El maestro "${maestro}" no admite el filtro especieId`)
  }
  const { data, total } = await repo.listarMaestro(maestro, query)
  return { data, meta: { total, page: query.page, limit: query.limit, totalPages: Math.ceil(total / query.limit) } }
}

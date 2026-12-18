import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import { findEntidadById } from '../../config/entidades/entidades.repository.js'
import * as repo from './packings.repository.js'
import type { PackingsReemplazarInput, PackingAgregarInput } from './packings.types.js'

// Packings del Productor (2026-12-17, "tal como Plantas"):
// relación editable que sugiere y acota el Packing de las líneas en la carga
// de stock de la Recepción y en la carga asistida.

async function validarProductor(entidadId: number) {
  const entidad = await findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))
  if (!entidad.tipos.includes('PRODUCTOR')) {
    throw new ValidationError('La entidad seleccionada no es de tipo Productor')
  }
}

async function validarPackings(packingIds: number[]) {
  const unicas = [...new Set(packingIds)]
  const packings = await repo.getEntidadesPacking(unicas)
  if (packings.length !== unicas.length) throw new ValidationError('Una o más packings seleccionados no existen')
  const invalida = packings.find((p) => !p.tipos.includes('PACKING') || !p.activo)
  if (invalida) throw new ValidationError(`La entidad "${invalida.descripcion}" no es un packing activo`)
  return unicas
}

export async function listarPackings(entidadId: number) {
  await validarProductor(entidadId)
  return repo.listPackingsDeProductor(entidadId)
}

export async function reemplazarPackings(entidadId: number, body: PackingsReemplazarInput, userId: string) {
  await validarProductor(entidadId)
  const packingIds = await validarPackings(body.packingIds)
  await repo.reemplazarPackings(entidadId, packingIds, userId)
  return repo.listPackingsDeProductor(entidadId)
}

export async function agregarPacking(entidadId: number, body: PackingAgregarInput, userId: string) {
  await validarProductor(entidadId)
  const [packingId] = await validarPackings([body.packingId])
  await repo.agregarPacking(entidadId, packingId, userId)
  return repo.listPackingsDeProductor(entidadId)
}

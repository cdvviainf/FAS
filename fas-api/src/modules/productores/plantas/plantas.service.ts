import { NotFoundError, ValidationError } from '../../../shared/errors.js'
import { findEntidadById } from '../../config/entidades/entidades.repository.js'
import * as repo from './plantas.repository.js'
import type { PlantasReemplazarInput, PlantaAgregarInput } from './plantas.types.js'

// Plantas habituales del Productor (D14, carga-asistida/fas-integracion.md §4.2):
// relación física y editable que acota y sugiere la planta en la cabecera de
// la Recepción.

async function validarProductor(entidadId: number) {
  const entidad = await findEntidadById(entidadId)
  if (!entidad) throw new NotFoundError('Entidad', String(entidadId))
  if (!entidad.tipos.includes('PRODUCTOR')) {
    throw new ValidationError('La entidad seleccionada no es de tipo Productor')
  }
}

async function validarPlantas(plantaIds: number[]) {
  const unicas = [...new Set(plantaIds)]
  const plantas = await repo.getEntidadesPlanta(unicas)
  if (plantas.length !== unicas.length) throw new ValidationError('Una o más plantas seleccionadas no existen')
  const invalida = plantas.find((p) => !p.tipos.includes('PLANTA') || !p.activo)
  if (invalida) throw new ValidationError(`La entidad "${invalida.descripcion}" no es una planta activa`)
  return unicas
}

export async function listarPlantas(entidadId: number) {
  await validarProductor(entidadId)
  return repo.listPlantasDeProductor(entidadId)
}

export async function reemplazarPlantas(entidadId: number, body: PlantasReemplazarInput, userId: string) {
  await validarProductor(entidadId)
  const plantaIds = await validarPlantas(body.plantaIds)
  await repo.reemplazarPlantas(entidadId, plantaIds, userId)
  return repo.listPlantasDeProductor(entidadId)
}

export async function agregarPlanta(entidadId: number, body: PlantaAgregarInput, userId: string) {
  await validarProductor(entidadId)
  const [plantaId] = await validarPlantas([body.plantaId])
  await repo.agregarPlanta(entidadId, plantaId, userId)
  return repo.listPlantasDeProductor(entidadId)
}

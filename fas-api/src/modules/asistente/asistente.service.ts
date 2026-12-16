import { manifiestoSchema, type Manifiesto } from '@agtechlive/contrato-asistente'
import { BusinessError, ForbiddenError } from '../../shared/errors.js'
import { corregirPallet } from './acciones/corregir-pallet.js'
import type { AccionAsistente } from './asistente.types.js'

// Acciones que FAS publica al Asistente OpsRelay (fas-integracion.md §5.3).
// `recepcion.cargar` se agrega en la 2.4b.
const ACCIONES: AccionAsistente[] = [corregirPallet]

export const VERSION_MANIFIESTO = '2026-12-16'

type Accesos = Map<string, 'SIN_ACCESO' | 'LECTURA' | 'TOTAL'> | undefined

function permitida(accion: AccionAsistente, accesos: Accesos) {
  const nivel = accesos?.get(accion.permiso.item) ?? 'SIN_ACCESO'
  return accion.permiso.nivel === 'LECTURA' ? nivel !== 'SIN_ACCESO' : nivel === 'TOTAL'
}

/** Manifiesto filtrado por los permisos del usuario del token (§2, R9 del Asistente). */
export function manifiesto(accesos: Accesos): Manifiesto {
  return manifiestoSchema.parse({
    version: VERSION_MANIFIESTO,
    sistema: { nombre: 'FAS' },
    acciones: ACCIONES.filter((a) => permitida(a, accesos)).map((a) => a.manifiesto),
  })
}

/** La acción pedida, si existe y el usuario tiene su permiso (404 / 403). */
export function accion(nombre: string, accesos: Accesos): AccionAsistente {
  const a = ACCIONES.find((x) => x.manifiesto.nombre === nombre)
  if (!a) throw new BusinessError('ACCION_DESCONOCIDA', `Acción desconocida: ${nombre}`, 404)
  if (!permitida(a, accesos)) throw new ForbiddenError('No tiene permiso para esta acción en FAS.')
  return a
}

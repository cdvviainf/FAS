import { manifiestoSchema, type Manifiesto } from '@agtechlive/contrato-asistente'
import { BusinessError, ForbiddenError } from '../../shared/errors.js'
import { corregirPallet } from './acciones/corregir-pallet.js'
import { recepcionCargar } from './acciones/recepcion-cargar.js'
import type { AccionAsistente, ContextoAccion } from './asistente.types.js'

// Acciones que FAS publica al Asistente OpsRelay (fas-integracion.md §5.3).
const ACCIONES: AccionAsistente[] = [recepcionCargar, corregirPallet]

export const VERSION_MANIFIESTO = '2026-12-16'

type Accesos = Map<string, 'SIN_ACCESO' | 'LECTURA' | 'TOTAL'> | undefined

function permitida(accion: AccionAsistente, accesos: Accesos) {
  const nivel = accesos?.get(accion.permiso.item) ?? 'SIN_ACCESO'
  return accion.permiso.nivel === 'LECTURA' ? nivel !== 'SIN_ACCESO' : nivel === 'TOTAL'
}

/**
 * Manifiesto filtrado por los permisos del usuario del token (§2, R9 del
 * Asistente) y por lo que la empresa tiene habilitado (ej. `recepcion.cargar`
 * exige la integración EXTRACCION).
 */
export async function manifiesto(accesos: Accesos, ctx: ContextoAccion): Promise<Manifiesto> {
  const acciones: AccionAsistente[] = []
  for (const a of ACCIONES) {
    if (permitida(a, accesos) && (!a.disponible || (await a.disponible(ctx)))) acciones.push(a)
  }
  return manifiestoSchema.parse({
    version: VERSION_MANIFIESTO,
    sistema: { nombre: 'FAS' },
    acciones: acciones.map((a) => a.manifiesto),
  })
}

/** La acción pedida, si existe y el usuario tiene su permiso (404 / 403). */
export function accion(nombre: string, accesos: Accesos): AccionAsistente {
  const a = ACCIONES.find((x) => x.manifiesto.nombre === nombre)
  if (!a) throw new BusinessError('ACCION_DESCONOCIDA', `Acción desconocida: ${nombre}`, 404)
  if (!permitida(a, accesos)) throw new ForbiddenError('No tiene permiso para esta acción en FAS.')
  return a
}

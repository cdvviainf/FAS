import type { Prisma } from '@prisma/client'
import { ValidationError } from './errors.js'
import { LOCK_NAMESPACE_INSTRUCTIVO_EMBALAJE_VINCULO } from './advisory-locks.js'

// Exclusividad del Instructivo de Embalaje (2026-12-01, FAS-OCIE-R1-001/002,
// Docs/compras.md §4.2 supersesión 2026-11-30): un Instructivo respalda UNA OC
// (oc_instructivos_embalaje) o UNA Recepción de Proceso
// (recepcion_instructivos_embalaje), nunca ambas, y no se elimina mientras
// tenga una OC activa. Cada tabla puente tiene su propio único, pero ninguno
// cruza las dos tablas: la serialización entre OC, Recepción y eliminación la
// da este advisory lock por instructivoId, y las revalidaciones de abajo se
// hacen DESPUÉS de tomarlo, dentro de la transacción que escribe. Los
// pre-checks de los services se mantienen solo por el mensaje amigable.

type Tx = Prisma.TransactionClient

// Lock en orden ascendente para que dos transacciones con conjuntos
// solapados no se bloqueen mutuamente (deadlock).
export async function lockInstructivosVinculo(tx: Tx, instructivoIds: number[]): Promise<void> {
  const ids = Array.from(new Set(instructivoIds)).sort((a, b) => a - b)
  for (const id of ids) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_INSTRUCTIVO_EMBALAJE_VINCULO}::int, ${id}::int)`
  }
}

function numeros(instructivos: { numero: number }[]): string {
  return instructivos.map((i) => `N° ${i.numero}`).join(', ')
}

// OC (crear/editar con instructivoIds): bajo lock, los Instructivos siguen
// vigentes, son del productor de la OC, no están en una Recepción de Proceso
// activa ni vinculados a otra OC.
export async function revalidarInstructivosParaOc(
  tx: Tx,
  instructivoIds: number[],
  entidadProductorId: number,
  ordenCompraId?: number,
): Promise<void> {
  const ids = Array.from(new Set(instructivoIds))
  if (ids.length === 0) return
  const vigentes = await tx.instructivoEmbalaje.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    select: { id: true, numero: true, entidadProductorId: true },
  })
  if (vigentes.length !== ids.length) {
    throw new ValidationError('Uno o más Instructivos de Embalaje seleccionados ya no existen o fueron eliminados')
  }
  const otroProductor = vigentes.filter((i) => i.entidadProductorId !== entidadProductorId)
  if (otroProductor.length > 0) {
    throw new ValidationError(`El Instructivo de Embalaje ${numeros(otroProductor)} no pertenece al productor de la Orden de Compra`)
  }
  const enRecepcion = await tx.recepcionInstructivoEmbalaje.findMany({
    where: { instructivoId: { in: ids }, recepcion: { eliminadoEn: null } },
    select: { instructivo: { select: { numero: true } } },
  })
  if (enRecepcion.length > 0) {
    throw new ValidationError(
      `El Instructivo de Embalaje ${numeros(enRecepcion.map((r) => r.instructivo))} ya fue usado en una Recepción de Proceso y no puede respaldar una Orden de Compra`,
    )
  }
  const enOtraOc = await tx.ordenCompraInstructivoEmbalaje.findMany({
    where: {
      instructivoId: { in: ids },
      ordenCompra: { eliminadoEn: null },
      ...(ordenCompraId != null ? { ordenCompraId: { not: ordenCompraId } } : {}),
    },
    select: { instructivo: { select: { numero: true } }, ordenCompra: { select: { numero: true } } },
  })
  if (enOtraOc.length > 0) {
    const v = enOtraOc[0]
    throw new ValidationError(`El Instructivo de Embalaje N° ${v.instructivo.numero} ya está asociado a la Orden de Compra ${v.ordenCompra.numero}`)
  }
}

// Recepción de Proceso (crear): bajo lock, los Instructivos siguen vigentes y
// ninguno respalda una OC activa.
export async function revalidarInstructivosParaRecepcionProceso(tx: Tx, instructivoIds: number[]): Promise<void> {
  const ids = Array.from(new Set(instructivoIds))
  if (ids.length === 0) return
  const vigentes = await tx.instructivoEmbalaje.count({ where: { id: { in: ids }, eliminadoEn: null } })
  if (vigentes !== ids.length) {
    throw new ValidationError('Uno o más Instructivos de Embalaje seleccionados ya no existen o fueron eliminados')
  }
  const conOc = await tx.ordenCompraInstructivoEmbalaje.findMany({
    where: { instructivoId: { in: ids }, ordenCompra: { eliminadoEn: null } },
    select: { instructivo: { select: { numero: true } } },
  })
  if (conOc.length > 0) {
    throw new ValidationError(
      `El Instructivo de Embalaje ${numeros(conOc.map((c) => c.instructivo))} está asociado a una Orden de Compra: recepciónelo con la OC`,
    )
  }
}

// Editar el Instructivo (FAS-OCIE-R2-003, 2026-12-01): bajo lock, si respalda
// una OC activa, el nuevo productor debe ser el de esa OC (Docs/compras.md
// §4.2: mismo entidadProductorId).
export async function revalidarProductorInstructivoConOc(
  tx: Tx,
  instructivoId: number,
  nuevoProductorId: number,
): Promise<void> {
  const vinculo = await tx.ordenCompraInstructivoEmbalaje.findFirst({
    where: { instructivoId, ordenCompra: { eliminadoEn: null } },
    select: { ordenCompra: { select: { numero: true, entidadProductorId: true } } },
  })
  if (vinculo && vinculo.ordenCompra.entidadProductorId !== nuevoProductorId) {
    throw new ValidationError(
      `El Instructivo respalda la Orden de Compra ${vinculo.ordenCompra.numero} de otro productor: desvincúlelo de la OC antes de cambiar el productor`,
    )
  }
}

// Editar la OC sin reenviar instructivoIds (FAS-OCIE-R2-003): si cambia el
// productor, los Instructivos ya vinculados deben ser del nuevo productor.
export async function revalidarInstructivosVinculadosAOc(
  tx: Tx,
  ordenCompraId: number,
  nuevoProductorId: number,
): Promise<void> {
  const vinculos = await tx.ordenCompraInstructivoEmbalaje.findMany({
    where: { ordenCompraId },
    select: { instructivoId: true },
  })
  if (vinculos.length === 0) return
  const ids = vinculos.map((v) => v.instructivoId)
  await lockInstructivosVinculo(tx, ids)
  const otroProductor = await tx.instructivoEmbalaje.findMany({
    where: { id: { in: ids }, entidadProductorId: { not: nuevoProductorId } },
    select: { numero: true },
  })
  if (otroProductor.length > 0) {
    throw new ValidationError(
      `La Orden de Compra está respaldada por el Instructivo de Embalaje ${numeros(otroProductor)} de otro productor: quítelo antes de cambiar el productor`,
    )
  }
}

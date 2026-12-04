import { Prisma } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import { filtroTemporadaActiva, temporadaDelRegistro } from '../../../shared/temporada-documento.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ValidationError } from '../../../shared/errors.js'
import { LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO } from '../../../shared/advisory-locks.js'
import type {
  OrdenCompraMaterialCreateInput,
  OrdenCompraMaterialUpdateInput,
  OrdenCompraMaterialLineaCreateInput,
  OrdenCompraMaterialLineaUpdateInput,
} from './ordenes-compra.types.js'

const entidadSelect = { id: true, codigo: true, descripcion: true, razonSocial: true }
const mantenedorSelect = { id: true, codigo: true, descripcion: true }

const includeDetalle = {
  entidadProveedor: { select: entidadSelect },
  moneda: { select: mantenedorSelect },
  formaPago: { select: mantenedorSelect },
  condicionPago: { select: { id: true, codigo: true, descripcion: true } },
  lineas: {
    where: { eliminadoEn: null },
    include: { articulo: { select: { id: true, codigo: true, descripcion: true, unidad: { select: mantenedorSelect } } } },
    orderBy: { id: 'asc' as const },
  },
  cuotasPago: { orderBy: { id: 'asc' as const } },
  movimientos: {
    where: { eliminadoEn: null },
    // movimientoReverso: recepción anulada (R24) — no cuenta como recibida.
    select: { id: true, estado: true, fechaMovimiento: true, movimientoReverso: { select: { id: true } } },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.OrdenCompraMaterialInclude

export async function listOrdenesCompraMaterial(page: number, limit: number, entidadProveedorId?: number, estado?: string) {
  const where: Prisma.OrdenCompraMaterialWhereInput = {
    eliminadoEn: null,
    // Temporada del selector superior (2026-11-16).
    ...filtroTemporadaActiva(),
    ...(entidadProveedorId ? { entidadProveedorId } : {}),
    ...(estado ? { estado: estado as 'BORRADOR' | 'EMITIDA' | 'RECEPCIONADA' } : {}),
  }

  const [data, total] = await Promise.all([
    prisma.ordenCompraMaterial.findMany({
      where,
      include: {
        entidadProveedor: { select: entidadSelect },
        moneda: { select: mantenedorSelect },
      },
      orderBy: { id: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.ordenCompraMaterial.count({ where }),
  ])

  return { data, total }
}

export async function getOrdenCompraMaterialById(id: number) {
  return prisma.ordenCompraMaterial.findFirst({ where: { id, eliminadoEn: null }, include: includeDetalle })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any

// R20: a diferencia de la OC de fruta (editable hasta la Recepción), acá
// BORRADOR es el único estado editable — EMITIDA ya bloquea cabecera y
// líneas (decisión de negocio, 2026-09-03, ver materiales.md R20).
async function lockYVerificarBorrador(tx: Tx, ordenCompraMaterialId: number): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO}::int, ${ordenCompraMaterialId}::int)`
  const actual = await tx.ordenCompraMaterial.findFirst({ where: { id: ordenCompraMaterialId, eliminadoEn: null }, select: { estado: true } })
  if (!actual) throw new ValidationError('La Orden de Compra de Materiales ya no existe')
  if (actual.estado !== 'BORRADOR') {
    throw new ValidationError('La Orden de Compra de Materiales ya fue emitida y no puede editarse')
  }
}

// R20 (eliminación): a diferencia de editar (solo BORRADOR), eliminar también
// admite EMITIDA — pero solo si no tiene un Movimiento activo (BORRADOR o
// CONFIRMADO, no eliminado) vinculado; RECEPCIONADA sigue bloqueada siempre
// (OCM-QA-002, ronda 1). Bajo el mismo lock que lockYVerificarBorrador para
// serializar contra la vinculación de un Movimiento (materiales/movimientos.
// repository.ts, R22).
//
// MAT-R24-001 (QA ronda 1): un Movimiento CONFIRMADO ya anulado (tiene
// `movimientoReverso`, R24) sigue con `eliminadoEn = null` a propósito — no
// se borra nunca, queda intacto para el kardex — pero su efecto en stock ya
// se revirtió, así que NO debe seguir contando como "activo" para bloquear
// la eliminación de la OC (si no, una OC revertida a EMITIDA nunca sería
// eliminable, incumpliendo R24/CA31).
async function lockYVerificarEliminable(tx: Tx, ordenCompraMaterialId: number): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO}::int, ${ordenCompraMaterialId}::int)`
  const actual = await tx.ordenCompraMaterial.findFirst({
    where: { id: ordenCompraMaterialId, eliminadoEn: null },
    select: {
      estado: true,
      movimientos: {
        where: { eliminadoEn: null },
        select: { id: true, movimientoReverso: { select: { id: true } } },
      },
    },
  })
  if (!actual) throw new ValidationError('La Orden de Compra de Materiales ya no existe')
  if (actual.estado === 'RECEPCIONADA') {
    throw new ValidationError('La Orden de Compra de Materiales ya fue recepcionada y no puede eliminarse')
  }
  const movimientosActivos = actual.movimientos.filter(
    (m: { id: number; movimientoReverso: { id: number } | null }) => !m.movimientoReverso,
  )
  if (movimientosActivos.length > 0) {
    throw new ValidationError('La Orden de Compra de Materiales tiene un Movimiento activo vinculado y no puede eliminarse')
  }
}

// R21: solo condiciones con cuotas 100% PORCENTAJE — sin MONTO_UNITARIO
// (esa variante es específica de fruta por caja/kilo). Devuelve el snapshot
// a crear; lanza si la condición tiene alguna cuota MONTO_UNITARIO.
async function cuotasDesdeCondicionPago(tx: Tx, condicionPagoId: number | null | undefined) {
  if (!condicionPagoId) return []
  const condicionPago = await tx.condicionPago.findFirst({
    where: { id: condicionPagoId, eliminadoEn: null },
    include: { cuotas: true },
  })
  if (!condicionPago) return []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (condicionPago.cuotas.some((c: any) => c.tipoValor !== 'PORCENTAJE')) {
    throw new ValidationError('La condición de pago seleccionada tiene una cuota por unidad (caja/kilo) — no aplica a Materiales (R21)')
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return condicionPago.cuotas.map((c: any) => ({
    fechaReferencia: c.fechaReferencia,
    plazoDias: c.plazoDias,
    porcentaje: c.porcentaje,
    descripcion: c.descripcion,
  }))
}

// Numeración OCM-{AAAA}-{NNNN} (R23) — namespace propio, no coordina con
// nada más (mismo criterio que LOCK_NAMESPACE_ORDEN_COMPRA en
// compras/ordenes-compra.repository.ts, no compartido en advisory-locks.ts).
const LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_NUMERO = 490245

export async function createOrdenCompraMaterial(data: OrdenCompraMaterialCreateInput, creadoPor: string) {
  const anio = (data.fecha ?? new Date()).getFullYear()
  const prefijo = `OCM-${anio}-`
  // Temporada (2026-11-16): la del selector superior (raíz sin padre).
  const temporadaId = await temporadaDelRegistro(data.fecha ?? new Date())

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_NUMERO}::int, ${anio}::int)`

    const total = await tx.ordenCompraMaterial.count({ where: { numero: { startsWith: prefijo } } })
    const numero = `${prefijo}${String(total + 1).padStart(4, '0')}`
    const cuotasPago = await cuotasDesdeCondicionPago(tx, data.condicionPagoId)

    return tx.ordenCompraMaterial.create({
      data: {
        // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
        // este valor con la empresa activa del contexto.
        empresaId: getEmpresaIdActual()!,
        ...data,
        temporadaId,
        numero,
        creadoPor,
        cuotasPago: { create: cuotasPago },
      },
      include: includeDetalle,
    })
  })
}

export async function updateOrdenCompraMaterial(id: number, data: OrdenCompraMaterialUpdateInput, actualizadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, id)
    if (data.condicionPagoId !== undefined) {
      const actual = await tx.ordenCompraMaterial.findUniqueOrThrow({ where: { id }, select: { condicionPagoId: true } })
      if (data.condicionPagoId !== actual.condicionPagoId) {
        const cuotasPago = await cuotasDesdeCondicionPago(tx, data.condicionPagoId)
        await tx.ordenCompraMaterialCuotaPago.deleteMany({ where: { ordenCompraMaterialId: id } })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await tx.ordenCompraMaterialCuotaPago.createMany({ data: cuotasPago.map((c: any) => ({ ordenCompraMaterialId: id, ...c })) })
      }
    }
    return tx.ordenCompraMaterial.update({
      where: { id },
      data: { ...data, actualizadoPor },
      include: includeDetalle,
    })
  })
}

export async function emitirOrdenCompraMaterial(id: number) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, id)
    const lineas = await tx.ordenCompraMaterialLinea.count({ where: { ordenCompraMaterialId: id, eliminadoEn: null } })
    if (lineas === 0) throw new ValidationError('La Orden de Compra debe tener al menos una línea para emitirse')
    return tx.ordenCompraMaterial.update({
      where: { id },
      data: { estado: 'EMITIDA' },
      include: includeDetalle,
    })
  })
}

export async function softDeleteOrdenCompraMaterial(id: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarEliminable(tx, id)
    return tx.ordenCompraMaterial.update({
      where: { id },
      data: { eliminadoEn: new Date(), eliminadoPor },
    })
  })
}

function calcularMonto(cantidad: number, precioUnitario: number): Prisma.Decimal {
  return new Prisma.Decimal(cantidad).mul(precioUnitario)
}

export async function addLinea(ordenCompraMaterialId: number, data: OrdenCompraMaterialLineaCreateInput) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, ordenCompraMaterialId)
    return tx.ordenCompraMaterialLinea.create({
      data: {
        ordenCompraMaterialId,
        articuloId: data.articuloId,
        cantidad: data.cantidad,
        precioUnitario: data.precioUnitario,
        monto: calcularMonto(data.cantidad, data.precioUnitario),
      },
      include: { articulo: { select: { id: true, codigo: true, descripcion: true } } },
    })
  })
}

export async function getLineaById(id: number) {
  return prisma.ordenCompraMaterialLinea.findFirst({ where: { id, eliminadoEn: null }, select: { id: true, ordenCompraMaterialId: true } })
}

export async function updateLinea(ordenCompraMaterialId: number, id: number, data: OrdenCompraMaterialLineaUpdateInput) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, ordenCompraMaterialId)
    return tx.ordenCompraMaterialLinea.update({
      where: { id },
      data: {
        articuloId: data.articuloId,
        cantidad: data.cantidad,
        precioUnitario: data.precioUnitario,
        monto: calcularMonto(data.cantidad, data.precioUnitario),
      },
      include: { articulo: { select: { id: true, codigo: true, descripcion: true } } },
    })
  })
}

// Soft delete (2026-12-04).
export async function removeLinea(id: number, ordenCompraMaterialId: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, ordenCompraMaterialId)
    await tx.ordenCompraMaterialLinea.update({ where: { id }, data: { eliminadoEn: new Date(), eliminadoPor } })
  })
}

// ─── Validación de referencias ───────────────────────────────────────────────

// ─── Recepción contra OC (2026-12-01, materiales.md R22 — parciales) ─────────

// Cantidad recibida por artículo: suma de los Movimientos CONFIRMADOS
// vinculados a la OC que NO fueron anulados (sin movimientoReverso, R24). Los
// BORRADOR no cuentan — todavía no aplicaron efecto en stock. Acepta `tx` para
// leer dentro de la transacción de confirmar/cerrar (bajo el lock de la OC).
export async function getRecibidoPorArticulo(client: Tx, ordenCompraMaterialId: number): Promise<Map<number, Prisma.Decimal>> {
  const filas = await client.movimientoDetalle.groupBy({
    by: ['articuloId'],
    where: {
      eliminadoEn: null,
      movimiento: {
        ordenCompraMaterialId,
        eliminadoEn: null,
        estado: 'CONFIRMADO',
        movimientoReverso: { is: null },
      },
    },
    _sum: { cantidad: true },
  })
  return new Map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    filas.map((f: any) => [f.articuloId as number, new Prisma.Decimal(f._sum.cantidad ?? 0)]),
  )
}

export interface ResumenRecepcionArticulo {
  articuloId: number
  cantidadOc: Prisma.Decimal
  // Precio ponderado de las líneas de la OC de ese artículo (normalmente una).
  precioUnitario: Prisma.Decimal
}

// Agrupa las líneas de la OC por artículo (una OC puede repetir un artículo en
// varias líneas; la recepción y el tope se controlan por artículo).
export function agruparLineasOcPorArticulo(
  lineas: { articuloId: number; cantidad: Prisma.Decimal; precioUnitario: Prisma.Decimal }[],
): Map<number, ResumenRecepcionArticulo> {
  const acc = new Map<number, { cantidad: Prisma.Decimal; valor: Prisma.Decimal }>()
  for (const l of lineas) {
    const previo = acc.get(l.articuloId) ?? { cantidad: new Prisma.Decimal(0), valor: new Prisma.Decimal(0) }
    acc.set(l.articuloId, {
      cantidad: previo.cantidad.plus(l.cantidad),
      valor: previo.valor.plus(new Prisma.Decimal(l.cantidad).mul(l.precioUnitario)),
    })
  }
  const out = new Map<number, ResumenRecepcionArticulo>()
  for (const [articuloId, { cantidad, valor }] of acc) {
    out.set(articuloId, {
      articuloId,
      cantidadOc: cantidad,
      precioUnitario: cantidad.gt(0) ? valor.div(cantidad).toDecimalPlaces(6) : new Prisma.Decimal(0),
    })
  }
  return out
}

export async function getToleranciaRecepcionPct(client: Tx, empresaId: number): Promise<Prisma.Decimal> {
  const empresa = await client.empresa.findUnique({ where: { id: empresaId }, select: { toleranciaRecepcionMaterialesPct: true } })
  return new Prisma.Decimal(empresa?.toleranciaRecepcionMaterialesPct ?? 0)
}

// Tope recibible por artículo = cantidad OC × (1 + tolerancia/100).
export function topeRecepcion(cantidadOc: Prisma.Decimal, toleranciaPct: Prisma.Decimal): Prisma.Decimal {
  return cantidadOc.mul(new Prisma.Decimal(1).plus(toleranciaPct.div(100))).toDecimalPlaces(3)
}

// Cerrar recepción a mano (R22): la OC EMITIDA con al menos una recepción
// confirmada pasa a RECEPCIONADA aunque quede saldo pendiente. Bajo el mismo
// lock de la OC que confirmar/anular, para no cerrar a medio confirmar.
export async function cerrarRecepcionOrdenCompraMaterial(id: number, actualizadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO}::int, ${id}::int)`
    const oc = await tx.ordenCompraMaterial.findFirst({ where: { id, eliminadoEn: null }, select: { estado: true } })
    if (!oc) throw new ValidationError('La Orden de Compra de Materiales ya no existe')
    if (oc.estado !== 'EMITIDA') {
      throw new ValidationError('Solo se puede cerrar la recepción de una Orden de Compra de Materiales EMITIDA (R22)')
    }
    const borrador = await tx.movimiento.findFirst({
      where: { ordenCompraMaterialId: id, eliminadoEn: null, estado: 'BORRADOR' },
      select: { id: true },
    })
    if (borrador) {
      throw new ValidationError(`La Orden de Compra tiene el Movimiento #${borrador.id} en borrador — confírmalo o elimínalo antes de cerrar la recepción (R22)`)
    }
    const recibido = await getRecibidoPorArticulo(tx, id)
    if (recibido.size === 0) {
      throw new ValidationError('La Orden de Compra no tiene recepciones confirmadas — si no se recibirá, elimínala en vez de cerrarla (R22)')
    }
    return tx.ordenCompraMaterial.update({
      where: { id },
      data: { estado: 'RECEPCIONADA', actualizadoPor },
      include: includeDetalle,
    })
  })
}

// OCs elegibles para recepcionar (combo del Movimiento): EMITIDAS, de
// cualquier temporada (una OC de la temporada anterior puede llegar después).
export async function listOrdenesCompraParaRecepcion(entidadProveedorId?: number) {
  return prisma.ordenCompraMaterial.findMany({
    where: {
      eliminadoEn: null,
      estado: 'EMITIDA',
      ...(entidadProveedorId ? { entidadProveedorId } : {}),
    },
    select: {
      id: true,
      numero: true,
      fecha: true,
      entidadProveedorId: true,
      entidadProveedor: { select: entidadSelect },
    },
    orderBy: { id: 'desc' },
    take: 500,
  })
}

export async function getOrdenCompraParaRecepcion(id: number) {
  return prisma.ordenCompraMaterial.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      id: true,
      numero: true,
      estado: true,
      empresaId: true,
      entidadProveedorId: true,
      entidadProveedor: { select: entidadSelect },
      lineas: {
        where: { eliminadoEn: null },
        select: {
          articuloId: true,
          cantidad: true,
          precioUnitario: true,
          articulo: { select: { id: true, codigo: true, descripcion: true, unidad: { select: mantenedorSelect } } },
        },
        orderBy: { id: 'asc' as const },
      },
    },
  })
}

export async function getEntidadProveedor(id: number) {
  return prisma.entidad.findFirst({ where: { id, eliminadoEn: null, activo: true }, select: { id: true, tipos: true } })
}

export async function getMoneda(id: number) {
  return prisma.moneda.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getFormaPago(id: number) {
  return prisma.formaPago.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getCondicionPago(id: number) {
  return prisma.condicionPago.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true, tipo: true } })
}

export async function getArticuloActivo(id: number) {
  return prisma.articulo.findFirst({ where: { id, activo: true }, select: { id: true } })
}

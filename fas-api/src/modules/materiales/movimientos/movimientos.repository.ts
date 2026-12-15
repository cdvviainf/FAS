import { prisma } from '../../../lib/prisma.js'
import { filtroTemporadaActiva, temporadaDelRegistro } from '../../../shared/temporada-documento.js'
import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ValidationError } from '../../../shared/errors.js'
import { LOCK_NAMESPACE_MOVIMIENTO_PROCESO, LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO, LOCK_NAMESPACE_SALDO_TERCERO_ENTIDAD } from '../../../shared/advisory-locks.js'
import * as ocRepo from '../ordenes-compra/ordenes-compra.repository.js'
import type { MovimientoCabeceraConfirmadoInput, MovimientoCreateInput, MovimientoDetalleInput, MovimientoListFilters, MovimientoUpdateInput } from './movimientos.types.js'

const includeDetalle = {
  tipoMovimiento: {
    select: {
      id: true, codigo: true, descripcion: true, clase: true, emiteDTE: true,
      requierePrecio: true, entidadRelacionada: true, activo: true, modulos: true,
      requiereOC: true,
    },
  },
  ordenCompraMaterial: { select: { id: true, numero: true, estado: true, entidadProveedorId: true } },
  entidad: { select: { id: true, codigo: true, descripcion: true, razonSocial: true } },
  transporteEntidad: { select: { id: true, codigo: true, descripcion: true, razonSocial: true } },
  bodegaOrigen: { select: { id: true, codigo: true, descripcion: true } },
  bodegaDestino: { select: { id: true, codigo: true, descripcion: true } },
  detalle: {
    where: { eliminadoEn: null },
    include: { articulo: { select: { id: true, codigo: true, descripcion: true } } },
  },
  // R23: permite al frontend saber si esta recepción ya fue anulada
  // (movimientoReverso != null) sin una consulta aparte.
  movimientoReverso: { select: { id: true } },
} satisfies Prisma.MovimientoInclude

function buildWhere(filters: MovimientoListFilters): Prisma.MovimientoWhereInput {
  return {
    eliminadoEn: null,
    ...(filters.tipoMovimientoId ? { tipoMovimientoId: filters.tipoMovimientoId } : {}),
    ...(filters.estado ? { estado: filters.estado } : {}),
    ...(filters.bodegaId
      ? { OR: [{ bodegaOrigenId: filters.bodegaId }, { bodegaDestinoId: filters.bodegaId }] }
      : {}),
    ...((filters.fechaDesde || filters.fechaHasta)
      ? {
          fechaMovimiento: {
            ...(filters.fechaDesde ? { gte: new Date(filters.fechaDesde) } : {}),
            ...(filters.fechaHasta ? { lte: new Date(`${filters.fechaHasta}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
    ...(filters.elegibleProforma
      ? {
          estado: 'CONFIRMADO' as const,
          tipoMovimiento: { clase: 'SALIDA' as const, generaProforma: true },
          proformasMaterial: { none: { estado: { not: 'ANULADA' as const } } },
        }
      : {}),
  }
}

export async function listMovimientos(filters: MovimientoListFilters) {
  const { page = 1, limit = 20 } = filters
  // Solo el LISTADO filtra por la temporada del selector superior (2026-11-16);
  // Kardex/PMP/saldos son continuos entre temporadas.
  const where = { ...buildWhere(filters), ...filtroTemporadaActiva() }
  const [data, total] = await Promise.all([
    prisma.movimiento.findMany({
      where,
      include: includeDetalle,
      orderBy: { fechaMovimiento: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.movimiento.count({ where }),
  ])
  return { data, total }
}

export async function getMovimientoById(id: number) {
  return prisma.movimiento.findFirst({ where: { id, eliminadoEn: null }, include: includeDetalle })
}

// Select propio para armar el payload de la Guía de Despacho DTE (facturacion/
// mappers/movimiento.mapper.ts) — trae indTrasladoSii y el RUT (identificador)
// de la entidad, que list/getById no necesitan y por eso no están en
// `includeDetalle` (no hay que inflar la respuesta HTTP normal del Movimiento).
export async function getMovimientoParaDte(id: number) {
  return prisma.movimiento.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      id: true,
      estado: true,
      entidadId: true,
      choferRut: true,
      choferNombre: true,
      placaCamion: true,
      placaRemolque: true,
      tipoMovimiento: { select: { emiteDTE: true, indTrasladoSii: true } },
      transporteEntidad: { select: { razonSocial: true, identificador: true } },
      detalle: { where: { eliminadoEn: null }, select: { cantidad: true, articulo: { select: { descripcion: true } } } },
    },
  })
}

// ─── Validación de referencias ───────────────────────────────────────────────

export async function getTipoMovimientoActivo(id: number) {
  return prisma.tipoMovimiento.findFirst({ where: { id, activo: true } })
}

export async function getArticulosPorIds(ids: number[]) {
  return prisma.articulo.findMany({
    where: { id: { in: ids } },
    select: { id: true, tipo: true, controlaStock: true, activo: true },
  })
}

export async function getEntidadActiva(id: number) {
  return prisma.entidad.findFirst({ where: { id, eliminadoEn: null, activo: true } })
}

// materiales.md R22 — pre-check amigable (no bloqueado) desde el service;
// la autoridad real vuelve a leer esto bajo lock en
// validarYCerrarOrdenCompraMaterial (dentro de confirmarMovimientoTransaccional).
export async function getOrdenCompraMaterialActiva(id: number) {
  return prisma.ordenCompraMaterial.findFirst({
    where: { id, eliminadoEn: null },
    select: { id: true, estado: true, entidadProveedorId: true },
  })
}

// ─── Cabecera: crear / editar / eliminar (borrador) ──────────────────────────

export async function createMovimientoBorrador(data: MovimientoCreateInput, userId: string) {
  // Temporada (2026-11-16): la del selector superior (raíz sin padre).
  const temporadaId = await temporadaDelRegistro(new Date(data.fechaMovimiento))
  return prisma.movimiento.create({
    data: {
      // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
      // este valor con la empresa activa del contexto.
      empresaId: getEmpresaIdActual()!,
      temporadaId,
      tipoMovimientoId: data.tipoMovimientoId,
      fechaMovimiento: new Date(data.fechaMovimiento),
      usuarioId: userId,
    },
    include: includeDetalle,
  })
}

// Re-verifica bajo lock que el movimiento siga existiendo y en BORRADOR —
// serializa contra `confirmarMovimientoTransaccional` y contra sí misma
// (mismo motivo que `lockYVerificarEditable` en ordenes-compra.repository.ts):
// sin esto, una edición de línea concurrente con un "confirmar" podría
// aplicar el motor de PMP sobre un detalle a medio escribir.
async function lockYVerificarBorrador(tx: Tx, movimientoId: number): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_MOVIMIENTO_PROCESO}::int, ${movimientoId}::int)`
  const actual = await tx.movimiento.findFirst({ where: { id: movimientoId, eliminadoEn: null }, select: { estado: true } })
  if (!actual) throw new ValidationError('El movimiento ya no existe')
  if (actual.estado !== 'BORRADOR') throw new ValidationError('El movimiento ya fue confirmado y no puede editarse')
}

export async function updateMovimientoHeader(id: number, data: MovimientoUpdateInput) {
  const { fechaMovimiento, horaSalida, horaEstimadaLlegada, ...resto } = data
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, id)
    return tx.movimiento.update({
      where: { id },
      data: {
        ...resto,
        ...(fechaMovimiento !== undefined ? { fechaMovimiento: new Date(fechaMovimiento) } : {}),
        ...(horaSalida !== undefined ? { horaSalida: horaSalida ? new Date(horaSalida) : null } : {}),
        ...(horaEstimadaLlegada !== undefined
          ? { horaEstimadaLlegada: horaEstimadaLlegada ? new Date(horaEstimadaLlegada) : null }
          : {}),
      },
      include: includeDetalle,
    })
  })
}

// Cabecera de un movimiento CONFIRMADO (2026-12-15): solo fecha, guía de
// referencia y observación. Bajo el mismo lock de proceso que confirmar/editar;
// re-verifica el estado dentro de la transacción. La auditoría (EDITAR con
// antes/después) la registra la extensión de Prisma.
export async function updateCabeceraConfirmado(id: number, data: MovimientoCabeceraConfirmadoInput) {
  const { fechaMovimiento, ...resto } = data
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_MOVIMIENTO_PROCESO}::int, ${id}::int)`
    const actual = await tx.movimiento.findFirst({ where: { id, eliminadoEn: null }, select: { estado: true } })
    if (!actual) throw new ValidationError('El movimiento ya no existe')
    if (actual.estado !== 'CONFIRMADO') throw new ValidationError('El movimiento no está confirmado: edítalo desde el formulario normal')
    return tx.movimiento.update({
      where: { id },
      data: {
        ...resto,
        ...(fechaMovimiento !== undefined ? { fechaMovimiento: new Date(fechaMovimiento) } : {}),
      },
      include: includeDetalle,
    })
  })
}

export async function softDeleteMovimiento(id: number, eliminadoPor: string) {
  await prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, id)
    await tx.movimiento.update({ where: { id }, data: { eliminadoEn: new Date(), eliminadoPor } })
  })
}

// ─── Detalle: CRUD de líneas (sin efecto en SaldoArticulo — eso ocurre solo
// al confirmar) ───────────────────────────────────────────────────────────────

const detalleSelect = {
  include: { articulo: { select: { id: true, codigo: true, descripcion: true } } },
} satisfies { include: Prisma.MovimientoDetalleInclude }

export async function addLineaDetalle(movimientoId: number, data: MovimientoDetalleInput) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, movimientoId)
    return tx.movimientoDetalle.create({
      data: { movimientoId, articuloId: data.articuloId, cantidad: data.cantidad, precioUnitario: data.precioUnitario ?? null },
      ...detalleSelect,
    })
  })
}

// Inserción en bloque de líneas (importación desde Excel): un solo lock +
// re-verificación de BORRADOR y luego `createMany`, para que la carga masiva sea
// atómica respecto de un "confirmar" concurrente (mismo lock que addLineaDetalle).
export async function addLineasDetalleBulk(
  movimientoId: number,
  lineas: Array<{ articuloId: number; cantidad: number; precioUnitario: number | null }>,
) {
  if (lineas.length === 0) return { count: 0 }
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, movimientoId)
    return tx.movimientoDetalle.createMany({
      data: lineas.map((l) => ({
        movimientoId,
        articuloId: l.articuloId,
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario ?? null,
      })),
    })
  })
}

export async function getLineaDetalleById(detalleId: number) {
  return prisma.movimientoDetalle.findFirst({ where: { id: detalleId, eliminadoEn: null } })
}

export async function updateLineaDetalle(movimientoId: number, detalleId: number, data: MovimientoDetalleInput) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, movimientoId)
    return tx.movimientoDetalle.update({
      where: { id: detalleId },
      data: { articuloId: data.articuloId, cantidad: data.cantidad, precioUnitario: data.precioUnitario ?? null },
      ...detalleSelect,
    })
  })
}

// Soft delete (2026-12-04): la línea queda marcada; nunca se borra físicamente.
export async function removeLineaDetalle(movimientoId: number, detalleId: number, eliminadoPor: string) {
  await prisma.$transaction(async (tx) => {
    await lockYVerificarBorrador(tx, movimientoId)
    await tx.movimientoDetalle.update({ where: { id: detalleId }, data: { eliminadoEn: new Date(), eliminadoPor } })
  })
}

// ─── Motor transaccional (R1-R14) — se dispara una sola vez, al confirmar ───

type Tx = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>

// Lock por fila de SaldoArticulo (MOV-001, QA ronda 1): el advisory lock de
// confirmarMovimientoTransaccional solo serializa por movimientoId — dos
// movimientos DISTINTOS que afectan el mismo (articuloId, bodegaId) no se
// bloqueaban entre sí, así que ambos podían leer el mismo saldo antes de que
// cualquiera escribiera (lost update). Se usa la forma de 1 argumento bigint
// de pg_advisory_xact_lock (espacio de locks separado del que usa la forma de
// 2 argumentos int,int — LOCK_NAMESPACE_*), combinando ambos ids en un bigint
// para no colisionar entre pares (articuloId, bodegaId) distintos.
async function lockSaldoArticulo(tx: Tx, articuloId: number, bodegaId: number): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock((${articuloId}::bigint << 32) | ${bodegaId}::bigint)`
}

async function getOrCreateSaldo(tx: Tx, articuloId: number, bodegaId: number) {
  await lockSaldoArticulo(tx, articuloId, bodegaId)
  const existente = await tx.saldoArticulo.findUnique({
    where: { articuloId_bodegaId: { articuloId, bodegaId } },
  })
  if (existente) return existente
  return tx.saldoArticulo.create({
    data: { empresaId: getEmpresaIdActual()!, articuloId, bodegaId, cantidad: 0, costoPromedio: 0 },
  })
}

export class StockInsuficienteError extends Error {
  constructor(
    public readonly articuloId: number,
    public readonly bodegaId: number,
    public readonly disponible: number,
    public readonly solicitado: number,
  ) {
    super(`Stock insuficiente para el artículo ${articuloId} en la bodega ${bodegaId}: disponible ${disponible}, solicitado ${solicitado}`)
  }
}

// MOV-003 (QA ronda 2): las validaciones que corrían en el service ANTES de
// entrar a la transacción eran solo un pre-check amigable — entre esa lectura
// y la adquisición del lock, otro request podía mutar la cabecera/líneas
// (o desactivar la entidad/transportista) y la confirmación aplicaba el
// efecto sobre ese estado nuevo sin volver a validarlo. Autoridad real: TODO
// se revalida acá, después del lock, contra lo recién releído — el service
// solo conserva una copia liviana como UX (no bloqueada).
async function validarParaConfirmar(tx: Tx, movimiento: {
  bodegaOrigenId: number | null
  bodegaDestinoId: number | null
  entidadId: number | null
  transporteEntidadId: number | null
  choferRut: string | null
  choferNombre: string | null
  placaCamion: string | null
  horaSalida: Date | null
  ordenCompraMaterialId: number | null
  detalle: { articuloId: number; precioUnitario: Prisma.Decimal | null }[]
}, tipoMovimiento: {
  activo: boolean
  modulos: string[]
  clase: string
  requierePrecio: boolean
  emiteDTE: boolean
  requiereOC: boolean
  entidadRelacionada: Prisma.TipoMovimientoGetPayload<{ select: { entidadRelacionada: true } }>['entidadRelacionada']
}): Promise<Map<number, { controlaStock: boolean }>> {
  if (!tipoMovimiento.activo) {
    throw new ValidationError('El tipo de movimiento fue desactivado — no se puede confirmar')
  }
  if (!tipoMovimiento.modulos.includes('MATERIALES')) {
    throw new ValidationError('Este tipo de movimiento no aplica al módulo Materiales (R14)')
  }

  const clase = tipoMovimiento.clase
  if (clase === 'ENTRADA' && !movimiento.bodegaDestinoId) {
    throw new ValidationError('Un movimiento de Entrada requiere bodega de destino (R11)')
  }
  if (clase === 'SALIDA' && !movimiento.bodegaOrigenId) {
    throw new ValidationError('Un movimiento de Salida requiere bodega de origen (R11)')
  }
  if (clase === 'TRASLADO' && (!movimiento.bodegaOrigenId || !movimiento.bodegaDestinoId)) {
    throw new ValidationError('Un movimiento de Traslado requiere bodega de origen y destino (R11)')
  }
  if (clase === 'TRASLADO' && movimiento.bodegaOrigenId === movimiento.bodegaDestinoId) {
    throw new ValidationError('Un movimiento de Traslado no puede tener la misma bodega de origen y destino (R11)')
  }

  // requiereOC (2026-12-01, R22): la recepción desde proveedor exige OC.
  if (tipoMovimiento.requiereOC && movimiento.ordenCompraMaterialId == null) {
    throw new ValidationError('Este tipo de movimiento exige una Orden de Compra de Materiales (R22)')
  }

  if (movimiento.detalle.length === 0) {
    throw new ValidationError('El movimiento debe tener al menos una línea antes de confirmar')
  }
  if (tipoMovimiento.requierePrecio && movimiento.detalle.some((d) => d.precioUnitario == null)) {
    throw new ValidationError('Este tipo de movimiento exige precio unitario en todas las líneas (R9)')
  }

  if (tipoMovimiento.emiteDTE) {
    const faltantes: string[] = []
    if (!movimiento.transporteEntidadId) faltantes.push('empresa de transporte')
    if (!movimiento.choferRut) faltantes.push('RUT del chofer')
    if (!movimiento.choferNombre) faltantes.push('nombre del chofer')
    if (!movimiento.placaCamion) faltantes.push('placa del camión')
    if (!movimiento.horaSalida) faltantes.push('fecha de salida')
    if (faltantes.length > 0) {
      throw new ValidationError(`Este tipo de movimiento emite DTE y requiere: ${faltantes.join(', ')} (R10)`)
    }
    const transportista = await tx.entidad.findFirst({ where: { id: movimiento.transporteEntidadId!, eliminadoEn: null, activo: true } })
    if (!transportista) throw new ValidationError('La empresa de transporte no existe o está inactiva (R10)')
    if (!transportista.tipos.includes('EMPRESA_TRANSPORTE')) {
      throw new ValidationError('La entidad de transporte debe tener el tipo Empresa de Transporte (R10)')
    }
  }

  if (tipoMovimiento.entidadRelacionada) {
    if (!movimiento.entidadId) {
      throw new ValidationError(`Este tipo de movimiento exige una entidad de tipo ${tipoMovimiento.entidadRelacionada} (R12)`)
    }
    const entidad = await tx.entidad.findFirst({ where: { id: movimiento.entidadId, eliminadoEn: null, activo: true } })
    if (!entidad) throw new ValidationError('La entidad seleccionada no existe o está inactiva (R12)')
    if (!entidad.tipos.includes(tipoMovimiento.entidadRelacionada)) {
      throw new ValidationError(`La entidad seleccionada no tiene el tipo ${tipoMovimiento.entidadRelacionada} requerido (R12)`)
    }
  }

  const articuloIds = [...new Set(movimiento.detalle.map((d) => d.articuloId))]
  const articulos = await tx.articulo.findMany({
    where: { id: { in: articuloIds } },
    select: { id: true, controlaStock: true, activo: true },
  })
  if (articulos.length !== articuloIds.length) {
    throw new ValidationError('Uno o más artículos del movimiento no existen')
  }
  const inactivos = articulos.filter((a) => !a.activo)
  if (inactivos.length > 0) {
    throw new ValidationError(`Artículos inactivos en el movimiento: ${inactivos.map((a) => a.id).join(', ')}`)
  }
  return new Map(articulos.map((a) => [a.id, { controlaStock: a.controlaStock }]))
}

// ─── R27: materiales en poder de terceros (2026-12-01) ──────────────────────
//
// Una bodega con tipo TERCEROS representa el material que está fuera de la
// empresa (productores, plantas). Su SaldoArticulo da el total; el saldo por
// entidad se deriva de los Movimientos CONFIRMADOS que la tocan, agrupados por
// Movimiento.entidadId: + lo que entra (ENTRADA/TRASLADO con destino en ella),
// − lo que sale (SALIDA/TRASLADO con origen en ella).

type DetalleTercero = {
  articuloId: number
  cantidad: Prisma.Decimal
  movimiento: { entidadId: number | null; bodegaOrigenId: number | null; bodegaDestinoId: number | null; tipoMovimiento: { clase: string } }
}

/** Signo del efecto de una línea sobre la bodega de terceros `bodegaId` (+1 entra, −1 sale, 0 no la toca). */
function signoEnBodega(d: DetalleTercero, bodegaId: number): number {
  const clase = d.movimiento.tipoMovimiento.clase
  if ((clase === 'ENTRADA' || clase === 'TRASLADO') && d.movimiento.bodegaDestinoId === bodegaId) return 1
  if ((clase === 'SALIDA' || clase === 'TRASLADO') && d.movimiento.bodegaOrigenId === bodegaId) return -1
  return 0
}

async function detallesConfirmadosEnBodegas(
  db: Tx | typeof prisma,
  bodegaIds: number[],
  filtros: { entidadId?: number | null; articuloIds?: number[] } = {},
): Promise<DetalleTercero[]> {
  if (bodegaIds.length === 0) return []
  return db.movimientoDetalle.findMany({
    where: {
      eliminadoEn: null,
      ...(filtros.articuloIds ? { articuloId: { in: filtros.articuloIds } } : {}),
      // R8: solo los artículos con control de stock mueven saldo.
      articulo: { controlaStock: true },
      movimiento: {
        estado: 'CONFIRMADO',
        eliminadoEn: null,
        ...(filtros.entidadId !== undefined ? { entidadId: filtros.entidadId } : {}),
        OR: [{ bodegaOrigenId: { in: bodegaIds } }, { bodegaDestinoId: { in: bodegaIds } }],
      },
    },
    select: {
      articuloId: true,
      cantidad: true,
      movimiento: { select: { entidadId: true, bodegaOrigenId: true, bodegaDestinoId: true, tipoMovimiento: { select: { clase: true } } } },
    },
  })
}

/**
 * R27 — se ejecuta DENTRO de la transacción de confirmar, después de
 * validarParaConfirmar. Si el movimiento toca una bodega TERCEROS:
 *  - exige entidad (cualquier tipo, activa);
 *  - no admite TERCEROS → TERCEROS ni OC de Materiales;
 *  - si SALE de la bodega TERCEROS, toma el lock por entidad y valida que la
 *    entidad tenga saldo suficiente por artículo (el saldo total de la bodega
 *    lo valida después el motor, R2).
 */
async function validarBodegaTerceros(
  tx: Tx,
  movimiento: {
    bodegaOrigenId: number | null
    bodegaDestinoId: number | null
    entidadId: number | null
    ordenCompraMaterialId: number | null
    detalle: { articuloId: number; cantidad: Prisma.Decimal }[]
  },
  clase: string,
  articulosPorId: Map<number, { controlaStock: boolean }>,
): Promise<void> {
  const origenId = clase === 'SALIDA' || clase === 'TRASLADO' ? movimiento.bodegaOrigenId : null
  const destinoId = clase === 'ENTRADA' || clase === 'TRASLADO' ? movimiento.bodegaDestinoId : null
  const ids = [origenId, destinoId].filter((x): x is number => x != null)
  if (ids.length === 0) return
  const bodegas = await tx.bodega.findMany({ where: { id: { in: ids } }, select: { id: true, descripcion: true, tipos: true } })
  const esTercero = (id: number | null) => id != null && !!bodegas.find((b) => b.id === id)?.tipos.includes('TERCEROS')
  const origenTercero = esTercero(origenId)
  const destinoTercero = esTercero(destinoId)
  if (!origenTercero && !destinoTercero) return

  if (origenTercero && destinoTercero) {
    throw new ValidationError('No se puede trasladar entre dos bodegas de terceros: devuelve primero a una bodega propia (R27)')
  }
  if (movimiento.ordenCompraMaterialId != null) {
    throw new ValidationError('Una recepción de Orden de Compra no puede usar una bodega de terceros (R27)')
  }
  if (!movimiento.entidadId) {
    throw new ValidationError('Los movimientos de una bodega de terceros exigen indicar la entidad (productor, planta, etc.) (R27)')
  }
  const entidad = await tx.entidad.findFirst({ where: { id: movimiento.entidadId, eliminadoEn: null, activo: true }, select: { id: true, descripcion: true } })
  if (!entidad) throw new ValidationError('La entidad seleccionada no existe o está inactiva (R27)')

  if (!origenTercero) return

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_SALDO_TERCERO_ENTIDAD}::int, ${entidad.id}::int)`

  const pedido = new Map<number, number>()
  for (const linea of movimiento.detalle) {
    if (!articulosPorId.get(linea.articuloId)?.controlaStock) continue
    pedido.set(linea.articuloId, (pedido.get(linea.articuloId) ?? 0) + Number(linea.cantidad))
  }
  if (pedido.size === 0) return

  const detalles = await detallesConfirmadosEnBodegas(tx, [origenId!], { entidadId: entidad.id, articuloIds: [...pedido.keys()] })
  const saldo = new Map<number, number>()
  for (const d of detalles) saldo.set(d.articuloId, (saldo.get(d.articuloId) ?? 0) + signoEnBodega(d, origenId!) * Number(d.cantidad))

  const faltantes = [...pedido.entries()].filter(([articuloId, cantidad]) => (saldo.get(articuloId) ?? 0) + 1e-9 < cantidad)
  if (faltantes.length > 0) {
    const articulos = await tx.articulo.findMany({ where: { id: { in: faltantes.map(([id]) => id) } }, select: { id: true, codigo: true } })
    const detalle = faltantes
      .map(([id, cantidad]) => `${articulos.find((a) => a.id === id)?.codigo ?? id}: tiene ${(saldo.get(id) ?? 0).toLocaleString('es-CL')}, se piden ${cantidad.toLocaleString('es-CL')}`)
      .join('; ')
    throw new ValidationError(`${entidad.descripcion} no tiene saldo suficiente en la bodega de terceros (R27) — ${detalle}`)
  }
}

/**
 * Reporte "En poder de terceros" (R27): saldo por bodega TERCEROS × entidad ×
 * artículo. Los movimientos sin entidad (anteriores a R27) quedan agrupados
 * con entidad null para que la suma cuadre con el saldo de la bodega.
 */
export async function listSaldosTerceros(filters: { entidadId?: number }) {
  const bodegas = await prisma.bodega.findMany({
    where: { eliminadoEn: null, tipos: { has: 'TERCEROS' } },
    select: { id: true, codigo: true, descripcion: true },
  })
  const bodegaIds = bodegas.map((b) => b.id)
  const detalles = await detallesConfirmadosEnBodegas(prisma, bodegaIds, filters.entidadId ? { entidadId: filters.entidadId } : {})

  type Acum = { bodegaId: number; entidadId: number | null; articuloId: number; enviado: number; devuelto: number }
  const acum = new Map<string, Acum>()
  for (const d of detalles) {
    for (const bodegaId of bodegaIds) {
      const signo = signoEnBodega(d, bodegaId)
      if (signo === 0) continue
      const key = `${bodegaId}|${d.movimiento.entidadId ?? ''}|${d.articuloId}`
      const a = acum.get(key) ?? { bodegaId, entidadId: d.movimiento.entidadId, articuloId: d.articuloId, enviado: 0, devuelto: 0 }
      if (signo > 0) a.enviado += Number(d.cantidad)
      else a.devuelto += Number(d.cantidad)
      acum.set(key, a)
    }
  }
  const filas = [...acum.values()]
  const entidadIds = [...new Set(filas.map((f) => f.entidadId).filter((x): x is number => x != null))]
  const articuloIds = [...new Set(filas.map((f) => f.articuloId))]
  const [entidades, articulos, saldos] = await Promise.all([
    prisma.entidad.findMany({ where: { id: { in: entidadIds } }, select: { id: true, codigo: true, descripcion: true, identificador: true } }),
    prisma.articulo.findMany({
      where: { id: { in: articuloIds } },
      select: { id: true, codigo: true, descripcion: true, tipo: true, unidad: { select: { id: true, codigo: true, descripcion: true } } },
    }),
    prisma.saldoArticulo.findMany({ where: { bodegaId: { in: bodegaIds }, articuloId: { in: articuloIds } }, select: { bodegaId: true, articuloId: true, costoPromedio: true } }),
  ])
  return filas.map((f) => ({
    ...f,
    bodega: bodegas.find((b) => b.id === f.bodegaId)!,
    entidad: entidades.find((e) => e.id === f.entidadId) ?? null,
    articulo: articulos.find((a) => a.id === f.articuloId)!,
    costoPromedio: saldos.find((x) => x.bodegaId === f.bodegaId && x.articuloId === f.articuloId)?.costoPromedio ?? null,
  }))
}

// materiales.md R22 — se ejecuta DENTRO de la transacción de confirmar, bajo
// un lock propio por ordenCompraMaterialId (serializa contra el CRUD de la
// OC, "Cerrar recepción" y "Anular recepción", que toman el mismo namespace).
// Revalida todo contra el estado recién leído — nada de esto se confía desde
// el pre-check del service.
//
// Recepciones PARCIALES (2026-12-01, supersede "sin recepción parcial"): el
// Movimiento puede traer solo algunos artículos de la OC. Por artículo,
// lo ya recibido (Movimientos CONFIRMADOS no anulados) + lo de este Movimiento
// no puede superar cantidad OC × (1 + tolerancia de la empresa / 100). Al
// confirmar, la OC pasa a RECEPCIONADA solo si TODOS sus artículos quedaron
// con lo recibido ≥ cantidad OC; si no, sigue EMITIDA (admite otra recepción).
async function validarYCerrarOrdenCompraMaterial(
  tx: Tx,
  movimiento: { empresaId: number; entidadId: number | null; detalle: { articuloId: number; cantidad: Prisma.Decimal }[] },
  ordenCompraMaterialId: number,
): Promise<{ entidadIdEfectivo: number | null; cerrar: () => Promise<void> }> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO}::int, ${ordenCompraMaterialId}::int)`

  const oc = await tx.ordenCompraMaterial.findFirst({
    where: { id: ordenCompraMaterialId, eliminadoEn: null },
    include: { lineas: { where: { eliminadoEn: null }, select: { articuloId: true, cantidad: true, precioUnitario: true, articulo: { select: { codigo: true } } } } },
  })
  if (!oc) throw new ValidationError('La Orden de Compra de Materiales vinculada ya no existe (R22)')
  if (oc.estado !== 'EMITIDA') {
    throw new ValidationError('La Orden de Compra de Materiales vinculada ya no está EMITIDA (R22)')
  }
  if (movimiento.entidadId != null && movimiento.entidadId !== oc.entidadProveedorId) {
    throw new ValidationError('El proveedor del movimiento no coincide con el de la Orden de Compra de Materiales (R22)')
  }

  const cantidadPorArticuloMovimiento = new Map<number, Prisma.Decimal>()
  for (const linea of movimiento.detalle) {
    const previo = cantidadPorArticuloMovimiento.get(linea.articuloId) ?? new Prisma.Decimal(0)
    cantidadPorArticuloMovimiento.set(linea.articuloId, previo.plus(linea.cantidad))
  }
  const porArticuloOc = ocRepo.agruparLineasOcPorArticulo(oc.lineas)
  const codigoPorArticulo = new Map(oc.lineas.map((l) => [l.articuloId, l.articulo.codigo]))
  const [recibido, toleranciaPct] = await Promise.all([
    ocRepo.getRecibidoPorArticulo(tx, ordenCompraMaterialId),
    ocRepo.getToleranciaRecepcionPct(tx, movimiento.empresaId),
  ])

  for (const [articuloId, cantidad] of cantidadPorArticuloMovimiento) {
    const resumen = porArticuloOc.get(articuloId)
    if (!resumen) {
      throw new ValidationError(`El artículo ${articuloId} del movimiento no está en la Orden de Compra de Materiales ${oc.numero} (R22)`)
    }
    const yaRecibido = recibido.get(articuloId) ?? new Prisma.Decimal(0)
    const tope = ocRepo.topeRecepcion(resumen.cantidadOc, toleranciaPct)
    if (yaRecibido.plus(cantidad).gt(tope)) {
      const disponible = Prisma.Decimal.max(new Prisma.Decimal(0), tope.minus(yaRecibido))
      throw new ValidationError(
        `El artículo ${codigoPorArticulo.get(articuloId) ?? articuloId}: recibir ${cantidad.toString()} supera lo permitido por la OC ${oc.numero} ` +
        `(OC ${resumen.cantidadOc.toString()}, ya recibido ${yaRecibido.toString()}, tolerancia ${toleranciaPct.toString()}% → máximo ${disponible.toString()} más) (R22)`,
      )
    }
  }

  const completa = [...porArticuloOc.values()].every((r) => {
    const total = (recibido.get(r.articuloId) ?? new Prisma.Decimal(0)).plus(cantidadPorArticuloMovimiento.get(r.articuloId) ?? 0)
    return total.gte(r.cantidadOc)
  })

  return {
    entidadIdEfectivo: movimiento.entidadId ?? oc.entidadProveedorId,
    cerrar: async () => {
      if (completa) {
        await tx.ordenCompraMaterial.update({ where: { id: ordenCompraMaterialId }, data: { estado: 'RECEPCIONADA' } })
      }
    },
  }
}

// R6: la salida se valoriza al PMP vigente pero no lo modifica. Compartido
// entre confirmarMovimientoTransaccional (SALIDA/TRASLADO) y
// anularRecepcionTransaccional (movimiento inverso de una recepción, R23).
async function aplicarSalida(tx: Tx, articuloId: number, bodegaId: number, cantidad: number): Promise<void> {
  const saldo = await getOrCreateSaldo(tx, articuloId, bodegaId)
  const cantidadActual = Number(saldo.cantidad)
  if (cantidadActual < cantidad) {
    throw new StockInsuficienteError(articuloId, bodegaId, cantidadActual, cantidad)
  }
  await tx.saldoArticulo.update({
    where: { articuloId_bodegaId: { articuloId, bodegaId } },
    data: { cantidad: cantidadActual - cantidad },
  })
}

/**
 * Relee el movimiento (cabecera + detalle) bajo un advisory lock, revalida
 * TODO (R2/R9/R10/R11/R12/R14 — MOV-003, QA ronda 2) contra ese estado recién
 * leído, aplica el efecto de PMP/saldo línea por línea y deja el movimiento
 * `CONFIRMADO`. Si algún SALIDA/TRASLADO deja saldo negativo (R2) o cualquier
 * validación falla, la transacción completa hace rollback y el movimiento
 * permanece `BORRADOR` (CA19). Si el movimiento referencia una Orden de
 * Compra de Materiales, además revalida y cierra esa OC (R22).
 */
export async function confirmarMovimientoTransaccional(movimientoId: number) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_MOVIMIENTO_PROCESO}::int, ${movimientoId}::int)`

    const movimiento = await tx.movimiento.findFirst({
      where: { id: movimientoId, eliminadoEn: null },
      include: { detalle: { where: { eliminadoEn: null } } },
    })
    if (!movimiento) throw new ValidationError('El movimiento ya no existe')
    if (movimiento.estado !== 'BORRADOR') throw new ValidationError('El movimiento ya fue confirmado')

    const tipoMovimiento = await tx.tipoMovimiento.findUniqueOrThrow({ where: { id: movimiento.tipoMovimientoId } })
    const clase = tipoMovimiento.clase

    let cerrarOrdenCompraMaterial: (() => Promise<void>) | null = null
    if (movimiento.ordenCompraMaterialId != null) {
      const resultado = await validarYCerrarOrdenCompraMaterial(tx, movimiento, movimiento.ordenCompraMaterialId)
      movimiento.entidadId = resultado.entidadIdEfectivo
      cerrarOrdenCompraMaterial = resultado.cerrar
    }

    const articulosPorId = await validarParaConfirmar(tx, movimiento, tipoMovimiento)
    await validarBodegaTerceros(tx, movimiento, clase, articulosPorId)

    for (const linea of movimiento.detalle) {
      const articulo = articulosPorId.get(linea.articuloId)
      if (!articulo?.controlaStock) continue // R8: sin control de stock, no genera saldo

      const cantidad = Number(linea.cantidad)
      const precioUnitario = linea.precioUnitario != null ? Number(linea.precioUnitario) : null

      if (clase === 'ENTRADA') {
        const saldo = await getOrCreateSaldo(tx, linea.articuloId, movimiento.bodegaDestinoId!)
        const cantidadActual = Number(saldo.cantidad)
        const pmpActual = Number(saldo.costoPromedio)
        const nuevaCantidad = cantidadActual + cantidad
        // R5: recalcula PMP solo si viene precio (requierePrecio ya validado en service)
        const nuevoPmp = precioUnitario != null
          ? (cantidadActual * pmpActual + cantidad * precioUnitario) / nuevaCantidad
          : pmpActual
        await tx.saldoArticulo.update({
          where: { articuloId_bodegaId: { articuloId: linea.articuloId, bodegaId: movimiento.bodegaDestinoId! } },
          data: { cantidad: nuevaCantidad, costoPromedio: nuevoPmp },
        })
      } else if (clase === 'SALIDA') {
        await aplicarSalida(tx, linea.articuloId, movimiento.bodegaOrigenId!, cantidad)
      } else {
        // TRASLADO: R6 — el PMP viaja con la cantidad al destino
        const saldoOrigen = await getOrCreateSaldo(tx, linea.articuloId, movimiento.bodegaOrigenId!)
        const cantidadOrigen = Number(saldoOrigen.cantidad)
        if (cantidadOrigen < cantidad) {
          throw new StockInsuficienteError(linea.articuloId, movimiento.bodegaOrigenId!, cantidadOrigen, cantidad)
        }
        const pmpOrigen = Number(saldoOrigen.costoPromedio)

        const saldoDestino = await getOrCreateSaldo(tx, linea.articuloId, movimiento.bodegaDestinoId!)
        const cantidadDestino = Number(saldoDestino.cantidad)
        const pmpDestino = Number(saldoDestino.costoPromedio)
        const nuevaCantidadDestino = cantidadDestino + cantidad
        const nuevoPmpDestino = (cantidadDestino * pmpDestino + cantidad * pmpOrigen) / nuevaCantidadDestino

        await tx.saldoArticulo.update({
          where: { articuloId_bodegaId: { articuloId: linea.articuloId, bodegaId: movimiento.bodegaOrigenId! } },
          data: { cantidad: cantidadOrigen - cantidad },
        })
        await tx.saldoArticulo.update({
          where: { articuloId_bodegaId: { articuloId: linea.articuloId, bodegaId: movimiento.bodegaDestinoId! } },
          data: { cantidad: nuevaCantidadDestino, costoPromedio: nuevoPmpDestino },
        })
      }
    }

    if (cerrarOrdenCompraMaterial) await cerrarOrdenCompraMaterial()

    return tx.movimiento.update({
      where: { id: movimientoId },
      data: { estado: 'CONFIRMADO', entidadId: movimiento.entidadId },
      include: includeDetalle,
    })
  })
}

// ─── R23: anular una recepción (Movimiento CONFIRMADO vinculado a una OC) ───

// Exportado para que tipos-movimiento.service.ts bloquee su creación/edición
// manual desde el mantenedor genérico (MAT-R24-003, QA ronda 2) — es un
// registro de sistema, no un tipo de movimiento normal.
export const CODIGO_TIPO_REVERSO_RECEPCION = 'REVERSO_RECEPCION_OC'

// Uno por empresa — se crea la primera vez que se anula una recepción en esa
// empresa, no requiere que el administrador lo cree a mano en el mantenedor
// de Tipos de Movimiento (materiales.md R23).
// MAT-R24-002 (QA ronda 1): findUnique + create (no atómico) corría una
// carrera entre dos anulaciones concurrentes de OCs distintas de la misma
// empresa (ninguna toma el mismo lock por movimiento/OC) — la segunda podía
// fallar con P2002 en vez de reutilizar el tipo recién creado por la primera.
// `upsert` es una única sentencia atómica a nivel de base de datos.
//
// MAT-R24-003 (QA ronda 2): `update` restablece SIEMPRE la configuración
// canónica (no solo al crear) — el mantenedor de Tipos de Movimiento ya
// bloquea tocar este código (tipos-movimiento.service.ts), pero esto es la
// segunda capa de defensa: si de todos modos quedara un registro con datos
// incorrectos (ej. import manual a la BD), el reverso lo autocorrige antes
// de usarlo en vez de heredar una clase/módulo equivocado silenciosamente.
async function getOrCreateTipoMovimientoReverso(tx: Tx, empresaId: number) {
  const configCanonica = {
    descripcion: 'Reverso de Recepción (Orden de Compra de Materiales)',
    clase: 'SALIDA' as const,
    modulos: ['MATERIALES' as const],
    requierePrecio: false,
    emiteDTE: false,
    activo: true,
  }
  return tx.tipoMovimiento.upsert({
    where: { empresaId_codigo: { empresaId, codigo: CODIGO_TIPO_REVERSO_RECEPCION } },
    create: { empresaId, codigo: CODIGO_TIPO_REVERSO_RECEPCION, ...configCanonica },
    update: configCanonica,
  })
}

/**
 * Anula la recepción de una Orden de Compra de Materiales (materiales.md
 * R23): genera un Movimiento de SALIDA "espejo" del ENTRADA original (mismas
 * líneas/cantidades, misma bodega), lo deja CONFIRMADO de inmediato (no pasa
 * por BORRADOR — es un reverso automático, no una edición manual), y revierte
 * la OC vinculada de RECEPCIONADA a EMITIDA. El Movimiento original NUNCA se
 * toca (R1 — un CONFIRMADO es inmutable), queda intacto para el kardex. Falla
 * con StockInsuficienteError (422 vía el service) si el material ya no tiene
 * saldo suficiente para revertir (se consumió/trasladó después de recibido).
 */
export async function anularRecepcionTransaccional(movimientoOriginalId: number, userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_MOVIMIENTO_PROCESO}::int, ${movimientoOriginalId}::int)`

    const original = await tx.movimiento.findFirst({
      where: { id: movimientoOriginalId, eliminadoEn: null },
      include: { detalle: { where: { eliminadoEn: null } }, tipoMovimiento: { select: { clase: true } } },
    })
    if (!original) throw new ValidationError('El movimiento ya no existe')
    if (original.estado !== 'CONFIRMADO') throw new ValidationError('Solo se puede anular un movimiento CONFIRMADO (R23)')
    if (original.ordenCompraMaterialId == null) {
      throw new ValidationError('Solo se puede anular la recepción de un movimiento vinculado a una Orden de Compra de Materiales (R23)')
    }
    if (original.tipoMovimiento.clase !== 'ENTRADA') {
      // Defensivo: R22 ya impide vincular una OC a algo que no sea ENTRADA.
      throw new ValidationError('Solo se puede anular un movimiento de clase Entrada (R23)')
    }

    const yaAnulado = await tx.movimiento.findFirst({
      where: { movimientoInversoDeId: movimientoOriginalId, eliminadoEn: null },
      select: { id: true },
    })
    if (yaAnulado) throw new ValidationError('Este movimiento ya fue anulado (R23)')

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_MATERIAL_PROCESO}::int, ${original.ordenCompraMaterialId}::int)`
    const oc = await tx.ordenCompraMaterial.findFirst({
      where: { id: original.ordenCompraMaterialId, eliminadoEn: null },
      select: { id: true, estado: true },
    })
    if (!oc) throw new ValidationError('La Orden de Compra de Materiales vinculada ya no existe (R23)')
    // Con recepciones parciales (2026-12-01) la OC puede seguir EMITIDA
    // mientras tiene recepciones confirmadas; anular cualquiera de ellas la
    // deja (o mantiene) EMITIDA. BORRADOR no puede tener recepciones.
    if (oc.estado !== 'RECEPCIONADA' && oc.estado !== 'EMITIDA') {
      throw new ValidationError('La Orden de Compra de Materiales vinculada no está EMITIDA ni RECEPCIONADA (R24)')
    }

    const articuloIds = [...new Set(original.detalle.map((d) => d.articuloId))]
    const articulos = await tx.articulo.findMany({
      where: { id: { in: articuloIds } },
      select: { id: true, controlaStock: true },
    })
    const controlaStockPorArticulo = new Map(articulos.map((a) => [a.id, a.controlaStock]))

    const tipoReverso = await getOrCreateTipoMovimientoReverso(tx, original.empresaId)

    const inverso = await tx.movimiento.create({
      data: {
        empresaId: original.empresaId,
        // El inverso copia la temporada del movimiento que anula (2026-11-16).
        temporadaId: original.temporadaId,
        tipoMovimientoId: tipoReverso.id,
        entidadId: original.entidadId,
        fechaMovimiento: new Date(),
        bodegaOrigenId: original.bodegaDestinoId,
        usuarioId: userId,
        estado: 'CONFIRMADO',
        movimientoInversoDeId: original.id,
        detalle: {
          create: original.detalle.map((d) => ({
            articuloId: d.articuloId,
            cantidad: d.cantidad,
            precioUnitario: d.precioUnitario,
          })),
        },
      },
      include: includeDetalle,
    })

    for (const linea of inverso.detalle) {
      if (!controlaStockPorArticulo.get(linea.articuloId)) continue // R8, igual que al confirmar
      await aplicarSalida(tx, linea.articuloId, original.bodegaDestinoId!, Number(linea.cantidad))
    }

    await tx.ordenCompraMaterial.update({ where: { id: original.ordenCompraMaterialId }, data: { estado: 'EMITIDA' } })

    return inverso
  })
}

// ─── Saldos / consulta de stock ──────────────────────────────────────────────

export async function listSaldos(filters: { bodegaId?: number; tipo?: string; bajoCritico?: boolean }) {
  const where: Prisma.SaldoArticuloWhereInput = {
    ...(filters.bodegaId ? { bodegaId: filters.bodegaId } : {}),
    ...(filters.tipo ? { articulo: { tipo: filters.tipo as Prisma.EnumTipoArticuloFilter['equals'] } } : {}),
  }
  const saldos = await prisma.saldoArticulo.findMany({
    where,
    include: {
      articulo: {
        select: {
          id: true, codigo: true, descripcion: true, tipo: true, stockCritico: true, controlaStock: true,
          // Reporte "Stock de Materiales" (2026-09-08): la cantidad sola no
          // dice nada sin su unidad de medida.
          unidad: { select: { id: true, codigo: true, descripcion: true } },
        },
      },
      bodega: { select: { id: true, codigo: true, descripcion: true } },
    },
    orderBy: [{ articulo: { codigo: 'asc' } }],
  })
  if (!filters.bajoCritico) return saldos
  return saldos.filter((s) => s.articulo.stockCritico != null && Number(s.cantidad) < Number(s.articulo.stockCritico))
}

export async function getRecetasConDetalle(articuloIds: number[]) {
  return prisma.receta.findMany({
    where: { embalajeId: { in: articuloIds }, activo: true },
    include: { detalle: { include: { componente: true } } },
  })
}

// R15: siempre se devuelven TODAS las bodegas; el filtro de bodegas solo
// afecta el cálculo del motivo "Trasladar" en el service, no qué se muestra.
export async function getSaldosPorArticulos(articuloIds: number[]) {
  return prisma.saldoArticulo.findMany({
    // R27: el material en poder de terceros no está disponible para producir.
    where: { articuloId: { in: articuloIds }, bodega: { NOT: { tipos: { has: 'TERCEROS' } } } },
    include: { bodega: { select: { id: true, codigo: true, descripcion: true } } },
  })
}

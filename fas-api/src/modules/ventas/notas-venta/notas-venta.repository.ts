import { Prisma } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import { filtroTemporadaActiva, MENSAJE_SIN_TEMPORADA } from '../../../shared/temporada-documento.js'
import { buscarEntidad, enteroBuscado } from '../../../shared/busqueda-listado.js'
import { separarEstados, type ESTADO_ELIMINADO } from '../../../shared/estados-listado.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ConflictError, ValidationError } from '../../../shared/errors.js'
import { LOCK_NAMESPACE_CIERRE_EXTERNO, LOCK_NAMESPACE_NOTA_VENTA_DETALLE } from '../../../shared/advisory-locks.js'
import { variedadesCubren, variedadesLineaCierreInclude, variedadesLineaCierreSelect } from '../../../shared/variedades-linea-cierre.js'
import type { NotaVentaCreateInput, NotaVentaDetalleCreateInput, NotaVentaDetalleUpdateInput, NotaVentaUpdateInput } from './notas-venta.types.js'

const entidadSelect = { id: true, codigo: true, descripcion: true, razonSocial: true }

const includeDetalle = {
  cliente: { select: entidadSelect },
  exportador: { select: entidadSelect },
  // whatsapp: teléfono del vendedor en el PDF Cierre v2 (2026-11-06).
  responsableVenta: { select: { id: true, nombre: true, email: true, whatsapp: true } },
  compradorContacto: { select: { id: true, nombre: true, email: true, telefono: true, whatsapp: true } },
  notify: { select: entidadSelect },
  consignatario: { select: entidadSelect },
  tipoEmbarque: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  mercado: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  paisDestino: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  puertoDestino: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  // comuna/región/país: dirección completa del comprador en el PDF Cierre v2.
  direccion: {
    select: {
      id: true, codigo: true, direccion: true,
      comuna: { select: { descripcion: true, provincia: { select: { region: { select: { descripcion: true } } } } } },
      pais: { select: { descripcion: true, descripcionExtranjera: true } },
    },
  },
  moneda: { select: { id: true, codigo: true, descripcion: true } },
  modalidadVenta: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  // requiereSeguro: el PDF v2 deriva "Seguro: Incluido / No incluido".
  clausulaVenta: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true, requiereSeguro: true } },
  tipoFlete: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  tipoBl: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  condicionPago: { select: { id: true, codigo: true, descripcion: true } },
  formaPago: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
  cuotasPago: {
    include: {
      moneda: { select: { id: true, codigo: true, descripcion: true } },
      unidad: { select: { id: true, codigo: true, descripcion: true } },
    },
  },
  detalles: {
    where: { eliminadoEn: null },
    include: {
      especie: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
      ...variedadesLineaCierreInclude,
      articulo: { select: { id: true, codigo: true, descripcion: true, descripcionComercial: true, descripcionExtranjera: true, etiqueta: true, kgNetoEnvase: true, kgBrutoEnvase: true } },
      etiqueta: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
      categoria: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
      tipoPallet: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true } },
      calibres: { select: { calibre: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true, orden: true } } } },
      notaCalidadHasta: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true, orden: true } },
      notaCondicionHasta: { select: { id: true, codigo: true, descripcion: true, descripcionExtranjera: true, orden: true } },
    },
    orderBy: { id: 'asc' as const },
  },
}

// Estado OC de cada Cierre listado (2026-08-23): PENDIENTE si queda alguna
// caja sin comprometer (o el Cierre no tiene líneas todavía) por alguna OC
// vigente; COMPLETA si toda la fruta del Cierre ya está cubierta. Se resuelve
// en 2 pasadas (traer detalles de los Cierres de esta página, agregar
// comprometido por detalle) — mismo motivo que
// ordenes-compra.repository.ts getNotaVentaDetalleConDisponibilidad: Prisma
// no soporta un groupBy anidado contra una relación N:1 indirecta.
async function resolverEstadoOc(notaVentaIds: number[]): Promise<Map<number, 'PENDIENTE' | 'COMPLETA'>> {
  const estadoPorNota = new Map<number, 'PENDIENTE' | 'COMPLETA'>()
  if (notaVentaIds.length === 0) return estadoPorNota

  const detalles = await prisma.notaVentaDetalle.findMany({
    where: { notaVentaId: { in: notaVentaIds }, eliminadoEn: null },
    select: { id: true, notaVentaId: true, cajas: true },
  })
  const detalleIds = detalles.map((d) => d.id)
  const comprometidos = detalleIds.length > 0
    ? await prisma.ordenCompraLinea.groupBy({
        by: ['notaVentaDetalleId'],
        where: { eliminadoEn: null, notaVentaDetalleId: { in: detalleIds }, ordenCompra: { eliminadoEn: null } },
        _sum: { cajas: true },
      })
    : []
  const comprometidoPorDetalle = new Map(comprometidos.map((c) => [c.notaVentaDetalleId, c._sum.cajas ?? 0]))

  for (const notaVentaId of notaVentaIds) {
    const lineasDeEsteNota = detalles.filter((d) => d.notaVentaId === notaVentaId)
    const totalCajas = lineasDeEsteNota.reduce((acc, d) => acc + d.cajas, 0)
    const comprometidoCajas = lineasDeEsteNota.reduce((acc, d) => acc + (comprometidoPorDetalle.get(d.id) ?? 0), 0)
    estadoPorNota.set(notaVentaId, totalCajas > 0 && comprometidoCajas >= totalCajas ? 'COMPLETA' : 'PENDIENTE')
  }
  return estadoPorNota
}

// Resumen de Solicitud de Reserva (2026-09-05, ventas.md §4.3) para la
// columna "Estado Reserva" del listado de Cierres — un Cierre puede tener
// más de un Embarque (R7), así que se cuenta por estado en vez de mostrar
// uno solo. Mismo patrón de 2 pasadas que resolverEstadoOc (groupBy anidado
// contra una relación N:1 indirecta no es soportado por Prisma).
export interface ResumenReservaCierre {
  totalEmbarques: number
  pendientes: number
  solicitadas: number
  confirmadas: number
}

async function resolverResumenReserva(notaVentaIds: number[]): Promise<Map<number, ResumenReservaCierre>> {
  const resumenPorNota = new Map<number, ResumenReservaCierre>()
  if (notaVentaIds.length === 0) return resumenPorNota
  for (const id of notaVentaIds) {
    resumenPorNota.set(id, { totalEmbarques: 0, pendientes: 0, solicitadas: 0, confirmadas: 0 })
  }

  const grupos = await prisma.embarque.groupBy({
    by: ['notaVentaId', 'estadoReserva'],
    where: { notaVentaId: { in: notaVentaIds }, eliminadoEn: null },
    _count: { _all: true },
  })
  for (const grupo of grupos) {
    const resumen = resumenPorNota.get(grupo.notaVentaId)
    if (!resumen) continue
    resumen.totalEmbarques += grupo._count._all
    if (grupo.estadoReserva === 'PENDIENTE') resumen.pendientes += grupo._count._all
    else if (grupo.estadoReserva === 'SOLICITADA') resumen.solicitadas += grupo._count._all
    else resumen.confirmadas += grupo._count._all
  }
  return resumenPorNota
}

export type EstadoListadoCierre = 'PENDIENTE' | 'COMPLETA' | typeof ESTADO_ELIMINADO

export async function listNotasVenta(
  page: number,
  limit: number,
  clienteId?: number,
  temporadaId?: number,
  especieId?: number,
  q?: string,
  estadoOc?: EstadoListadoCierre[],
  incluirEliminados = false,
) {
  const folioBuscado = q ? enteroBuscado(q) : null
  // Sin condición sobre eliminadoEn: la agrega el filtro de estado de abajo.
  const whereBase: Prisma.NotaVentaWhereInput = {
    ...(clienteId ? { clienteId } : {}),
    ...(especieId ? { detalles: { some: { eliminadoEn: null, especieId } } } : {}),
    // La cabecera X-Temporada-Id manda (2026-11-16, TEC-R1-001).
    ...filtroTemporadaActiva(temporadaId),
    // Buscador (2026-12-09): folio o Cliente por código/nombre.
    ...(q ? { OR: [...(folioBuscado !== null ? [{ folio: folioBuscado }] : []), { cliente: buscarEntidad(q) }] } : {}),
  }
  // Estado OC es calculado (no es columna): con ese filtro se resuelve sobre
  // todos los Cierres vigentes que cumplen el resto y se pagina sobre los que
  // calzan. Multiselect + "Eliminado" (2026-12-10): los eliminados solo
  // aparecen si se piden (incluirEliminados o estadoOc=ELIMINADO).
  const { vigentes, pideEliminados, sinFiltro } = separarEstados<'PENDIENTE' | 'COMPLETA'>(estadoOc)
  let where: Prisma.NotaVentaWhereInput
  if (sinFiltro) {
    where = { ...whereBase, ...(incluirEliminados ? {} : { eliminadoEn: null }) }
  } else {
    const ramas: Prisma.NotaVentaWhereInput[] = []
    if (vigentes.length > 0) {
      const ids = (await prisma.notaVenta.findMany({ where: { ...whereBase, eliminadoEn: null }, select: { id: true } })).map((n) => n.id)
      const estados = await resolverEstadoOc(ids)
      ramas.push({ id: { in: ids.filter((id) => vigentes.includes(estados.get(id) ?? 'PENDIENTE')) } })
    }
    if (pideEliminados) ramas.push({ ...whereBase, eliminadoEn: { not: null } })
    where = ramas.length === 1 ? ramas[0] : { OR: ramas }
  }

  const [data, total] = await Promise.all([
    prisma.notaVenta.findMany({
      where,
      include: {
        cliente: { select: entidadSelect },
        mercado: { select: { id: true, codigo: true, descripcion: true } },
        moneda: { select: { id: true, codigo: true, descripcion: true } },
        // Columna "Especie(s)" del listado (2026-12-09): especies distintas de las líneas vigentes.
        detalles: {
          where: { eliminadoEn: null },
          select: { especieId: true, especie: { select: { id: true, descripcion: true } } },
          distinct: ['especieId'],
          orderBy: { especieId: 'asc' },
        },
      },
      orderBy: { folio: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.notaVenta.count({ where }),
  ])

  const notaVentaIds = data.map((d) => d.id)
  const [estadoOcPorNota, resumenReservaPorNota, nombresCreador] = await Promise.all([
    resolverEstadoOc(notaVentaIds),
    resolverResumenReserva(notaVentaIds),
    getNombresUsuarios(data.map((d) => d.creadoPor)),
  ])
  const dataConEstadoOc = data.map(({ detalles, ...d }) => ({
    ...d,
    especies: detalles.map((l) => l.especie),
    // Columna "Creado por" (2026-11-09): solo el creador edita el Cierre abierto.
    creadoPorNombre: nombresCreador.get(d.creadoPor) ?? null,
    estadoOc: estadoOcPorNota.get(d.id) ?? 'PENDIENTE',
    resumenReserva: resumenReservaPorNota.get(d.id) ?? { totalEmbarques: 0, pendientes: 0, solicitadas: 0, confirmadas: 0 },
  }))

  return { data: dataConEstadoOc, total }
}

// Cajas ya comprometidas por OrdenCompraLinea vigentes (de OC no eliminadas)
// contra una línea del Cierre — usado por las guardas de eliminar/editar una
// línea (2026-08-23, ver notas-venta.service.ts).
export async function getCajasComprometidas(notaVentaDetalleId: number) {
  const result = await prisma.ordenCompraLinea.aggregate({
    where: { eliminadoEn: null, notaVentaDetalleId, ordenCompra: { eliminadoEn: null } },
    _sum: { cajas: true },
  })
  return result._sum.cajas ?? 0
}

// Línea completa (con calibres) para comparar contra un PATCH cuando ya
// tiene cajas comprometidas — ver actualizarDetalle en notas-venta.service.ts.
export async function getDetalleParaComparar(id: number) {
  return prisma.notaVentaDetalle.findFirst({
    where: { id, eliminadoEn: null },
    include: { calibres: { select: { calibreId: true } }, variedades: variedadesLineaCierreSelect.variedades },
  })
}

export async function getNotaVentaById(id: number, incluirEliminado = false) {
  return prisma.notaVenta.findFirst({ where: { id, ...(incluirEliminado ? {} : { eliminadoEn: null }) }, include: includeDetalle })
}

const LOCK_NAMESPACE_NOTA_VENTA = 490234

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any

// Suma cajas totales de los detalles. Si la unidad de la cuota es "KG",
// convierte a kilos usando el kgNetoEnvase del artículo (embalaje) de cada
// detalle — rechaza (422) si algún artículo involucrado no tiene peso
// cargado, en vez de valorizar en cero en silencio (FAS-PMQ-R1-003).
async function calcularCantidadReal(
  tx: Tx,
  detalles: { cajas: number; articuloId: number }[],
  unidadId: number,
): Promise<Prisma.Decimal> {
  const totalCajas = detalles.reduce((acc, d) => acc + d.cajas, 0)

  const unidad = await tx.unidadMedida.findUnique({ where: { id: unidadId }, select: { codigo: true } })
  if (unidad?.codigo !== 'KG') return new Prisma.Decimal(totalCajas)

  const articuloIds = [...new Set(detalles.map((d) => d.articuloId))]
  const articulos: { id: number; kgNetoEnvase: Prisma.Decimal | null }[] = await tx.articulo.findMany({
    where: { id: { in: articuloIds } },
    select: { id: true, kgNetoEnvase: true },
  })
  const pesoPorArticulo = new Map(articulos.map((a) => [a.id, a.kgNetoEnvase]))

  let total = new Prisma.Decimal(0)
  for (const d of detalles) {
    const peso = pesoPorArticulo.get(d.articuloId)
    if (peso == null || peso.lte(0)) {
      throw new ValidationError(
        `No se puede calcular la cuota en Kilo: el artículo de un detalle no tiene kg neto de envase cargado (id ${d.articuloId})`,
      )
    }
    total = total.plus(peso.mul(d.cajas))
  }
  return total
}

// Las cuotas de pago no se cargan manualmente: se copian desde la plantilla
// de la Condición de Pago seleccionada (snapshot, no referencia viva — si la
// plantilla cambia después no afecta Cierres Comerciales ya creados). Mismo
// patrón que ordenes-compra.repository.ts (Docs/ventas.md R12). El monto de
// una cuota MONTO_UNITARIO se resuelve contra los detalles de fruta que
// existan en ese momento — como se agregan de a uno después de crear el
// encabezado, `recalcularCuotasMontoUnitario` la vuelve a resolver cada vez
// que se agrega un detalle nuevo.
async function cuotasDesdeCondicionPago(
  tx: Tx,
  condicionPagoId: number | null | undefined,
  detalles: { cajas: number; articuloId: number }[],
) {
  if (!condicionPagoId) return []
  const condicionPago = await tx.condicionPago.findFirst({
    where: { id: condicionPagoId, eliminadoEn: null },
    include: { cuotas: true },
  })
  if (!condicionPago) return []

  return Promise.all(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    condicionPago.cuotas.map(async (c: any) => {
      const montoCalculado =
        c.tipoValor === 'MONTO_UNITARIO'
          ? (c.valorUnitario as Prisma.Decimal).mul(await calcularCantidadReal(tx, detalles, c.unidadId))
          : null
      return {
        fechaReferencia: c.fechaReferencia,
        plazoDias: c.plazoDias,
        tipoValor: c.tipoValor,
        porcentaje: c.porcentaje,
        valorUnitario: c.valorUnitario,
        monedaId: c.monedaId,
        unidadId: c.unidadId,
        montoCalculado,
        descripcion: c.descripcion,
      }
    }),
  )
}

// Recalcula `montoCalculado` de las cuotas MONTO_UNITARIO ya guardadas contra
// el total de detalles actual — se llama después de agregar cada detalle
// nuevo, para que el monto refleje la fruta comprometida real.
async function recalcularCuotasMontoUnitario(tx: Tx, notaVentaId: number) {
  const cuotasMontoUnitario = await tx.notaVentaCuotaPago.findMany({
    where: { notaVentaId, tipoValor: 'MONTO_UNITARIO' },
  })
  if (cuotasMontoUnitario.length === 0) return

  const detalles = await tx.notaVentaDetalle.findMany({
    where: { notaVentaId, eliminadoEn: null },
    select: { cajas: true, articuloId: true },
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const cuota of cuotasMontoUnitario as any[]) {
    const montoCalculado = (cuota.valorUnitario as Prisma.Decimal).mul(await calcularCantidadReal(tx, detalles, cuota.unidadId))
    await tx.notaVentaCuotaPago.update({ where: { id: cuota.id }, data: { montoCalculado } })
  }
}

export async function createNotaVenta(data: NotaVentaCreateInput & { temporadaId: number }, creadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA}::int, 0)`

    const max = await tx.notaVenta.aggregate({ _max: { folio: true } })
    const folio = (max._max.folio ?? 0) + 1
    const cuotasPago = await cuotasDesdeCondicionPago(tx, data.condicionPagoId, [])

    return tx.notaVenta.create({
      // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
      // este valor con la empresa activa del contexto — se declara aquí solo
      // para satisfacer el tipo requerido por Prisma.
      data: {
        empresaId: getEmpresaIdActual()!,
        ...data,
        folio,
        creadoPor,
        cuotasPago: { create: cuotasPago },
      },
      include: includeDetalle,
    })
  })
}

export async function updateNotaVenta(id: number, data: NotaVentaUpdateInput, actualizadoPor: string) {
  return prisma.$transaction(async (tx) => {
    if (data.condicionPagoId !== undefined) {
      // El snapshot es inmutable (R12): regenerarlo solo si condicionPagoId
      // realmente cambió respecto del valor persistido — el formulario puede
      // reenviarlo sin cambios en cualquier PATCH (ej. al editar Observaciones).
      const actual = await tx.notaVenta.findUniqueOrThrow({ where: { id }, select: { condicionPagoId: true } })
      if (data.condicionPagoId !== actual.condicionPagoId) {
        const detallesActuales = await tx.notaVentaDetalle.findMany({ where: { notaVentaId: id, eliminadoEn: null }, select: { cajas: true, articuloId: true } })
        const cuotasPago = await cuotasDesdeCondicionPago(tx, data.condicionPagoId, detallesActuales)
        await tx.notaVentaCuotaPago.deleteMany({ where: { notaVentaId: id } })
        await tx.notaVentaCuotaPago.createMany({ data: cuotasPago.map((c) => ({ notaVentaId: id, ...c })) })
      }
    }
    // temporadaId null no se persiste (columna NOT NULL; el service lo rechaza).
    const { temporadaId, ...resto } = data
    return tx.notaVenta.update({
      where: { id },
      data: { ...resto, ...(temporadaId != null ? { temporadaId } : {}), actualizadoPor },
      include: includeDetalle,
    })
  })
}

// Duplicar Cierre (2026-11-05): crea un Cierre NUEVO copiando encabezado y
// líneas (con calibres y modo de calibre) del origen. No se copian folio,
// fecha (hoy), estado de cierre, Embarques ni vínculos con OC. Las cuotas se
// re-snapshotean desde la Condición de Pago VIGENTE (no se copia el snapshot
// del origen) y se resuelven contra las líneas copiadas. Todo en una sola
// transacción con el mismo lock de folio que createNotaVenta.
export async function duplicarNotaVenta(origenId: number, creadoPor: string, responsableVentaId: string | null, temporadaId: number, exportadorId: number) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA}::int, 0)`

    const origen = await tx.notaVenta.findFirst({
      where: { id: origenId, eliminadoEn: null },
      include: { detalles: { where: { eliminadoEn: null }, include: { calibres: { select: { calibreId: true } }, variedades: variedadesLineaCierreSelect.variedades } } },
    })
    if (!origen) throw new ValidationError('El Cierre Comercial a duplicar no existe')

    const max = await tx.notaVenta.aggregate({ _max: { folio: true } })
    const folio = (max._max.folio ?? 0) + 1
    const lineas = origen.detalles.map((d) => ({ cajas: d.cajas, articuloId: d.articuloId }))
    const cuotasPago = await cuotasDesdeCondicionPago(tx, origen.condicionPagoId, lineas)

    return tx.notaVenta.create({
      data: {
        empresaId: getEmpresaIdActual()!,
        folio,
        fecha: new Date(),
        // Temporada del selector superior (2026-11-16), resuelta por el service.
        temporadaId,
        tipoVenta: origen.tipoVenta,
        clienteId: origen.clienteId,
        exportadorId,
        compradorContactoId: origen.compradorContactoId,
        notifyId: origen.notifyId,
        consignatarioId: origen.consignatarioId,
        tipoEmbarqueId: origen.tipoEmbarqueId,
        mercadoId: origen.mercadoId,
        paisDestinoId: origen.paisDestinoId,
        puertoDestinoId: origen.puertoDestinoId,
        direccionId: origen.direccionId,
        direccionDetalle: origen.direccionDetalle,
        modalidadVentaId: origen.modalidadVentaId,
        clausulaVentaId: origen.clausulaVentaId,
        tipoFleteId: origen.tipoFleteId,
        tipoBlId: origen.tipoBlId,
        condicionPagoId: origen.condicionPagoId,
        formaPagoId: origen.formaPagoId,
        monedaId: origen.monedaId,
        observaciones: origen.observaciones,
        contratoNaviero: origen.contratoNaviero,
        responsableVentaId,
        creadoPor,
        cuotasPago: { create: cuotasPago },
        detalles: {
          create: origen.detalles.map((d) => ({
            fechaCompromiso: d.fechaCompromiso,
            especieId: d.especieId,
            variedadesTodas: d.variedadesTodas,
            variedades: { create: d.variedadesTodas ? [] : d.variedades.map((v) => ({ variedadId: v.variedadId })) },
            articuloId: d.articuloId,
            etiquetaId: d.etiquetaId,
            categoriaId: d.categoriaId,
            tipoPalletId: d.tipoPalletId,
            cantidadPallets: d.cantidadPallets,
            cajasPorPallet: d.cajasPorPallet,
            cajas: d.cajas,
            precio: d.precio,
            calibreModo: d.calibreModo,
            notaCalidadHastaId: d.notaCalidadHastaId,
            notaCondicionHastaId: d.notaCondicionHastaId,
            calibres: { create: d.calibres.map((c) => ({ calibreId: c.calibreId })) },
          })),
        },
      },
      include: includeDetalle,
    })
  })
}

// R3 (Docs/ventas.md): una NV con Embarque asociado no puede eliminarse.
export async function countEmbarques(notaVentaId: number) {
  return prisma.embarque.count({ where: { notaVentaId, eliminadoEn: null } })
}

export async function softDeleteNotaVenta(id: number, eliminadoPor: string) {
  return prisma.notaVenta.update({
    where: { id },
    data: { eliminadoEn: new Date(), eliminadoPor },
  })
}

export async function cerrarNotaVenta(id: number, cerradoPor: string) {
  return prisma.notaVenta.update({
    where: { id },
    data: { cerradoEn: new Date(), cerradoPor },
    include: includeDetalle,
  })
}

export async function reabrirNotaVenta(id: number, actualizadoPor: string) {
  return prisma.notaVenta.update({
    where: { id },
    data: { cerradoEn: null, cerradoPor: null, actualizadoPor },
    include: includeDetalle,
  })
}

const detalleInclude = {
  especie: { select: { id: true, codigo: true, descripcion: true } },
  ...variedadesLineaCierreInclude,
  articulo: { select: { id: true, codigo: true, descripcion: true, descripcionComercial: true, etiqueta: true, kgNetoEnvase: true, kgBrutoEnvase: true } },
  etiqueta: { select: { id: true, codigo: true, descripcion: true } },
  categoria: { select: { id: true, codigo: true, descripcion: true } },
  tipoPallet: { select: { id: true, codigo: true, descripcion: true } },
  calibres: { select: { calibre: { select: { id: true, codigo: true, descripcion: true, orden: true } } } },
  notaCalidadHasta: { select: { id: true, codigo: true, descripcion: true, orden: true } },
  notaCondicionHasta: { select: { id: true, codigo: true, descripcion: true, orden: true } },
}

// Variedades de la línea (2026-12-14): con "Todas" la N:M queda vacía.
function variedadesCreate(d: { variedadesTodas: boolean; variedadIds: number[] }) {
  return d.variedadesTodas ? [] : [...new Set(d.variedadIds)].map((variedadId) => ({ variedadId }))
}

// Sincroniza la N:M con soft delete (nunca borrado físico): anula las que
// salen y crea las que entran.
async function sincronizarVariedades(tx: Tx, detalleId: number, d: { variedadesTodas: boolean; variedadIds: number[] }, por: string) {
  const objetivo = new Set(variedadesCreate(d).map((v) => v.variedadId))
  const vigentes: { id: number; variedadId: number }[] = await tx.notaVentaDetalleVariedad.findMany({
    where: { notaVentaDetalleId: detalleId, eliminadoEn: null },
    select: { id: true, variedadId: true },
  })
  const salen = vigentes.filter((v) => !objetivo.has(v.variedadId)).map((v) => v.id)
  if (salen.length > 0) {
    await tx.notaVentaDetalleVariedad.updateMany({ where: { id: { in: salen } }, data: { eliminadoEn: new Date(), eliminadoPor: por } })
  }
  const actuales = new Set(vigentes.map((v) => v.variedadId))
  const entran = [...objetivo].filter((id) => !actuales.has(id))
  if (entran.length > 0) {
    await tx.notaVentaDetalleVariedad.createMany({ data: entran.map((variedadId) => ({ notaVentaDetalleId: detalleId, variedadId })) })
  }
}

export async function addDetalle(notaVentaId: number, data: NotaVentaDetalleCreateInput) {
  const { calibreIds, variedadIds, ...resto } = data
  return prisma.$transaction(async (tx) => {
    const detalle = await tx.notaVentaDetalle.create({
      data: {
        ...resto,
        notaVentaId,
        calibres: { create: calibreIds.map((calibreId) => ({ calibreId })) },
        variedades: { create: variedadesCreate({ variedadesTodas: resto.variedadesTodas, variedadIds }) },
      },
      include: detalleInclude,
    })
    await recalcularCuotasMontoUnitario(tx, notaVentaId)
    return detalle
  })
}

export async function getDetalleCalidadHasta(id: number) {
  return prisma.notaVentaDetalle.findFirst({ where: { id, eliminadoEn: null }, select: { notaCalidadHastaId: true, notaCondicionHastaId: true } })
}

export async function getDetalleById(id: number) {
  return prisma.notaVentaDetalle.findFirst({ where: { id, eliminadoEn: null }, select: { id: true, notaVentaId: true } })
}

function calibresIguales(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a)
  return b.every((id) => setA.has(id))
}

// Re-chequeo atómico del comprometido (FAS-OCNV-002, QA ronda 1) — toma el
// MISMO LOCK_NAMESPACE_NOTA_VENTA_DETALLE que
// ordenes-compra.repository.ts::verificarDisponibleBajoLock usa para
// comprometer cajas, serializando esta edición/eliminación contra una OC
// tomando cajas de esta misma línea justo en el mismo instante. El service ya
// hizo un pre-check con estos mismos datos, pero sin lock (no bloqueado,
// mensaje amigable) — esto es la autoridad real, justo antes de escribir.
async function getComprometidoBajoLock(tx: Tx, detalleId: number): Promise<number> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA_DETALLE}::int, ${detalleId}::int)`
  const result = await tx.ordenCompraLinea.aggregate({
    where: { eliminadoEn: null, notaVentaDetalleId: detalleId, ordenCompra: { eliminadoEn: null } },
    _sum: { cajas: true },
  })
  return result._sum.cajas ?? 0
}

export async function updateDetalle(id: number, data: NotaVentaDetalleUpdateInput, actualizadoPor: string) {
  const { calibreIds, variedadIds, ...resto } = data
  return prisma.$transaction(async (tx) => {
    const comprometido = await getComprometidoBajoLock(tx, id)
    await exigirDetalleVigente(tx, id)
    if (comprometido > 0) {
      const actual = await tx.notaVentaDetalle.findFirst({
        where: { id, eliminadoEn: null },
        include: { calibres: { select: { calibreId: true } }, variedades: variedadesLineaCierreSelect.variedades },
      })
      if (!actual) throw new ValidationError('La línea de detalle ya no existe')
      const calibresActuales = actual.calibres.map((c: { calibreId: number }) => c.calibreId)
      const cambiaIdentidad =
        resto.especieId !== actual.especieId ||
        !variedadesCubren({ variedadesTodas: resto.variedadesTodas, variedadIds }, actual) ||
        (resto.categoriaId ?? null) !== actual.categoriaId ||
        resto.articuloId !== actual.articuloId ||
        (resto.tipoPalletId ?? null) !== actual.tipoPalletId ||
        !calibresIguales(calibreIds, calibresActuales)
      if (cambiaIdentidad) {
        throw new ValidationError(
          'No se puede modificar especie, quitar variedades, ni cambiar categoría, artículo, tipo de pallet o calibres: esta línea ya tiene cajas comprometidas por una Orden de Compra',
        )
      }
      if (resto.cajas < comprometido) {
        throw new ValidationError(`No se pueden reducir las cajas por debajo de lo ya comprometido por Orden de Compra (${comprometido})`)
      }
    }
    const detalle = await tx.notaVentaDetalle.update({
      where: { id },
      data: {
        ...resto,
        calibres: { deleteMany: {}, create: calibreIds.map((calibreId) => ({ calibreId })) },
      },
    })
    await sincronizarVariedades(tx, id, { variedadesTodas: resto.variedadesTodas, variedadIds }, actualizadoPor)
    await recalcularCuotasMontoUnitario(tx, detalle.notaVentaId)
    return tx.notaVentaDetalle.findUniqueOrThrow({ where: { id }, include: detalleInclude })
  })
}

// Revalida BAJO el lock de la línea que no haya sido eliminada entre el
// pre-check del service y la escritura.
async function exigirDetalleVigente(tx: Tx, id: number) {
  const vigente = await tx.notaVentaDetalle.findFirst({ where: { id, eliminadoEn: null }, select: { id: true } })
  if (!vigente) throw new ValidationError('La línea de detalle ya no existe')
}

// Soft delete (2026-12-04): la línea nunca se borra físicamente. Las líneas de
// OC eliminadas conservan su referencia; solo bloquean las OC vigentes.
export async function removeDetalle(id: number, notaVentaId: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    const comprometido = await getComprometidoBajoLock(tx, id)
    await exigirDetalleVigente(tx, id)
    if (comprometido > 0) {
      throw new ValidationError('No se puede eliminar una línea del Cierre Comercial que ya tiene cajas comprometidas por una Orden de Compra')
    }
    await tx.notaVentaDetalle.update({ where: { id }, data: { eliminadoEn: new Date(), eliminadoPor } })
    await recalcularCuotasMontoUnitario(tx, notaVentaId)
  })
}

// Solo retorna entidades activas y no eliminadas: un id ausente en el
// resultado se interpreta como "no existe / inactiva" (NV-IE-004).
export async function getEntidadTipos(ids: number[]) {
  return prisma.entidad.findMany({
    where: { id: { in: ids }, eliminadoEn: null, activo: true },
    select: { id: true, tipos: true },
  })
}

// Exportador por defecto del Cierre: la Entidad EXPORTADORA cuyo RUT coincide con
// el de la empresa activa (Agrosan). Robusto en multiempresa (AGDry tendría su
// propia EXPORTADORA). RUT comparado normalizado (sin puntos/guion). null si no hay.
export async function getExportadorPorDefecto() {
  const empresaId = getEmpresaIdActual()
  if (!empresaId) return null
  const empresa = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { rut: true, razonSocial: true } })
  if (!empresa) return null
  const norm = (s: string) => s.replace(/[.\-\s]/g, '').toUpperCase()
  const exportadoras = await prisma.entidad.findMany({
    where: { eliminadoEn: null, activo: true, tipos: { has: 'EXPORTADORA' } },
    select: { id: true, codigo: true, descripcion: true, razonSocial: true, identificador: true },
  })
  // 1) Por RUT de la empresa. 2) Respaldo (2026-11-30): misma razón social, para
  // empresas sin RUT cargado o con la entidad registrada con otro formato.
  if (empresa.rut) {
    const rutEmpresa = norm(empresa.rut)
    const porRut = exportadoras.find((e) => e.identificador && norm(e.identificador) === rutEmpresa)
    if (porRut) return porRut
  }
  const nombre = (s: string | null) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f.,]/g, '').replace(/\s+/g, ' ').trim().toUpperCase()
  const razon = nombre(empresa.razonSocial)
  if (!razon) return null
  return exportadoras.find((e) => nombre(e.razonSocial) === razon || nombre(e.descripcion) === razon) ?? null
}

export async function getDireccion(direccionId: number) {
  return prisma.entidadDireccion.findFirst({
    where: { id: direccionId, eliminadoEn: null },
    select: { id: true, entidadId: true },
  })
}

export async function getTipoEmbarque(id: number) {
  return prisma.tipoEmbarque.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getMercado(id: number) {
  return prisma.mercado.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getPais(id: number) {
  return prisma.pais.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

// Fase 2b: Pais ya no tiene mercadoId propio (ver MercadoPais) — la
// pertenencia se verifica contra la tabla puente, tenant-scoped por la
// extensión de Prisma.
export async function paisPerteneceAMercado(paisId: number, mercadoId: number): Promise<boolean> {
  const fila = await prisma.mercadoPais.findFirst({ where: { paisId, mercadoId } })
  return fila != null
}

export async function getPuerto(id: number) {
  return prisma.puerto.findFirst({
    where: { id, eliminadoEn: null, bloqueado: false },
    select: { id: true, paisId: true, tipoEmbarqueId: true },
  })
}

export async function getMoneda(id: number) {
  return prisma.moneda.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getArticuloTipo(articuloId: number) {
  return prisma.articulo.findUnique({
    where: { id: articuloId },
    select: {
      id: true,
      tipo: true,
      activo: true,
      descripcion: true,
      // Set permitido de etiquetas: principal ∪ adicionales (misma lógica que OC).
      etiquetaId: true,
      etiquetasAdicionales: { select: { etiquetaId: true } },
    },
  })
}

export async function getEspecie(especieId: number) {
  return prisma.especie.findFirst({ where: { id: especieId, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getVariedades(ids: number[]) {
  return prisma.variedad.findMany({
    where: { id: { in: ids }, eliminadoEn: null, bloqueado: false },
    select: { id: true, especieId: true },
  })
}

export async function getCategoria(categoriaId: number) {
  return prisma.categoria.findFirst({
    where: { id: categoriaId, eliminadoEn: null, bloqueado: false },
    select: { id: true, especieId: true },
  })
}

export async function getTipoPallet(id: number) {
  return prisma.tipoPallet.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getCalibresActivos(ids: number[]) {
  return prisma.calibre.findMany({
    where: { id: { in: ids }, eliminadoEn: null, bloqueado: false },
    select: { id: true, especieId: true },
  })
}

// Nota de Calidad / Condición vigente (tenant-scoped por la extensión).
export async function getNotaCalidad(id: number) {
  return prisma.notaCalidad.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getNotaCondicion(id: number) {
  return prisma.notaCondicion.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

// Usuarios marcados como responsables de venta con acceso a la empresa activa
// (solo id/nombre/email — nunca campos sensibles).
export async function listResponsablesVenta() {
  const empresaId = getEmpresaIdActual()
  return prisma.usuario.findMany({
    where: { eliminadoEn: null, esResponsableVenta: true, ...(empresaId ? { empresas: { some: { empresaId } } } : {}) },
    select: { id: true, nombre: true, email: true },
    orderBy: { nombre: 'asc' },
  })
}

// Usuario vigente para responsable de venta (Usuario no es tenant: se exige
// además acceso a la empresa activa vía UsuarioEmpresa).
export async function getUsuarioParaResponsable(id: string) {
  const empresaId = getEmpresaIdActual()
  return prisma.usuario.findFirst({
    where: { id, eliminadoEn: null, ...(empresaId ? { empresas: { some: { empresaId } } } : {}) },
    select: { id: true, esResponsableVenta: true },
  })
}

// Notify/Consignatario del cliente (2026-11-05, rev.): ¿la entidad está en la
// lista del cliente para ese rol? (el propio cliente se resuelve en el service).
export async function esRelacionDeCliente(clienteId: number, entidadId: number, rol: 'NOTIFY' | 'CONSIGNATARIO') {
  const fila = await prisma.entidadRelacionCliente.findFirst({
    where: { clienteId, entidadId, rol },
    select: { id: true },
  })
  return fila != null
}

export async function getContactoDeEntidad(contactoId: number, entidadId: number) {
  return prisma.entidadContacto.findFirst({ where: { id: contactoId, entidadId, eliminadoEn: null } })
}

export async function getFormaPago(id: number) {
  return prisma.formaPago.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getCondicionPago(id: number) {
  return prisma.condicionPago.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

// Valida que el Parametro exista, esté vigente y pertenezca al TipoParametro
// esperado (ej. 'TIPO_FLETE', 'MODALIDAD_VENTA') — evita que se seleccione un
// valor de un catálogo genérico distinto al del campo.
export async function getParametro(id: number, tipoParametroCodigo: string) {
  return prisma.parametro.findFirst({
    where: { id, eliminadoEn: null, bloqueado: false, tipoParametro: { codigo: tipoParametroCodigo } },
    select: { id: true },
  })
}

// Valida que la Cláusula de Venta (Incoterm) exista y esté vigente (2026-09-30:
// mantenedor propio ClausulaVenta, antes catálogo genérico Parametro).
export async function getClausulaVenta(id: number) {
  return prisma.clausulaVenta.findFirst({
    where: { id, eliminadoEn: null, bloqueado: false },
    select: { id: true },
  })
}

// Edición restringida al creador (2026-11-09). Usuario es global (no tenant).
export async function usuarioPuedeEditarCierresAjenos(userId: string): Promise<boolean> {
  const u = await prisma.usuario.findUnique({ where: { id: userId }, select: { puedeEditarCierresAjenos: true, eliminadoEn: true } })
  return !!u && u.eliminadoEn == null && u.puedeEditarCierresAjenos
}

export async function getNombreUsuario(id: string): Promise<string | null> {
  const u = await prisma.usuario.findUnique({ where: { id }, select: { nombre: true } })
  return u?.nombre ?? null
}

async function getNombresUsuarios(ids: string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids)]
  if (unicos.length === 0) return new Map()
  const usuarios = await prisma.usuario.findMany({ where: { id: { in: unicos } }, select: { id: true, nombre: true } })
  return new Map(usuarios.map((u) => [u.id, u.nombre]))
}

// ─── API Externa: alta/reemplazo de Cierre por codigoExterno ────────────────
// (2026-12-03, Docs/api-externa.md §4.2). Todo en una transacción: lock por
// (empresa, codigoExterno) → busca el Cierre → crea (con lock de folio) o
// reemplaza cabecera + líneas. Las reglas de bloqueo (R-EXT-1..3), el creador
// y la temporada se verifican DENTRO del lock para no tener TOCTOU contra otro
// PUT, un cierre/Embarque en la app o una OC que tome líneas.

export interface CierreExternoHeader {
  fecha: Date
  tipoVenta: 'EXPORTACION' | 'NACIONAL'
  clienteId: number
  exportadorId: number
  consignatarioId: number | null
  notifyId: number | null
  tipoEmbarqueId: number
  mercadoId: number
  paisDestinoId: number
  puertoDestinoId: number | null
  monedaId: number
  clausulaVentaId: number | null
  condicionPagoId: number | null
  formaPagoId: number | null
  contratoNaviero: 'AGROSAN_AGL' | 'CLIENTE'
  observaciones: string | null
}

export interface CierreExternoLinea {
  fechaCompromiso: Date
  especieId: number
  variedadIds: number[]
  variedadesTodas: boolean
  articuloId: number
  etiquetaId: number
  categoriaId: number | null
  tipoPalletId: number
  cantidadPallets: number
  cajasPorPallet: number
  cajas: number
  precio: string
  calibreIds: number[]
  calibreModo: 'ESPECIFICOS' | 'RANGO'
  notaCalidadHastaId: number | null
  notaCondicionHastaId: number | null
}

export interface GuardarCierreExternoInput {
  // Cliente API dueño: el Cierre se identifica por (empresa, cliente, código).
  clienteApiId: number
  codigoExterno: string
  header: CierreExternoHeader
  detalles: CierreExternoLinea[]
  // Temporada del header X-Temporada-Id (ya validada) o null si no vino.
  temporadaId: number | null
  // Usuario FAS autor/responsable asignado al cliente API.
  userId: string
}

export async function guardarCierreExterno(input: GuardarCierreExternoInput): Promise<{ id: number; creado: boolean }> {
  const { clienteApiId, codigoExterno, header, detalles, temporadaId, userId } = input
  const empresaId = getEmpresaIdActual()!
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_CIERRE_EXTERNO}::int, hashtext(${`${empresaId}:${clienteApiId}:${codigoExterno}`}))`

    const existente = await tx.notaVenta.findFirst({
      where: { clienteApiId, codigoExterno, eliminadoEn: null },
      select: { id: true, cerradoEn: true, temporadaId: true, condicionPagoId: true, detalles: { where: { eliminadoEn: null }, select: { id: true } } },
    })
    const lineasCuota = detalles.map((d) => ({ cajas: d.cajas, articuloId: d.articuloId }))
    const lineasCreate = detalles.map(({ calibreIds, variedadIds, ...resto }) => ({
      ...resto,
      calibres: { create: calibreIds.map((calibreId) => ({ calibreId })) },
      variedades: { create: variedadesCreate({ variedadesTodas: resto.variedadesTodas, variedadIds }) },
    }))

    if (!existente) {
      if (temporadaId == null) throw new ValidationError(`${MENSAJE_SIN_TEMPORADA} (cabecera X-Temporada-Id)`)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA}::int, 0)`
      const max = await tx.notaVenta.aggregate({ _max: { folio: true } })
      const folio = (max._max.folio ?? 0) + 1
      const cuotasPago = await cuotasDesdeCondicionPago(tx, header.condicionPagoId, lineasCuota)
      const nv = await tx.notaVenta.create({
        data: {
          empresaId,
          ...header,
          temporadaId,
          clienteApiId,
          codigoExterno,
          folio,
          responsableVentaId: userId,
          creadoPor: userId,
          cuotasPago: { create: cuotasPago },
          detalles: { create: lineasCreate },
        },
        select: { id: true },
      })
      return { id: nv.id, creado: true }
    }

    if (existente.cerradoEn) {
      throw new ConflictError('R-EXT-1: el Cierre Comercial está cerrado (bloqueado); debe reabrirse en FAS para modificarlo.')
    }
    if (temporadaId != null && temporadaId !== existente.temporadaId) {
      throw new ValidationError('La temporada de un Cierre no se puede cambiar: X-Temporada-Id no coincide con la del Cierre existente.')
    }
    const embarques = await tx.embarque.count({ where: { notaVentaId: existente.id, eliminadoEn: null } })
    if (embarques > 0) {
      throw new ConflictError('R-EXT-2: el Cierre Comercial ya tiene un Embarque asociado; no se puede reemplazar.')
    }
    // Mismo lock por línea que toman las OC al comprometer cajas (orden
    // ascendente para no cruzarse con otra transacción).
    const detalleIds = existente.detalles.map((d) => d.id).sort((a, b) => a - b)
    for (const detalleId of detalleIds) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA_DETALLE}::int, ${detalleId}::int)`
    }
    // Solo bloquean las líneas de OC vigentes: las líneas del Cierre se
    // eliminan con soft delete (2026-12-04), así que las de OC eliminadas
    // conservan su referencia sin chocar con la FK Restrict.
    const lineasOc = detalleIds.length
      ? await tx.ordenCompraLinea.count({ where: { eliminadoEn: null, notaVentaDetalleId: { in: detalleIds }, ordenCompra: { eliminadoEn: null } } })
      : 0
    if (lineasOc > 0) {
      throw new ConflictError('R-EXT-3: el Cierre Comercial tiene líneas referenciadas por Órdenes de Compra; no se puede reemplazar.')
    }

    await tx.notaVentaDetalle.updateMany({
      where: { notaVentaId: existente.id, eliminadoEn: null },
      data: { eliminadoEn: new Date(), eliminadoPor: userId },
    })
    await tx.notaVenta.update({
      where: { id: existente.id },
      data: { ...header, actualizadoPor: userId, detalles: { create: lineasCreate } },
    })
    if (header.condicionPagoId !== existente.condicionPagoId) {
      // Snapshot R12: solo se regenera si cambia la condición de pago.
      const cuotasPago = await cuotasDesdeCondicionPago(tx, header.condicionPagoId, lineasCuota)
      await tx.notaVentaCuotaPago.deleteMany({ where: { notaVentaId: existente.id } })
      await tx.notaVentaCuotaPago.createMany({ data: cuotasPago.map((c) => ({ notaVentaId: existente.id, ...c })) })
    } else {
      await recalcularCuotasMontoUnitario(tx, existente.id)
    }
    return { id: existente.id, creado: false }
  })
}

export async function getCierreExternoRespuesta(id: number) {
  return prisma.notaVenta.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      id: true, folio: true, codigoExterno: true, temporadaId: true, fecha: true, cerradoEn: true,
      detalles: {
        where: { eliminadoEn: null },
        orderBy: { id: 'asc' },
        select: {
          id: true, especieId: true, ...variedadesLineaCierreSelect, articuloId: true, etiquetaId: true,
          cantidadPallets: true, cajas: true, precio: true,
          calibres: { select: { calibreId: true } },
        },
      },
    },
  })
}

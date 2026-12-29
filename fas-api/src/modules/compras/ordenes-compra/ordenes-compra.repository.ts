import { Prisma } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import { filtroTemporadaActiva } from '../../../shared/temporada-documento.js'
import { buscarEntidad, contiene } from '../../../shared/busqueda-listado.js'
import { whereEstadosConEliminados, type ESTADO_ELIMINADO } from '../../../shared/estados-listado.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ValidationError } from '../../../shared/errors.js'
import { LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO, LOCK_NAMESPACE_NOTA_VENTA_DETALLE } from '../../../shared/advisory-locks.js'
import {
  lockInstructivosVinculo,
  revalidarInstructivosParaOc,
  revalidarInstructivosVinculadosAOc,
} from '../../../shared/instructivo-vinculo.js'
import type {
  OrdenCompraCreateInput,
  OrdenCompraUpdateInput,
  OrdenCompraLineaCreateInput,
  OrdenCompraLineaUpdateInput,
} from './ordenes-compra.types.js'
import { lineaCierreAdmiteVariedad, variedadesLineaCierreInclude, variedadesLineaCierreSelect } from '../../../shared/variedades-linea-cierre.js'
import { obtenerReglasCalce } from '../../config/empresas/reglas-calce.js'
import { campoActivo } from '../../../shared/reglas-calce.js'
import { asignarLineasACierre, diferenciasConLineaCierre, resumenMotivos, type LineaOcParaVinculo } from './vinculo-cierre.js'
import { descripcionComercialArticulo } from '../../../shared/articulo-descripcion.js'

const entidadSelect = { id: true, codigo: true, descripcion: true, razonSocial: true }
// descripcionExtranjera: la usa el PDF de la OC para emitir en inglés
// (2026-10-26); es un campo extra inofensivo para los demás consumidores.
const mantenedorSelect = { id: true, codigo: true, descripcion: true, descripcionExtranjera: true }

const includeDetalle = {
  entidadProductor: { select: entidadSelect },
  notaVenta: { select: { id: true, folio: true } },
  // N:M (2026-08-22, Etapa 2) — reemplaza el solicitudInspeccion singular.
  solicitudes: {
    select: { id: true, solicitudInspeccion: { select: { id: true, codigo: true, estado: true } } },
    orderBy: { id: 'asc' as const },
  },
  // Documento de respaldo alternativo (2026-11-30).
  instructivos: {
    select: { id: true, instructivo: { select: { id: true, numero: true, fechaInicioPrograma: true } } },
    orderBy: { id: 'asc' as const },
  },
  moneda: { select: mantenedorSelect },
  formaPago: { select: mantenedorSelect },
  destinoMercado: { select: mantenedorSelect },
  incoterm: { select: mantenedorSelect },
  // whatsapp: teléfono del comprador en el PDF de OC v3 (2026-11-06).
  responsable: { select: { id: true, nombre: true, email: true, whatsapp: true } },
  condicionPago: {
    select: { id: true, codigo: true, descripcion: true },
  },
  lineas: {
    where: { eliminadoEn: null },
    include: {
      especie: { select: mantenedorSelect },
      variedad: { select: mantenedorSelect },
      categoria: { select: mantenedorSelect },
      articulo: { select: { id: true, codigo: true, descripcion: true, descripcionComercial: true, descripcionExtranjera: true, etiqueta: true, kgNetoEnvase: true, kgBrutoEnvase: true } },
      etiqueta: { select: mantenedorSelect },
      // orden: presentación "Desde X hasta Y" en el PDF (calibreModo, 2026-11-09).
      calibres: { select: { calibre: { select: { ...mantenedorSelect, orden: true } } } },
      tipoPallet: { select: mantenedorSelect },
    },
  },
  cuotasPago: {
    include: {
      moneda: { select: mantenedorSelect },
      unidad: { select: mantenedorSelect },
    },
  },
}

export type EstadoListadoOc = 'BORRADOR' | 'EMITIDA' | 'RECEPCIONADA' | typeof ESTADO_ELIMINADO

export async function listOrdenesCompra(
  page: number,
  limit: number,
  entidadProductorId?: number,
  estado?: EstadoListadoOc[],
  temporadaId?: number,
  especieId?: number,
  q?: string,
  incluirEliminados = false,
) {
  const where: Prisma.OrdenCompraWhereInput = {
    // La cabecera X-Temporada-Id manda (2026-11-16, TEC-R1-001).
    ...filtroTemporadaActiva(temporadaId),
    ...(entidadProductorId ? { entidadProductorId } : {}),
    ...(especieId ? { lineas: { some: { eliminadoEn: null, especieId } } } : {}),
    AND: [
      // Estado multiselect + "Eliminado" (2026-12-10): los eliminados solo
      // aparecen si se piden (incluirEliminados o estado=ELIMINADO).
      whereEstadosConEliminados(estado, incluirEliminados, (estados) => ({ estado: { in: estados } })) as Prisma.OrdenCompraWhereInput,
      ...(q ? [{ OR: [{ numero: contiene(q) }, { entidadProductor: buscarEntidad(q) }] }] : []),
    ],
  }

  const [data, total] = await Promise.all([
    prisma.ordenCompra.findMany({
      where,
      include: {
        entidadProductor: { select: entidadSelect },
        moneda: { select: mantenedorSelect },
        notaVenta: { select: { id: true, folio: true } },
        // Para rotular la OC en el selector de la Recepción (2026-11-30).
        instructivos: { select: { instructivo: { select: { id: true, numero: true } } }, orderBy: { id: 'asc' } },
        // Columna "Especie(s)" del listado (2026-12-09): especies distintas de las líneas vigentes.
        lineas: {
          where: { eliminadoEn: null },
          select: { especieId: true, especie: { select: { id: true, descripcion: true } } },
          distinct: ['especieId'],
          orderBy: { especieId: 'asc' },
        },
      },
      orderBy: { id: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.ordenCompra.count({ where }),
  ])

  // Columna "Cierres por embarque" (2026-12-20): Cierres a los que se
  // embarcó la fruta de la OC — pallet de una Recepción de la OC, reservado a
  // un Embarque, y el Cierre de ese Embarque. Es la relación física (la misma
  // de la vista th_gc), distinta del Cierre de la cabecera (opcional).
  const cierresPorOc = await cierresPorEmbarqueDeOcs(data.map((oc) => oc.id))

  return {
    data: data.map(({ lineas, ...oc }) => ({
      ...oc,
      especies: lineas.map((l) => l.especie),
      cierresPorEmbarque: cierresPorOc.get(oc.id) ?? [],
    })),
    total,
  }
}

async function cierresPorEmbarqueDeOcs(ordenCompraIds: number[]) {
  const mapa = new Map<number, { id: number; folio: number }[]>()
  if (ordenCompraIds.length === 0) return mapa
  const pallets = await prisma.pallet.findMany({
    where: {
      eliminadoEn: null,
      recepcion: { ordenCompraId: { in: ordenCompraIds } },
      embarque: { eliminadoEn: null },
    },
    select: {
      recepcion: { select: { ordenCompraId: true } },
      embarque: { select: { notaVenta: { select: { id: true, folio: true } } } },
    },
    distinct: ['recepcionId', 'embarqueId'],
  })
  for (const p of pallets) {
    const ocId = p.recepcion?.ordenCompraId
    const nv = p.embarque?.notaVenta
    if (ocId == null || !nv) continue
    const lista = mapa.get(ocId) ?? []
    if (!lista.some((x) => x.id === nv.id)) lista.push(nv)
    mapa.set(ocId, lista)
  }
  for (const lista of mapa.values()) lista.sort((a, b) => a.folio - b.folio)
  return mapa
}

export async function getOrdenCompraById(id: number, incluirEliminado = false) {
  return prisma.ordenCompra.findFirst({ where: { id, ...(incluirEliminado ? {} : { eliminadoEn: null }) }, include: includeDetalle })
}

const LOCK_NAMESPACE_ORDEN_COMPRA = 490236

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any

// QA-RCV-007: el chequeo de "editable" (estado !== RECEPCIONADA) en el
// service corre ANTES de esta transacción — no es atómico con la mutación.
// Toma el mismo lock por ordenCompraId que recepciones.repository.ts usa
// para crear pallets, y vuelve a leer el estado ya bajo ese lock: sirve
// tanto para serializar dos ediciones concurrentes entre sí como para
// serializar una edición contra una Recepción en curso.
// OC ya recepcionada (2026-12-29): solo se corrigen datos de cabecera que no
// tocan lo recepcionado (líneas, productor, modalidad, Cierre, estado).
export const CAMPOS_EDITABLES_RECEPCIONADA = [
  'fecha',
  'responsableId',
  'destinoMercadoId',
  'solicitudInspeccionIds',
  'instructivoIds',
  'condicionPagoId',
  'formaPagoId',
  'monedaId',
  'incotermId',
  'observaciones',
] as const

export function camposNoEditablesRecepcionada(data: Record<string, unknown>): string[] {
  return Object.keys(data).filter(
    (k) => data[k] !== undefined && !(CAMPOS_EDITABLES_RECEPCIONADA as readonly string[]).includes(k),
  )
}

async function lockYVerificarEditable(tx: Tx, ordenCompraId: number, opts: { permitirRecepcionada?: boolean } = {}): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO}::int, ${ordenCompraId}::int)`
  // eliminadoEn: null — QA-RCV-008 (ronda 5): sin este filtro, una edición
  // en curso podía completarse igual sobre una OC que otra solicitud
  // eliminó (soft delete) mientras esperaba el lock — findUniqueOrThrow por
  // id solo no distingue una fila borrada de una activa.
  const actual = await tx.ordenCompra.findFirst({ where: { id: ordenCompraId, eliminadoEn: null }, select: { estado: true } })
  if (!actual) {
    throw new ValidationError('La Orden de Compra ya no existe')
  }
  if (actual.estado === 'RECEPCIONADA' && !opts.permitirRecepcionada) {
    throw new ValidationError('La Orden de Compra ya fue recepcionada y no puede editarse')
  }
}

// Cantidad real de la OC para las cuotas MONTO_UNITARIO (valorUnitario ×
// cantidad). Depende de la modalidad:
//
// - CAJAS: suma cajas totales (columna `cajas`, no `cantidadPallets ×
//   cajasPorPallet` — cajasPorPallet es solo referencial). Si la unidad de la
//   cuota es "KG", convierte a kilos usando el kgNetoEnvase del artículo
//   (embalaje) de cada línea — rechaza (422) si algún artículo no tiene peso
//   cargado, en vez de valorizar en cero en silencio (FAS-PMQ-R1-003).
// - GRANEL (2026-10-23): la fruta se compra por kilos; la cantidad real = suma
//   de `cantidadKilos`. En granel una cuota MONTO_UNITARIO solo tiene sentido en
//   Kilo (no hay cajas) — se rechaza cualquier otra unidad.
async function calcularCantidadReal(
  tx: Tx,
  lineas: { cajas: number | null; cantidadKilos: Prisma.Decimal | null; articuloId: number }[],
  unidadId: number,
  modalidad: 'CAJAS' | 'GRANEL',
): Promise<Prisma.Decimal> {
  const unidad = await tx.unidadMedida.findUnique({ where: { id: unidadId }, select: { codigo: true } })

  if (modalidad === 'GRANEL') {
    if (unidad?.codigo !== 'KG') {
      throw new ValidationError(
        'En modalidad granel la cuota por monto unitario debe estar expresada en Kilo (KG) — la compra es por kilos, no por cajas',
      )
    }
    let total = new Prisma.Decimal(0)
    for (const l of lineas) {
      total = total.plus(l.cantidadKilos ?? new Prisma.Decimal(0))
    }
    return total
  }

  const totalCajas = lineas.reduce((acc, l) => acc + (l.cajas ?? 0), 0)
  if (unidad?.codigo !== 'KG') return new Prisma.Decimal(totalCajas)

  const articuloIds = [...new Set(lineas.map((l) => l.articuloId))]
  const articulos: { id: number; kgNetoEnvase: Prisma.Decimal | null }[] = await tx.articulo.findMany({
    where: { id: { in: articuloIds } },
    select: { id: true, kgNetoEnvase: true },
  })
  const pesoPorArticulo = new Map(articulos.map((a) => [a.id, a.kgNetoEnvase]))

  let total = new Prisma.Decimal(0)
  for (const l of lineas) {
    const peso = pesoPorArticulo.get(l.articuloId)
    if (peso == null || peso.lte(0)) {
      throw new ValidationError(
        `No se puede calcular la cuota en Kilo: el artículo de una línea no tiene kg neto de envase cargado (id ${l.articuloId})`,
      )
    }
    total = total.plus(peso.mul(l.cajas ?? 0))
  }
  return total
}

// Las cuotas de pago no se cargan manualmente: se copian desde la plantilla
// de la Condición de Pago seleccionada (snapshot, no referencia viva — si la
// plantilla cambia después no afecta OCs ya creadas). Para la cuota con
// tipoValor MONTO_UNITARIO, además se resuelve y congela `montoCalculado`
// (valorUnitario × cantidad real de cajas/kilos de las líneas de esta OC).
async function cuotasDesdeCondicionPago(
  tx: Tx,
  condicionPagoId: number | null | undefined,
  lineas: { cajas: number | null; cantidadKilos: Prisma.Decimal | null; articuloId: number }[],
  modalidad: 'CAJAS' | 'GRANEL',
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
          ? (c.valorUnitario as Prisma.Decimal).mul(await calcularCantidadReal(tx, lineas, c.unidadId, modalidad))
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
// las líneas actuales — se llama cada vez que se agrega/edita/elimina una
// línea de la OC, para que el monto no quede congelado contra cantidades
// viejas (FAS-PMQ-R1-004). Consulta las líneas vigentes internamente (mismo
// patrón que notas-venta.repository.ts) en vez de recibirlas del caller.
async function recalcularCuotasMontoUnitario(tx: Tx, ordenCompraId: number) {
  const cuotasMontoUnitario = await tx.ordenCompraCuotaPago.findMany({
    where: { ordenCompraId, tipoValor: 'MONTO_UNITARIO' },
  })
  if (cuotasMontoUnitario.length === 0) return

  const orden = await tx.ordenCompra.findUniqueOrThrow({ where: { id: ordenCompraId }, select: { modalidad: true } })
  const lineas = await tx.ordenCompraLinea.findMany({
    where: { eliminadoEn: null, ordenCompraId },
    select: { cajas: true, cantidadKilos: true, articuloId: true },
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const cuota of cuotasMontoUnitario as any[]) {
    const montoCalculado = (cuota.valorUnitario as Prisma.Decimal).mul(
      await calcularCantidadReal(tx, lineas, cuota.unidadId, orden.modalidad),
    )
    await tx.ordenCompraCuotaPago.update({ where: { id: cuota.id }, data: { montoCalculado } })
  }
}

export async function createOrdenCompra(data: OrdenCompraCreateInput & { temporadaId: number }, creadoPor: string) {
  const anio = (data.fecha ?? new Date()).getFullYear()
  const prefijo = `OC-${anio}-`
  const { solicitudInspeccionIds, instructivoIds, ...resto } = data

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA}::int, ${anio}::int)`

    // FAS-OCIE-R1-001 (2026-12-01): exclusividad OC ↔ Recepción de Proceso
    // revalidada bajo el lock por Instructivo, dentro de esta transacción.
    if (instructivoIds && instructivoIds.length > 0) {
      await lockInstructivosVinculo(tx, instructivoIds)
      await revalidarInstructivosParaOc(tx, instructivoIds, data.entidadProductorId)
    }

    const total = await tx.ordenCompra.count({ where: { numero: { startsWith: prefijo } } })
    const numero = `${prefijo}${String(total + 1).padStart(4, '0')}`
    // Sin líneas al crear (se agregan de a una después, ver addLinea) —
    // mismo patrón que createNotaVenta.
    const cuotasPago = await cuotasDesdeCondicionPago(tx, data.condicionPagoId, [], data.modalidad ?? 'CAJAS')

    return tx.ordenCompra.create({
      data: {
        // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
        // este valor con la empresa activa del contexto — se declara aquí
        // solo para satisfacer el tipo requerido por Prisma.
        empresaId: getEmpresaIdActual()!,
        ...resto,
        numero,
        creadoPor,
        cuotasPago: { create: cuotasPago },
        // N:M (2026-08-22, Etapa 2) — el @@unique(empresaId, solicitudInspeccionId)
        // de la tabla puente es la última defensa contra doble vínculo; el
        // service ya valida antes con un mensaje amigable.
        solicitudes: {
          create: (solicitudInspeccionIds ?? []).map((solicitudInspeccionId) => ({ solicitudInspeccionId, creadoPor })),
        },
        instructivos: {
          create: (instructivoIds ?? []).map((instructivoId) => ({ instructivoId, creadoPor })),
        },
      },
      include: includeDetalle,
    })
  })
}

export async function updateOrdenCompra(id: number, data: OrdenCompraUpdateInput, actualizadoPor: string) {
  // temporadaId null no se persiste (columna NOT NULL; el service lo rechaza).
  const { solicitudInspeccionIds, instructivoIds, temporadaId, ...resto } = data
  return prisma.$transaction(async (tx) => {
    await lockYVerificarEditable(tx, id, { permitirRecepcionada: true })
    // Autoridad bajo lock (lee estado/modalidad/condición/notaVenta una sola vez):
    // el service ya hizo pre-checks amigables no bloqueados, pero la verdad para
    // mutar sale de acá, serializada contra addLinea/updateLinea por el mismo
    // LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO.
    const actual = await tx.ordenCompra.findUniqueOrThrow({
      where: { id },
      select: { notaVentaId: true, condicionPagoId: true, monedaId: true, modalidad: true, estado: true, entidadProductorId: true },
    })
    // Recepcionada (2026-12-29): revalidado bajo lock — la OC pudo
    // recepcionarse entre el pre-check del service y este punto.
    if (actual.estado === 'RECEPCIONADA') {
      const noEditables = camposNoEditablesRecepcionada(data as Record<string, unknown>)
      if (noEditables.length > 0) {
        throw new ValidationError(
          `La Orden de Compra ya fue recepcionada: solo se pueden editar los datos de cabecera (no ${noEditables.join(', ')})`,
        )
      }
    }
    // FAS-OCIE-R1-001/002 (2026-12-01): si se reemplaza el conjunto de
    // Instructivos, revalidar bajo el lock por Instructivo (orden de locks:
    // OC → Instructivos, igual que en createOrdenCompra).
    if (instructivoIds && instructivoIds.length > 0) {
      await lockInstructivosVinculo(tx, instructivoIds)
      await revalidarInstructivosParaOc(tx, instructivoIds, data.entidadProductorId ?? actual.entidadProductorId, id)
    } else if (
      instructivoIds === undefined &&
      data.entidadProductorId != null &&
      data.entidadProductorId !== actual.entidadProductorId
    ) {
      // FAS-OCIE-R2-003: cambia el productor sin reenviar Instructivos → los
      // ya vinculados deben ser del nuevo productor (revalidado bajo lock).
      await revalidarInstructivosVinculadosAOc(tx, id, data.entidadProductorId)
    }
    const cambiaModalidad = data.modalidad !== undefined && data.modalidad !== actual.modalidad
    const cambiaCondicion = data.condicionPagoId !== undefined && data.condicionPagoId !== actual.condicionPagoId

    // QA-APL-001: cambiar la modalidad (Cajas/Granel) solo en BORRADOR y sin
    // líneas — revalidado BAJO LOCK para que una línea agregada entre el
    // pre-check del service y este punto no deje una OC GRANEL con líneas CAJAS.
    if (cambiaModalidad) {
      if (actual.estado !== 'BORRADOR') {
        throw new ValidationError('La modalidad (Cajas/Granel) solo puede cambiarse mientras la Orden de Compra está en Borrador')
      }
      const lineasCount = await tx.ordenCompraLinea.count({ where: { eliminadoEn: null, ordenCompraId: id } })
      if (lineasCount > 0) {
        throw new ValidationError('No se puede cambiar la modalidad de una Orden de Compra que ya tiene líneas — elimínelas primero')
      }
    }

    // FAS-OCNV-001 (QA ronda 1): no cambiar el Cierre Comercial con líneas tomadas.
    if (data.notaVentaId !== undefined && data.notaVentaId !== actual.notaVentaId) {
      const lineasDeCierre = await tx.ordenCompraLinea.count({ where: { eliminadoEn: null, ordenCompraId: id, notaVentaDetalleId: { not: null } } })
      if (lineasDeCierre > 0) {
        throw new ValidationError(
          'No se puede cambiar el Cierre Comercial de la Orden de Compra: tiene líneas tomadas de un Cierre Comercial — elimínelas primero',
        )
      }
    }

    // QA-APL-002: regenerar/validar las cuotas cuando cambie la condición de pago
    // O la modalidad, usando SIEMPRE los valores EFECTIVOS finales. Así pasar a
    // GRANEL revalida las cuotas MONTO_UNITARIO contra la nueva modalidad (deben
    // estar en KG) aunque no se toque la condición. El snapshot es inmutable: solo
    // se regenera si algo relevante cambió (reenviar la condición sin cambios no
    // reescribe las cuotas).
    // Las Solicitudes de Pago al productor apuntan a las cuotas de la OC y
    // validan su moneda: con solicitudes vigentes no se regeneran las cuotas
    // ni se cambia la moneda (2026-12-29).
    const cambiaMoneda = data.monedaId !== undefined && data.monedaId !== actual.monedaId
    if (cambiaCondicion || cambiaMoneda) {
      const solicitudesVigentes = await tx.solicitudPagoLinea.count({
        where: { ordenCompraId: id, solicitudPago: { estado: { not: 'ANULADA' } } },
      })
      if (solicitudesVigentes > 0) {
        throw new ValidationError(
          `No se puede cambiar la ${cambiaCondicion ? 'condición de pago' : 'moneda'}: la Orden de Compra tiene Solicitudes de Pago vigentes — anúlelas primero`,
        )
      }
    }

    if (cambiaCondicion || cambiaModalidad) {
      // OC-REC-003 (QA 2026-12-29): null explícito = quitar la condición (sin
      // cuotas, compras.md §4); solo un campo omitido conserva la anterior.
      const condicionObjetivo = data.condicionPagoId !== undefined ? data.condicionPagoId : actual.condicionPagoId
      const modalidadObjetivo = data.modalidad ?? actual.modalidad
      const lineasActuales = await tx.ordenCompraLinea.findMany({ where: { eliminadoEn: null, ordenCompraId: id } })
      const cuotasPago = await cuotasDesdeCondicionPago(tx, condicionObjetivo, lineasActuales, modalidadObjetivo)
      await tx.ordenCompraCuotaPago.deleteMany({ where: { ordenCompraId: id } })
      await tx.ordenCompraCuotaPago.createMany({ data: cuotasPago.map((c) => ({ ordenCompraId: id, ...c })) })
    }
    // OC-GRANEL-A-001: las condiciones comerciales de granel solo valen en
    // modalidad GRANEL. Se nulifican BAJO LOCK contra la modalidad autoritativa
    // final (no la leída por el service fuera de la transacción), para que una
    // edición concurrente que pase la OC a CAJAS no deje condiciones de granel.
    const modalidadFinal = data.modalidad ?? actual.modalidad
    const condicionesGranelNulas = modalidadFinal === 'CAJAS'
      ? { porcentajeMinExportacion: null, modalidadEntregaGranel: null, envasesProporcionadosPor: null, encargadoDescartePor: null }
      : {}
    // Cierre asociado DESPUÉS de cargar líneas a mano (2026-12-14): se
    // vinculan solas las líneas que calzan exacto con una única línea del
    // Cierre. Va antes del update para que la respuesta ya traiga los vínculos.
    if (data.notaVentaId != null && data.notaVentaId !== actual.notaVentaId && modalidadFinal === 'CAJAS') {
      await autoVincularLineasACierre(tx, id, data.notaVentaId)
    }
    return tx.ordenCompra.update({
      where: { id },
      data: {
        ...resto,
        ...(temporadaId != null ? { temporadaId } : {}),
        ...condicionesGranelNulas,
        actualizadoPor,
        // N:M (2026-08-22, Etapa 2): si viene, reemplaza el conjunto completo
        // (mismo patrón que calibres en updateLinea) — si no viene, se
        // conservan los vínculos existentes.
        ...(solicitudInspeccionIds
          ? {
              solicitudes: {
                deleteMany: {},
                create: solicitudInspeccionIds.map((solicitudInspeccionId) => ({ solicitudInspeccionId, creadoPor: actualizadoPor })),
              },
            }
          : {}),
        ...(instructivoIds
          ? {
              instructivos: {
                deleteMany: {},
                create: instructivoIds.map((instructivoId) => ({ instructivoId, creadoPor: actualizadoPor })),
              },
            }
          : {}),
      },
      include: includeDetalle,
    })
  })
}

const lineaInclude = {
  especie: { select: mantenedorSelect },
  variedad: { select: mantenedorSelect },
  categoria: { select: mantenedorSelect },
  articulo: { select: { id: true, codigo: true, descripcion: true, descripcionComercial: true, etiqueta: true, kgNetoEnvase: true, kgBrutoEnvase: true } },
  etiqueta: { select: mantenedorSelect },
  calibres: { select: { calibre: { select: mantenedorSelect } } },
  tipoPallet: { select: mantenedorSelect },
}

// Resolución + validación autoritativa de una línea tomada del Cierre
// Comercial (FAS-OCNV-001/FAS-OCNV-004, QA ronda 2/arbitraje) — TODO lo que
// antes resolvía el service con una lectura no bloqueada (pertenencia al
// Cierre de la OC, categoría definida, calibres subconjunto, disponible) se
// vuelve a resolver acá, DESPUÉS de tomar el lock de la OC
// (lockYVerificarEditable, ya hecho por el caller) y el de
// LOCK_NAMESPACE_NOTA_VENTA_DETALLE (acá) — así una línea no puede insertarse
// contra un Cierre que la OC dejó de tener, ni con atributos
// (especie/variedad/categoría/artículo/tipoPallet) que Ventas alcanzó a
// cambiar en el hueco entre el pre-check amigable del service y este punto.
// El pre-check del service (resolverLineaDesdeCierre) queda solo como mensaje
// de UX rápido — la verdad para insertar/actualizar sale exclusivamente de
// acá. `excluirLineaId` se usa en updateLinea para no contarse a sí misma en
// la suma de comprometido.
async function resolverLineaCierreBajoLock(
  tx: Prisma.TransactionClient,
  notaVentaIdOrden: number | null,
  notaVentaDetalleId: number,
  calibreIdsSolicitados: number[],
  cajasSolicitadas: number,
  variedadIdSolicitada: number,
  excluirLineaId?: number,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA_DETALLE}::int, ${notaVentaDetalleId}::int)`
  const detalle = await tx.notaVentaDetalle.findFirst({ where: { id: notaVentaDetalleId, eliminadoEn: null }, select: notaVentaDetalleSelect })
  if (!detalle) throw new ValidationError('La línea de Cierre Comercial seleccionada ya no existe')
  if (notaVentaIdOrden == null || detalle.notaVentaId !== notaVentaIdOrden) {
    throw new ValidationError('La línea de Cierre Comercial seleccionada ya no pertenece al Cierre Comercial de esta Orden de Compra')
  }
  if (detalle.categoriaId == null) {
    throw new ValidationError('La línea del Cierre Comercial no tiene categoría definida — no se puede usar para una Orden de Compra')
  }
  const reglas = await obtenerReglasCalce()
  const calibresPermitidos = new Set(detalle.calibres.map((c) => c.calibreId))
  if (campoActivo(reglas, 'OC_CIERRE', 'CALIBRE') && calibreIdsSolicitados.some((id) => !calibresPermitidos.has(id))) {
    throw new ValidationError('Uno o más calibres no están permitidos por la línea del Cierre Comercial')
  }
  if (campoActivo(reglas, 'OC_CIERRE', 'VARIEDAD') && !lineaCierreAdmiteVariedad(detalle, variedadIdSolicitada)) {
    throw new ValidationError('La variedad no está entre las de la línea del Cierre Comercial')
  }
  const comprometidoAgg = await tx.ordenCompraLinea.aggregate({
    where: {
      eliminadoEn: null, notaVentaDetalleId,
      ordenCompra: { eliminadoEn: null },
      ...(excluirLineaId != null ? { id: { not: excluirLineaId } } : {}),
    },
    _sum: { cajas: true },
  })
  const disponible = detalle.cajas - (comprometidoAgg._sum.cajas ?? 0)
  if (campoActivo(reglas, 'OC_CIERRE', 'DISPONIBLE') && cajasSolicitadas > disponible) {
    throw new ValidationError(
      `La línea de Cierre Comercial solo tiene ${disponible} caja(s) disponible(s) — otra Orden de Compra tomó cajas mientras tanto`,
    )
  }
  return {
    especieId: detalle.especieId,
    // La variedad la elige la OC (validada arriba contra las de la línea).
    variedadId: variedadIdSolicitada,
    categoriaId: detalle.categoriaId,
    articuloId: detalle.articuloId,
    tipoPalletId: detalle.tipoPalletId,
  }
}

// Resuelve/valida la etiqueta de la línea contra el set permitido del artículo
// FINAL (el resuelto bajo lock), para que una línea de Cierre cuyo artículo
// cambió entre el pre-check y la transacción no quede con una etiqueta ajena a
// su artículo (FAS-EOCSP-004). Fija → autocompleta; dinámica sin elección → error.
async function resolverEtiquetaBajoLock(tx: Prisma.TransactionClient, articuloId: number, etiquetaId: number | null): Promise<number> {
  const art = await tx.articulo.findUnique({
    where: { id: articuloId },
    select: { descripcion: true, descripcionComercial: true, etiquetaId: true, etiquetasAdicionales: { select: { etiquetaId: true } } },
  })
  const permitidas = new Set<number>()
  if (art?.etiquetaId != null) permitidas.add(art.etiquetaId)
  for (const a of art?.etiquetasAdicionales ?? []) permitidas.add(a.etiquetaId)
  const nombre = art ? descripcionComercialArticulo(art) : `#${articuloId}`
  if (permitidas.size === 0) throw new ValidationError(`El artículo "${nombre}" no tiene etiqueta configurada`)
  if (etiquetaId != null) {
    if (!permitidas.has(etiquetaId)) {
      throw new ValidationError(`La etiqueta seleccionada no está permitida para el artículo "${nombre}" (pudo cambiar el artículo del Cierre Comercial) — recarga y reintenta`)
    }
    return etiquetaId
  }
  if (permitidas.size === 1) return [...permitidas][0]
  throw new ValidationError(`El artículo "${nombre}" tiene etiqueta dinámica — selecciona la etiqueta`)
}

export async function addLinea(ordenCompraId: number, data: OrdenCompraLineaCreateInput, modalidadEsperada: 'CAJAS' | 'GRANEL') {
  const { calibreIds, notaVentaDetalleId, ...resto } = data
  return prisma.$transaction(async (tx) => {
    await lockYVerificarEditable(tx, ordenCompraId)
    const orden = await tx.ordenCompra.findUniqueOrThrow({ where: { id: ordenCompraId }, select: { notaVentaId: true, modalidad: true } })
    // QA-APL-001 (árbitro ronda 2): compare-and-swap de modalidad BAJO LOCK. El
    // service validó y normalizó la línea con la modalidad leída antes de la
    // transacción; si cambió entre medio (un PATCH que pasó la OC a la otra
    // modalidad tomó el lock primero), la línea normalizada ya no corresponde —
    // se rechaza en vez de insertar una línea con el contrato de la otra modalidad.
    if (orden.modalidad !== modalidadEsperada) {
      throw new ValidationError('La modalidad de la Orden de Compra cambió mientras agregabas la línea. Recarga e inténtalo de nuevo.')
    }
    // Defensa bajo lock: una OC granel nunca toma líneas de un Cierre Comercial.
    if (orden.modalidad === 'GRANEL' && notaVentaDetalleId != null) {
      throw new ValidationError('Una Orden de Compra en modalidad granel no puede tomar líneas de un Cierre Comercial')
    }
    // camposCierre pisa cualquier especie/variedad/categoría/artículo/
    // tipoPallet que el caller haya resuelto antes del lock — la fuente de
    // verdad es exclusivamente la lectura fresca de acá (FAS-OCNV-001/004).
    // Solo aplica en CAJAS (el Cierre Comercial es de fruta embalada; el
    // service bloquea líneas de Cierre en granel).
    let camposCierre: Partial<typeof resto> = {}
    if (notaVentaDetalleId != null) {
      camposCierre = await resolverLineaCierreBajoLock(tx, orden.notaVentaId, notaVentaDetalleId, calibreIds, resto.cajas ?? 0, resto.variedadId)
    }
    // Etiqueta: solo en CAJAS. En GRANEL el artículo no lleva etiqueta (FAS-EOCSP-004
    // re-resuelve la etiqueta contra el artículo FINAL bajo lock solo para cajas).
    const etiquetaFinal = orden.modalidad === 'GRANEL'
      ? null
      : await resolverEtiquetaBajoLock(tx, camposCierre.articuloId ?? resto.articuloId, resto.etiquetaId ?? null)
    const linea = await tx.ordenCompraLinea.create({
      data: {
        ...resto,
        ...camposCierre,
        etiquetaId: etiquetaFinal,
        ordenCompraId,
        notaVentaDetalleId: notaVentaDetalleId ?? null,
        calibres: { create: calibreIds.map((calibreId) => ({ calibreId })) },
      },
      include: lineaInclude,
    })
    await recalcularCuotasMontoUnitario(tx, ordenCompraId)
    return linea
  })
}

export async function getLineaById(id: number) {
  return prisma.ordenCompraLinea.findFirst({
    where: { id, eliminadoEn: null },
    select: { id: true, ordenCompraId: true, notaVentaDetalleId: true },
  })
}

export async function updateLinea(ordenCompraId: number, id: number, data: OrdenCompraLineaUpdateInput, modalidadEsperada: 'CAJAS' | 'GRANEL') {
  const { calibreIds, ...resto } = data
  return prisma.$transaction(async (tx) => {
    await lockYVerificarEditable(tx, ordenCompraId)
    // notaVentaDetalleId no viene en el UpdateInput (inmutable post-creación,
    // ver ordenes-compra.types.ts) — se lee la línea vigente para saber si
    // corresponde revalidar el disponible.
    const lineaActual = await tx.ordenCompraLinea.findFirst({ where: { id, eliminadoEn: null }, select: { notaVentaDetalleId: true } })
    if (!lineaActual) throw new ValidationError('La línea de la Orden de Compra ya no existe')
    const orden = await tx.ordenCompra.findUniqueOrThrow({ where: { id: ordenCompraId }, select: { notaVentaId: true, modalidad: true } })
    // QA-APL-001 (árbitro ronda 2): compare-and-swap de modalidad bajo lock —
    // la línea se normalizó con la modalidad leída por el service antes de la tx.
    if (orden.modalidad !== modalidadEsperada) {
      throw new ValidationError('La modalidad de la Orden de Compra cambió mientras editabas la línea. Recarga e inténtalo de nuevo.')
    }
    let camposCierre: Partial<typeof resto> = {}
    if (lineaActual?.notaVentaDetalleId != null) {
      camposCierre = await resolverLineaCierreBajoLock(tx, orden.notaVentaId, lineaActual.notaVentaDetalleId, calibreIds, resto.cajas ?? 0, resto.variedadId, id)
    }
    // Etiqueta: solo en CAJAS (ver addLinea). En GRANEL queda null.
    const etiquetaFinal = orden.modalidad === 'GRANEL'
      ? null
      : await resolverEtiquetaBajoLock(tx, camposCierre.articuloId ?? resto.articuloId, resto.etiquetaId ?? null)
    const linea = await tx.ordenCompraLinea.update({
      where: { id },
      data: {
        ...resto,
        ...camposCierre,
        etiquetaId: etiquetaFinal,
        calibres: { deleteMany: {}, create: calibreIds.map((calibreId) => ({ calibreId })) },
      },
      include: lineaInclude,
    })
    await recalcularCuotasMontoUnitario(tx, linea.ordenCompraId)
    return linea
  })
}

// Soft delete (2026-12-04): la línea conserva su vínculo con la línea del
// Cierre; al quedar eliminada deja de contar como cajas comprometidas.
export async function removeLinea(id: number, ordenCompraId: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarEditable(tx, ordenCompraId)
    const res = await tx.ordenCompraLinea.updateMany({
      where: { id, ordenCompraId, eliminadoEn: null },
      data: { eliminadoEn: new Date(), eliminadoPor },
    })
    if (res.count === 0) throw new ValidationError('La línea de la Orden de Compra ya no existe')
    await recalcularCuotasMontoUnitario(tx, ordenCompraId)
  })
}

// Emisión del documento oficial = transición BORRADOR -> EMITIDA (2026-10-05).
// Idempotente: el updateMany con estado=BORRADOR en el where actúa como
// compare-and-swap — una OC ya EMITIDA o RECEPCIONADA no se toca (count: 0),
// y dos emisiones concurrentes del mismo documento no la "re-emiten". La
// dispara documentos.service.emitirDocumento tras congelar el PDF.
export async function marcarOrdenCompraEmitida(id: number, actualizadoPor: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    // QA-APL-001 (árbitro ronda 2): toma el mismo advisory lock por OC que
    // updateOrdenCompra/addLinea/updateLinea. Serializa la emisión contra un
    // cambio de modalidad en curso — sin esto, una emisión podía completarse
    // entre la lectura "estado = BORRADOR" del PATCH de modalidad y su escritura,
    // dejando que el cambio de modalidad aterrizara sobre una OC ya EMITIDA. El
    // updateMany con estado=BORRADOR en el where sigue siendo el compare-and-swap.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO}::int, ${id}::int)`
    const result = await tx.ordenCompra.updateMany({
      where: { id, estado: 'BORRADOR', eliminadoEn: null },
      data: { estado: 'EMITIDA', actualizadoPor },
    })
    return result.count
  })
}

export async function softDeleteOrdenCompra(id: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockYVerificarEditable(tx, id)
    // Libera las Solicitudes de Inspección vinculadas (2026-08-22, decisión
    // de negocio, Christian): una OC eliminada no debe bloquear su Solicitud
    // para siempre — se borran las filas de la tabla puente (no la propia
    // Solicitud ni la OC, que sigue existiendo vía soft delete).
    await tx.ordenCompraSolicitudInspeccion.deleteMany({ where: { ordenCompraId: id } })
    // Mismo criterio para los Instructivos de Embalaje (2026-11-30).
    await tx.ordenCompraInstructivoEmbalaje.deleteMany({ where: { ordenCompraId: id } })
    return tx.ordenCompra.update({
      where: { id },
      data: { eliminadoEn: new Date(), eliminadoPor },
    })
  })
}

export async function getEntidadProductor(id: number) {
  return prisma.entidad.findFirst({
    where: { id, eliminadoEn: null, activo: true },
    select: { id: true, tipos: true },
  })
}

export async function getNotaVenta(id: number) {
  return prisma.notaVenta.findFirst({ where: { id, eliminadoEn: null }, select: { id: true, mercadoId: true } })
}

// ─── Línea de Cierre Comercial → Línea de OC (2026-08-23) ─────────────────

const notaVentaDetalleSelect = {
  id: true,
  notaVentaId: true,
  especieId: true,
  // Varias variedades (2026-12-14): la línea de OC elige UNA de estas (o
  // cualquiera de la especie si la línea del Cierre es "Todas").
  ...variedadesLineaCierreSelect,
  categoriaId: true,
  articuloId: true,
  tipoPalletId: true,
  cajas: true,
  calibreModo: true,
  calibres: { select: { calibreId: true } },
}

export async function getNotaVentaDetalle(id: number) {
  return prisma.notaVentaDetalle.findFirst({ where: { id, eliminadoEn: null }, select: notaVentaDetalleSelect })
}

// Cajas ya comprometidas por OrdenCompraLinea vigentes (de OC no eliminadas)
// contra una línea del Cierre — lectura no bloqueada, para el pre-check
// "amigable" del service. La autoridad real bajo lock está en
// verificarDisponibleBajoLock (arriba, dentro de addLinea/updateLinea).
export async function getCajasComprometidas(notaVentaDetalleId: number, excluirLineaId?: number) {
  const result = await prisma.ordenCompraLinea.aggregate({
    where: {
      eliminadoEn: null, notaVentaDetalleId,
      ordenCompra: { eliminadoEn: null },
      ...(excluirLineaId != null ? { id: { not: excluirLineaId } } : {}),
    },
    _sum: { cajas: true },
  })
  return result._sum.cajas ?? 0
}

// ─── Vincular líneas existentes de la OC a líneas del Cierre (2026-12-14) ──
// Caso real: la OC se arma sin Cierre (líneas cargadas a mano) y el Cierre se
// asocia después en la cabecera. Esas líneas quedaban con notaVentaDetalleId
// null → el Cierre seguía "Pendiente" en Estado OC y su disponible no las
// descontaba. Decisiones de negocio (Christian, 2026-12-14):
//  - Coincidencia EXACTA con la línea del Cierre (especie, variedad,
//    categoría, artículo, tipo de pallet y calibres dentro de los del Cierre):
//    vincular nunca reescribe la línea de la OC.
//  - Se permite en cualquier estado de la OC, incluida RECEPCIONADA: el
//    vínculo no cambia fruta, cajas ni precios, solo declara qué parte del
//    Cierre cubre la línea.

const lineaParaVinculoSelect = {
  id: true, especieId: true, variedadId: true, categoriaId: true, articuloId: true,
  tipoPalletId: true, cajas: true, notaVentaDetalleId: true,
  calibres: { select: { calibreId: true } },
} as const

export { diferenciasConLineaCierre }

// Lock de la OC SIN exigir que sea editable (a diferencia de
// lockYVerificarEditable): el vínculo se permite también en RECEPCIONADA.
async function lockOrdenVigente(tx: Tx, ordenCompraId: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO}::int, ${ordenCompraId}::int)`
  const orden = await tx.ordenCompra.findFirst({
    where: { id: ordenCompraId, eliminadoEn: null },
    select: { notaVentaId: true, modalidad: true },
  })
  if (!orden) throw new ValidationError('La Orden de Compra ya no existe')
  return orden
}

// Solo el precio de la línea (2026-12-29): no pasa por lockYVerificarEditable
// porque se permite con la OC recepcionada. Mismo lock que el resto de las
// mutaciones de la OC.
export async function actualizarPrecioLinea(ordenCompraId: number, lineaId: number, precio: number) {
  return prisma.$transaction(async (tx) => {
    const orden = await lockOrdenVigente(tx, ordenCompraId)
    const linea = await tx.ordenCompraLinea.findFirst({ where: { id: lineaId, ordenCompraId, eliminadoEn: null }, select: { id: true } })
    if (!linea) throw new ValidationError('La línea de la Orden de Compra ya no existe')
    return tx.ordenCompraLinea.update({
      where: { id: lineaId },
      data: orden.modalidad === 'GRANEL' ? { precioUsdKilo: precio } : { precioUsdCaja: precio },
      include: lineaInclude,
    })
  })
}

async function cajasComprometidasBajoLock(tx: Tx, notaVentaDetalleId: number): Promise<number> {
  const agg = await tx.ordenCompraLinea.aggregate({
    where: { eliminadoEn: null, notaVentaDetalleId, ordenCompra: { eliminadoEn: null } },
    _sum: { cajas: true },
  })
  return agg._sum.cajas ?? 0
}

export async function vincularLineaCierre(ordenCompraId: number, lineaId: number, notaVentaDetalleId: number) {
  return prisma.$transaction(async (tx) => {
    const orden = await lockOrdenVigente(tx, ordenCompraId)
    if (orden.notaVentaId == null) {
      throw new ValidationError('La Orden de Compra no tiene un Cierre Comercial asociado')
    }
    if (orden.modalidad === 'GRANEL') {
      throw new ValidationError('Una Orden de Compra en modalidad granel no puede vincular líneas a un Cierre Comercial')
    }
    const linea = await tx.ordenCompraLinea.findFirst({
      where: { id: lineaId, ordenCompraId, eliminadoEn: null },
      select: lineaParaVinculoSelect,
    })
    if (!linea) throw new ValidationError('La línea de la Orden de Compra ya no existe')
    if (linea.notaVentaDetalleId != null) {
      throw new ValidationError('La línea ya está vinculada a una línea del Cierre Comercial — desvincúlela primero')
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA_DETALLE}::int, ${notaVentaDetalleId}::int)`
    const detalle = await tx.notaVentaDetalle.findFirst({ where: { id: notaVentaDetalleId, eliminadoEn: null }, select: notaVentaDetalleSelect })
    if (!detalle) throw new ValidationError('La línea de Cierre Comercial seleccionada no existe')
    if (detalle.notaVentaId !== orden.notaVentaId) {
      throw new ValidationError('La línea seleccionada no pertenece al Cierre Comercial de esta Orden de Compra')
    }
    const reglas = await obtenerReglasCalce()
    const dif = diferenciasConLineaCierre(linea, detalle, reglas)
    if (dif.length > 0) {
      throw new ValidationError(
        `La línea de la Orden de Compra no coincide con la línea del Cierre Comercial (difiere en: ${dif.join(', ')})`,
      )
    }
    const disponible = detalle.cajas - (await cajasComprometidasBajoLock(tx, notaVentaDetalleId))
    const cajas = linea.cajas ?? 0
    if (campoActivo(reglas, 'OC_CIERRE', 'DISPONIBLE') && cajas > disponible) {
      throw new ValidationError(
        `La línea del Cierre Comercial solo tiene ${disponible} caja(s) disponible(s) y la línea de la Orden de Compra tiene ${cajas}`,
      )
    }
    return tx.ordenCompraLinea.update({ where: { id: lineaId }, data: { notaVentaDetalleId }, include: lineaInclude })
  })
}

export async function desvincularLineaCierre(ordenCompraId: number, lineaId: number) {
  return prisma.$transaction(async (tx) => {
    await lockOrdenVigente(tx, ordenCompraId)
    const res = await tx.ordenCompraLinea.updateMany({
      where: { id: lineaId, ordenCompraId, eliminadoEn: null, notaVentaDetalleId: { not: null } },
      data: { notaVentaDetalleId: null },
    })
    if (res.count === 0) throw new ValidationError('La línea de la Orden de Compra no existe o no está vinculada a un Cierre Comercial')
    return tx.ordenCompraLinea.findUniqueOrThrow({ where: { id: lineaId }, include: lineaInclude })
  })
}

// Al asociar un Cierre a una OC que ya tiene líneas (updateOrdenCompra, bajo
// el lock de la OC): vincula las líneas sueltas con la MISMA asignación que
// decide si el Cierre se puede usar (vinculo-cierre.ts, 2026-12-17) — calce
// exacto y cajas dentro del disponible, sumando si varias caen en la misma
// línea del Cierre. Si alguna no se puede asignar (el cupo cambió desde el
// pre-check), se rechaza el cambio de Cierre completo. Los locks de
// las líneas del Cierre se toman en orden de id para no cruzarse con otra
// transacción que tome varios; el disponible se relee bajo esos locks.
async function autoVincularLineasACierre(tx: Tx, ordenCompraId: number, notaVentaId: number) {
  const lineas: (LineaOcParaVinculo & { notaVentaDetalleId: number | null })[] = await tx.ordenCompraLinea.findMany({
    where: { ordenCompraId, eliminadoEn: null, notaVentaDetalleId: null },
    select: lineaParaVinculoSelect,
    orderBy: { id: 'asc' },
  })
  if (lineas.length === 0) return
  const filasIds: { id: number }[] = await tx.notaVentaDetalle.findMany({ where: { notaVentaId, eliminadoEn: null }, select: { id: true }, orderBy: { id: 'asc' } })
  const ids = filasIds.map((d) => d.id)
  for (const detalleId of ids) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_NOTA_VENTA_DETALLE}::int, ${detalleId}::int)`
  }
  // Relectura bajo lock: Ventas pudo editar/eliminar líneas en el hueco.
  const detalles = await tx.notaVentaDetalle.findMany({ where: { notaVentaId, eliminadoEn: null, id: { in: ids } }, select: notaVentaDetalleSelect, orderBy: { id: 'asc' } })
  const disponibles = new Map<number, number>()
  for (const d of detalles) disponibles.set(d.id, d.cajas - (await cajasComprometidasBajoLock(tx, d.id)))
  const { asignacion, motivos } = asignarLineasACierre(lineas, detalles, disponibles, await obtenerReglasCalce())
  // OC-CE-001: el pre-check del service corre sin locks; si en el hueco otra
  // OC tomó cupo (o Ventas editó el Cierre), aquí la asignación queda
  // incompleta → se aborta TODO (ni vínculos ni cabecera), regla 2026-12-17.
  if (motivos.length > 0 || asignacion.size !== lineas.length) {
    throw new ValidationError(`No se puede utilizar ese Cierre Comercial: ${resumenMotivos(motivos) ?? 'no cubre todas las líneas de la Orden de Compra'}`)
  }
  for (const [lineaId, detalleId] of asignacion) {
    await tx.ordenCompraLinea.update({ where: { id: lineaId }, data: { notaVentaDetalleId: detalleId } })
  }
}

// Elegibilidad de Cierres para una OC ya creada (2026-12-17): el selector de
// Cierre lista todos, pero deshabilita los que no cubren las líneas de la OC
// (ver asignarLineasACierre). El disponible de cada línea del Cierre descuenta
// lo comprometido por OTRAS OC (no por esta).
export async function elegibilidadCierresParaOc(ordenCompraId: number, notaVentaIds: number[]) {
  const lineas = await prisma.ordenCompraLinea.findMany({
    where: { ordenCompraId, eliminadoEn: null },
    select: lineaParaVinculoSelect,
    orderBy: { id: 'asc' },
  })
  if (lineas.length === 0 || notaVentaIds.length === 0) {
    return notaVentaIds.map((notaVentaId) => ({ notaVentaId, utilizable: true, motivo: null as string | null }))
  }
  const detalles = await prisma.notaVentaDetalle.findMany({
    where: { notaVentaId: { in: notaVentaIds }, eliminadoEn: null },
    select: notaVentaDetalleSelect,
    orderBy: { id: 'asc' },
  })
  const comprometidos = detalles.length === 0
    ? []
    : await prisma.ordenCompraLinea.groupBy({
        by: ['notaVentaDetalleId'],
        where: {
          eliminadoEn: null,
          notaVentaDetalleId: { in: detalles.map((d) => d.id) },
          ordenCompraId: { not: ordenCompraId },
          ordenCompra: { eliminadoEn: null },
        },
        _sum: { cajas: true },
      })
  const comprometido = new Map(comprometidos.map((c) => [c.notaVentaDetalleId, c._sum.cajas ?? 0]))
  const disponibles = new Map(detalles.map((d) => [d.id, d.cajas - (comprometido.get(d.id) ?? 0)]))
  const reglas = await obtenerReglasCalce()
  return notaVentaIds.map((notaVentaId) => {
    const { motivos } = asignarLineasACierre(lineas, detalles.filter((d) => d.notaVentaId === notaVentaId), disponibles, reglas)
    return { notaVentaId, utilizable: motivos.length === 0, motivo: resumenMotivos(motivos) }
  })
}

// Líneas del Cierre con su disponible calculado — alimenta la grilla del
// formulario de OC al elegir un Cierre Comercial. Se resuelve en 2 pasadas
// (traer líneas, agregar comprometido por línea) porque Prisma no soporta
// un groupBy anidado en una sola query contra una relación N:1 indirecta.
export async function getNotaVentaDetalleConDisponibilidad(notaVentaId: number) {
  const lineas = await prisma.notaVentaDetalle.findMany({
    where: { notaVentaId, eliminadoEn: null },
    include: {
      especie: { select: mantenedorSelect },
      // Varias variedades (2026-12-14): la grilla deja elegir una de estas.
      ...variedadesLineaCierreInclude,
      categoria: { select: mantenedorSelect },
      articulo: { select: { id: true, codigo: true, descripcion: true, descripcionComercial: true } },
      // Etiqueta (Marca) resuelta en el Cierre: la OC la usa como valor inicial
      // al tomar esta línea (editable, 2026-10-18).
      etiqueta: { select: mantenedorSelect },
      tipoPallet: { select: mantenedorSelect },
      calibres: { select: { calibre: { select: mantenedorSelect } } },
    },
    orderBy: { id: 'asc' },
  })
  if (lineas.length === 0) return []

  const comprometidos = await prisma.ordenCompraLinea.groupBy({
    by: ['notaVentaDetalleId'],
    where: { eliminadoEn: null, notaVentaDetalleId: { in: lineas.map((l) => l.id) }, ordenCompra: { eliminadoEn: null } },
    _sum: { cajas: true },
  })
  const comprometidoPorLinea = new Map(comprometidos.map((c) => [c.notaVentaDetalleId, c._sum.cajas ?? 0]))

  return lineas.map((l) => {
    const cajasComprometidas = comprometidoPorLinea.get(l.id) ?? 0
    return { ...l, cajasComprometidas, cajasDisponibles: l.cajas - cajasComprometidas }
  })
}

// Inspecciones de Compra vinculadas a la OC (opcional, N:M): deben ser del
// mismo productor de la OC, en cualquier estado (2026-11-16) — se valida
// completo desde el service; este helper solo trae los datos necesarios.
export async function getSolicitudesInspeccion(ids: number[]) {
  return prisma.solicitudInspeccion.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    select: { id: true, estado: true, entidadProductorId: true },
  })
}

// Opciones del selector de Inspección de Compra de la OC (2026-11-16): del
// productor de la OC, no eliminadas y libres (sin OC) o ya vinculadas a esta
// misma OC. Una OC eliminada libera sus vínculos (softDelete borra el puente),
// así que "sin fila en el puente" = libre.
export async function listOpcionesSolicitudInspeccion(entidadProductorId: number, ordenCompraId?: number) {
  return prisma.solicitudInspeccion.findMany({
    where: {
      eliminadoEn: null,
      entidadProductorId,
      // Canceladas (2026-12-14): la inspección no se realizó, no se ofrecen.
      estado: { not: 'CANCELADA' },
      OR: [
        { ordenesCompra: { none: {} } },
        ...(ordenCompraId != null ? [{ ordenesCompra: { some: { ordenCompraId } } }] : []),
      ],
    },
    select: {
      id: true,
      codigo: true,
      estado: true,
      entidadProductorId: true,
      fechaHora: true,
      creadoEn: true,
    },
    orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
    take: 500,
  })
}

// Solicitudes de la lista que ya están vinculadas a OTRA Orden de Compra
// (excluyendo la propia, en una edición) — dato para un mensaje de error
// amigable antes de chocar con el @@unique de la tabla puente.
export async function getSolicitudesYaVinculadas(ids: number[], excluirOrdenCompraId?: number) {
  return prisma.ordenCompraSolicitudInspeccion.findMany({
    where: {
      solicitudInspeccionId: { in: ids },
      ...(excluirOrdenCompraId != null ? { ordenCompraId: { not: excluirOrdenCompraId } } : {}),
    },
    select: { solicitudInspeccionId: true, ordenCompraId: true },
  })
}

// Documento de respaldo "Instructivo de Embalaje" (2026-11-30).
export async function getInstructivosEmbalaje(ids: number[]) {
  return prisma.instructivoEmbalaje.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    select: { id: true, entidadProductorId: true },
  })
}

export async function getInstructivosYaVinculados(ids: number[], excluirOrdenCompraId?: number) {
  return prisma.ordenCompraInstructivoEmbalaje.findMany({
    where: {
      instructivoId: { in: ids },
      ...(excluirOrdenCompraId != null ? { ordenCompraId: { not: excluirOrdenCompraId } } : {}),
    },
    select: { instructivoId: true, ordenCompraId: true },
  })
}

// Instructivos ya usados en una Recepción de Proceso activa.
export async function getInstructivosEnRecepcionProceso(ids: number[]) {
  return prisma.recepcionInstructivoEmbalaje.findMany({
    where: { instructivoId: { in: ids }, recepcion: { eliminadoEn: null } },
    select: { instructivoId: true },
  })
}

// Opciones del selector: del productor, no eliminados, sin Recepción de
// Proceso activa y libres (sin OC) o ya vinculados a esta misma OC.
export async function listOpcionesInstructivo(entidadProductorId: number, ordenCompraId?: number) {
  return prisma.instructivoEmbalaje.findMany({
    where: {
      eliminadoEn: null,
      entidadProductorId,
      recepciones: { none: { recepcion: { eliminadoEn: null } } },
      OR: [
        { ordenesCompra: { none: {} } },
        ...(ordenCompraId != null ? [{ ordenesCompra: { some: { ordenCompraId } } }] : []),
      ],
    },
    select: { id: true, numero: true, fechaInicioPrograma: true, entidadProductorId: true, creadoEn: true },
    orderBy: [{ numero: 'desc' }],
    take: 500,
  })
}

export async function getMoneda(id: number) {
  return prisma.moneda.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getFormaPago(id: number) {
  return prisma.formaPago.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getMercado(id: number) {
  return prisma.mercado.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

// Valida que la Cláusula de Venta (Incoterm) exista y esté vigente (2026-09-30:
// mantenedor propio ClausulaVenta, antes catálogo genérico Parametro).
export async function getClausulaVenta(id: number) {
  return prisma.clausulaVenta.findFirst({
    where: { id, eliminadoEn: null, bloqueado: false },
    select: { id: true },
  })
}

export async function getCondicionPago(id: number) {
  return prisma.condicionPago.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getUsuarioResponsable(id: string) {
  return prisma.usuario.findFirst({
    where: { id, eliminadoEn: null, esResponsableVenta: true },
    select: { id: true },
  })
}

export async function getEspecie(id: number) {
  return prisma.especie.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getVariedad(id: number) {
  return prisma.variedad.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true, especieId: true } })
}

export async function getCategoria(id: number) {
  return prisma.categoria.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true, especieId: true } })
}

export async function getCalibresActivos(ids: number[]) {
  return prisma.calibre.findMany({
    where: { id: { in: ids }, eliminadoEn: null, bloqueado: false },
    select: { id: true, especieId: true },
  })
}

export async function getArticuloTipo(id: number) {
  return prisma.articulo.findUnique({
    where: { id },
    select: {
      id: true,
      tipo: true,
      activo: true,
      descripcion: true,
      descripcionComercial: true,
      // Set de etiquetas permitido = principal ∪ adicionales (2026-10-15).
      etiquetaId: true,
      etiquetasAdicionales: { select: { etiquetaId: true } },
    },
  })
}

export async function getTipoPallet(id: number) {
  return prisma.tipoPallet.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

import { Prisma } from '@prisma/client'
import type { EstadoCobranza, NaturalezaCuentaCorriente } from '@prisma/client'
import { prisma } from '../../../lib/prisma.js'
import { ValidationError } from '../../../shared/errors.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION, LOCK_NAMESPACE_EMBARQUE_DESPACHO, LOCK_NAMESPACE_PROFORMA_PRODUCTOR_PROCESO } from '../../../shared/advisory-locks.js'
import type { CuotaCalculada } from './cobranza-estado.js'
import type { FacturasNacionalListFilters } from './factura-nacional.types.js'
import { esFacturaTimbrada } from './sii-estado.js'
import { filtroTemporadaActiva, temporadaDelRegistro } from '../../../shared/temporada-documento.js'
import { temporadaDeEmbarque, temporadaDeProformaMaterial, temporadaDeProformaProductor } from '../../../shared/temporada-padre.repository.js'

// Forma de una cuota a persistir al firmar (= CuotaCalculada del helper).
export type CuotaCobranzaPersistir = CuotaCalculada

// origenTipo del DocumentoDte de una Factura Nacional (debe calzar con el service).
const ORIGEN_TIPO_DTE = 'factura-nacional'

const mantenedorSelect = { id: true, codigo: true, descripcion: true } as const

const facturaInclude = {
  cliente: {
    select: {
      id: true,
      codigo: true,
      descripcion: true,
      razonSocial: true,
      identificador: true,
      giro: true,
      tipos: true,
      direcciones: {
        where: { eliminadoEn: null },
        select: { direccion: true, comuna: { select: { descripcion: true } } },
        orderBy: [{ esPorDefecto: 'desc' as const }, { codigo: 'asc' as const }],
        take: 1,
      },
    },
  },
  moneda: { select: { id: true, codigo: true, descripcion: true, esMonedaBase: true } },
  condicionPago: { select: mantenedorSelect },
  proformaMaterial: { select: { id: true, numero: true, estado: true } },
  proformaProductor: { select: { id: true, numero: true, estado: true } },
  embarque: { select: { id: true, numeroInstructivo: true, notaVenta: { select: { moneda: { select: { codigo: true } } } } } },
  lineas: {
    select: {
      id: true,
      descripcion: true,
      articuloId: true,
      // Unidad de medida del maestro del Artículo → UnmdItem del DTE (2026-11-18).
      articulo: { select: { id: true, codigo: true, descripcion: true, unidad: { select: { codigo: true } } } },
      cantidad: true,
      precioUnitario: true,
      precioUnitarioOrigen: true,
      exento: true,
      montoLinea: true,
    },
    orderBy: { id: 'asc' as const },
  },
  // Nota de Crédito de anulación (Ciclo 4).
  notasCredito: {
    where: { eliminadoEn: null },
    select: { id: true, codigo: true, tipoDte: true, estado: true, folio: true },
    orderBy: { id: 'desc' as const },
  },
} satisfies Prisma.FacturaNacionalInclude

// Proforma de Materiales lista para facturar (ENVIADA_VALIDACION) con todo lo
// necesario para armar el borrador: cliente nacional (RUT=identificador), moneda,
// condición de pago y líneas (artículo/cantidad/precio).
export async function getProformaMaterialParaFactura(id: number) {
  return prisma.proformaMaterial.findFirst({
    where: { id, estado: 'ENVIADA_VALIDACION' },
    select: {
      id: true,
      numero: true,
      entidadId: true,
      monedaId: true,
      moneda: { select: { codigo: true, esMonedaBase: true } },
      tipoCambio: true,
      tipoDte: true,
      condicionPagoId: true,
      observaciones: true,
      entidad: {
        select: {
          id: true,
          razonSocial: true,
          identificador: true,
          giro: true,
          tipos: true,
          direcciones: {
            where: { eliminadoEn: null },
            select: { direccion: true, comuna: { select: { descripcion: true } } },
            orderBy: [{ esPorDefecto: 'desc' }, { codigo: 'asc' }],
            take: 1,
          },
        },
      },
      lineas: {
        select: {
          articuloId: true,
          articulo: { select: { descripcion: true } },
          cantidad: true,
          precioUnitario: true,
        },
        orderBy: { id: 'asc' },
      },
    },
  })
}

// Resuelve qué articuloIds existen en la empresa activa (la extensión de tenancy
// acota Articulo por empresa) — para validar aislamiento al editar líneas.
export async function getArticulosIdsValidos(ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set()
  const articulos = await prisma.articulo.findMany({ where: { id: { in: ids } }, select: { id: true } })
  return new Set(articulos.map((a) => a.id))
}

export async function getFacturaActivaPorProforma(proformaMaterialId: number) {
  return prisma.facturaNacional.findFirst({
    where: { proformaMaterialId, eliminadoEn: null },
    select: { id: true, estado: true },
  })
}

// Proforma a Productores lista para facturar (ENVIADA_VALIDACION) con todo lo
// necesario para armar el borrador: productor (que debe ser CLIENTE_NACIONAL con
// RUT=identificador para facturar), moneda, condición de pago y líneas de servicio.
export async function getProformaProductorParaFactura(id: number) {
  return prisma.proformaProductor.findFirst({
    where: { id, estado: 'ENVIADA_VALIDACION' },
    select: {
      id: true,
      numero: true,
      entidadId: true,
      monedaId: true,
      moneda: { select: { codigo: true, esMonedaBase: true } },
      tipoCambio: true,
      tipoDte: true,
      condicionPagoId: true,
      observaciones: true,
      entidad: {
        select: {
          id: true,
          razonSocial: true,
          identificador: true,
          giro: true,
          tipos: true,
          direcciones: {
            where: { eliminadoEn: null },
            select: { direccion: true, comuna: { select: { descripcion: true } } },
            orderBy: [{ esPorDefecto: 'desc' }, { codigo: 'asc' }],
            take: 1,
          },
        },
      },
      lineas: {
        select: {
          glosa: true,
          cantidad: true,
          precioUnitario: true,
          // Sin `exento` (2026-11-09): la columna se eliminó; afecto/exento lo
          // define proformaProductor.tipoDte.
        },
        orderBy: { id: 'asc' },
      },
    },
  })
}

export async function getFacturaActivaPorProformaProductor(proformaProductorId: number) {
  return prisma.facturaNacional.findFirst({
    where: { proformaProductorId, eliminadoEn: null },
    select: { id: true, estado: true },
  })
}

// Concepto de Cta. Cte. de la Proforma a Productor + su estado, para revalidarlo
// ANTES de timbrar (FAS-PP-QA-002): no debe timbrarse si el concepto falta,
// está bloqueado/eliminado o no admite DEBE (R6).
export async function getConceptoCtaCteDeProforma(proformaProductorId: number) {
  return prisma.proformaProductor.findUnique({
    where: { id: proformaProductorId },
    select: {
      conceptoCtaCteId: true,
      conceptoCtaCte: { select: { id: true, naturaleza: true, bloqueado: true, eliminadoEn: true } },
    },
  })
}

export async function getFacturaActivaPorEmbarque(embarqueId: number) {
  return prisma.facturaNacional.findFirst({
    where: { embarqueId, eliminadoEn: null },
    select: { id: true, estado: true },
  })
}

// Moneda base CLP (para fijar la moneda de la Factura Nacional de venta, que se
// factura en pesos convertidos).
export async function getMonedaClp() {
  return prisma.moneda.findFirst({ where: { codigo: 'CLP', eliminadoEn: null }, select: { id: true } })
}

// Embarque listo para facturar nacionalmente (despachado, Cierre tipoVenta
// NACIONAL) con todo lo necesario para armar el borrador.
export async function getEmbarqueParaFacturaNacional(id: number) {
  return prisma.embarque.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      id: true,
      numeroInstructivo: true,
      despachadoEn: true,
      despachoAnuladoEn: true,
      notaVentaId: true,
      notaVenta: {
        select: {
          tipoVenta: true,
          clienteId: true,
          monedaId: true,
          moneda: { select: { codigo: true } },
          condicionPagoId: true,
          cliente: {
            select: { id: true, razonSocial: true, identificador: true, giro: true, tipos: true },
          },
        },
      },
    },
  })
}

// Embarques despachados de ventas NACIONALES sin Factura Nacional activa (landing).
export async function listEmbarquesFacturables(filters: { page?: number; limit?: number; q?: string }) {
  const { page = 1, limit = 20, q } = filters
  const where: Prisma.EmbarqueWhereInput = {
    eliminadoEn: null,
    despachadoEn: { not: null },
    despachoAnuladoEn: null,
    notaVenta: { is: { tipoVenta: 'NACIONAL' } },
    facturasNacional: { none: { eliminadoEn: null } },
    // Temporada del selector superior (2026-11-16).
    ...filtroTemporadaActiva(),
    ...(q
      ? {
          OR: [
            { numeroInstructivo: { contains: q, mode: 'insensitive' } },
            { notaVenta: { is: { cliente: { razonSocial: { contains: q, mode: 'insensitive' } } } } },
          ],
        }
      : {}),
  }
  const [data, total] = await Promise.all([
    prisma.embarque.findMany({
      where,
      select: {
        id: true,
        numeroInstructivo: true,
        despachadoEn: true,
        notaVenta: { select: { folio: true, cliente: { select: { id: true, razonSocial: true } } } },
      },
      orderBy: { despachadoEn: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.embarque.count({ where }),
  ])
  return { data, total }
}

// ─── Listado UNIFICADO de operaciones facturables / facturadas (FAS-COB-VN) ───
// Una sola lista (sin pestañas) con TODAS las operaciones nacionales: embarques
// de venta nacional + proformas de materiales, cada una anotada con su Factura
// Nacional activa (o "sin factura"). Filtrable por origen (venta/proforma) y por
// estado de factura. La paginación es en memoria (los volúmenes nacionales son
// modestos y la unión de dos tablas no es paginable en SQL sin raw).
export type OperacionNacionalOrigen = 'VENTA_NACIONAL' | 'PROFORMA_MATERIAL' | 'PROFORMA_PRODUCTOR'

export interface OperacionNacionalRow {
  tipoOperacion: 'EMBARQUE' | 'PROFORMA'
  origenClase: OperacionNacionalOrigen
  operacionId: number
  referencia: string
  cliente: { id: number; razonSocial: string } | null
  fecha: Date | null
  factura: { id: number; codigo: string; estado: string; folio: number | null; tipoDte: number; montoTotal: string } | null
}

const facturaActivaSelect = {
  where: { eliminadoEn: null },
  select: { id: true, codigo: true, estado: true, folio: true, tipoDte: true, montoTotal: true },
  take: 1,
} as const

export async function listOperacionesFacturables(filters: {
  page?: number
  limit?: number
  q?: string
  origen?: OperacionNacionalOrigen
  estado?: string // EstadoFacturaNacional | 'SIN_FACTURA'
}) {
  const { page = 1, limit = 20, q, origen, estado } = filters

  // Embarques de venta nacional despachados (con o sin factura).
  const embarques = origen && origen !== 'VENTA_NACIONAL'
    ? []
    : await prisma.embarque.findMany({
        where: {
          eliminadoEn: null,
          despachadoEn: { not: null },
          despachoAnuladoEn: null,
          notaVenta: { is: { tipoVenta: 'NACIONAL' } },
          ...filtroTemporadaActiva(),
        },
        select: {
          id: true,
          numeroInstructivo: true,
          despachadoEn: true,
          notaVenta: { select: { cliente: { select: { id: true, razonSocial: true } } } },
          facturasNacional: facturaActivaSelect,
        },
      })

  // Proformas de materiales que deben facturarse o ya se facturaron.
  const proformas = origen && origen !== 'PROFORMA_MATERIAL'
    ? []
    : await prisma.proformaMaterial.findMany({
        // ProformaMaterial no tiene soft-delete (eliminadoEn): se anula vía
        // estado = 'ANULADA'. El filtro por estado ya excluye las anuladas.
        where: {
          OR: [
            { estado: { in: ['ENVIADA_VALIDACION', 'FACTURADA'] } },
            { facturasNacional: { some: { eliminadoEn: null } } },
          ],
          ...filtroTemporadaActiva(),
        },
        select: {
          id: true,
          numero: true,
          creadoEn: true,
          entidad: { select: { id: true, razonSocial: true } },
          facturasNacional: facturaActivaSelect,
        },
      })

  // Proformas a Productores (servicios) que deben facturarse o ya se facturaron.
  const proformasProductor = origen && origen !== 'PROFORMA_PRODUCTOR'
    ? []
    : await prisma.proformaProductor.findMany({
        where: {
          OR: [
            { estado: { in: ['ENVIADA_VALIDACION', 'FACTURADA'] } },
            { facturasNacional: { some: { eliminadoEn: null } } },
          ],
          ...filtroTemporadaActiva(),
        },
        select: {
          id: true,
          numero: true,
          creadoEn: true,
          entidad: { select: { id: true, razonSocial: true } },
          facturasNacional: facturaActivaSelect,
        },
      })

  const filas: OperacionNacionalRow[] = [
    ...embarques.map((e): OperacionNacionalRow => ({
      tipoOperacion: 'EMBARQUE',
      origenClase: 'VENTA_NACIONAL',
      operacionId: e.id,
      referencia: e.numeroInstructivo,
      cliente: e.notaVenta?.cliente ?? null,
      fecha: e.despachadoEn,
      factura: mapFacturaActiva(e.facturasNacional[0]),
    })),
    ...proformas.map((p): OperacionNacionalRow => ({
      tipoOperacion: 'PROFORMA',
      origenClase: 'PROFORMA_MATERIAL',
      operacionId: p.id,
      referencia: p.numero,
      cliente: p.entidad ? { id: p.entidad.id, razonSocial: p.entidad.razonSocial } : null,
      fecha: p.creadoEn,
      factura: mapFacturaActiva(p.facturasNacional[0]),
    })),
    ...proformasProductor.map((p): OperacionNacionalRow => ({
      tipoOperacion: 'PROFORMA',
      origenClase: 'PROFORMA_PRODUCTOR',
      operacionId: p.id,
      referencia: p.numero,
      cliente: p.entidad ? { id: p.entidad.id, razonSocial: p.entidad.razonSocial } : null,
      fecha: p.creadoEn,
      factura: mapFacturaActiva(p.facturasNacional[0]),
    })),
  ]

  const qLower = q?.trim().toLowerCase()
  const filtradas = filas.filter((f) => {
    if (estado) {
      const estadoFila = f.factura?.estado ?? 'SIN_FACTURA'
      if (estadoFila !== estado) return false
    }
    if (qLower) {
      const texto = `${f.referencia} ${f.cliente?.razonSocial ?? ''} ${f.factura?.codigo ?? ''}`.toLowerCase()
      if (!texto.includes(qLower)) return false
    }
    return true
  })

  filtradas.sort((a, b) => (b.fecha?.getTime() ?? 0) - (a.fecha?.getTime() ?? 0))

  const total = filtradas.length
  const data = filtradas.slice((page - 1) * limit, (page - 1) * limit + limit)
  return { data, total }
}

function mapFacturaActiva(
  f: { id: number; codigo: string; estado: string; folio: number | null; tipoDte: number; montoTotal: Prisma.Decimal } | undefined,
): OperacionNacionalRow['factura'] {
  if (!f) return null
  return { id: f.id, codigo: f.codigo, estado: f.estado, folio: f.folio, tipoDte: f.tipoDte, montoTotal: f.montoTotal.toString() }
}

export async function getFacturaActivaById(id: number) {
  return prisma.facturaNacional.findFirst({ where: { id, eliminadoEn: null }, include: facturaInclude })
}

// Facturas timbradas aún sin veredicto del SII (ENVIADA_SII) — para el resync de
// arranque del seguimiento automático (dte-seguimiento-sii.queue.ts). Acotado a
// la empresa activa por la extensión de tenancy (se llama bajo empresaContext).
export async function getFacturasNacionalEnviadasSii() {
  return prisma.facturaNacional.findMany({
    where: { estado: 'ENVIADA_SII', eliminadoEn: null },
    select: { id: true, empresaId: true },
  })
}

// Cuotas de la CondicionPago para generar las FacturaNacionalCuota al firmar
// (Ciclo 2). Orden estable por id = numeroCuota.
export async function getCuotasCondicionPago(condicionPagoId: number) {
  return prisma.condicionPagoCuota.findMany({
    where: { condicionPagoId },
    select: { fechaReferencia: true, plazoDias: true, tipoValor: true, porcentaje: true, valorUnitario: true },
    orderBy: { id: 'asc' },
  })
}

// Fecha de la Proforma de origen (referencia PROFORMA de las cuotas, 2026-12-17):
// la de creación de la Proforma de Materiales o a Productores (no tienen fecha
// de documento propia). VENTA_NACIONAL no tiene Proforma → null.
export async function getFechaProformaOrigen(origen: { proformaMaterialId: number | null; proformaProductorId: number | null }): Promise<Date | null> {
  if (origen.proformaMaterialId != null) {
    const p = await prisma.proformaMaterial.findUnique({ where: { id: origen.proformaMaterialId }, select: { creadoEn: true } })
    return p?.creadoEn ?? null
  }
  if (origen.proformaProductorId != null) {
    const p = await prisma.proformaProductor.findUnique({ where: { id: origen.proformaProductorId }, select: { creadoEn: true } })
    return p?.creadoEn ?? null
  }
  return null
}

// Fechas del Embarque para resolver los vencimientos (VENTA_NACIONAL). Null si
// no hay embarque (PROFORMA_MATERIAL) — esas cuotas quedan sin fecha salvo las
// de referencia FACTURA.
export async function getFechasEmbarque(embarqueId: number) {
  return prisma.embarque.findUnique({
    where: { id: embarqueId },
    select: {
      reservaManual: true,
      fechaZarpeManual: true,
      fechaArribo: true,
      fechaEnvioDocumentos: true,
      solicitudReserva: { select: { fechaZarpe: true } },
    },
  })
}

export async function getFacturaByIdConHistorial(id: number) {
  return prisma.facturaNacional.findFirst({ where: { id }, include: facturaInclude })
}

export interface LineaPersistir {
  descripcion: string
  articuloId: number | null
  cantidad: number
  precioUnitario: number
  precioUnitarioOrigen?: number | null
  exento: boolean
  montoLinea: number
}

export interface CrearBorradorData {
  origenClase: 'PROFORMA_MATERIAL' | 'PROFORMA_PRODUCTOR' | 'VENTA_NACIONAL'
  proformaMaterialId?: number | null
  proformaProductorId?: number | null
  embarqueId?: number | null
  codigo: string
  clienteId: number
  monedaId: number
  condicionPagoId: number | null
  idioma: string
  tipoDte: number
  tipoCambio?: number | null
  fechaTipoCambio?: Date | null
  fechaDocumento?: Date | null
  montoNeto: number
  montoExento: number
  montoIva: number
  montoTotal: number
  // Observaciones iniciales (2026-11-09): desde la Proforma + total en moneda
  // extranjera y TC.
  observaciones?: string | null
  lineas: LineaPersistir[]
}

export async function crearBorrador(data: CrearBorradorData, creadoPorId: string) {
  const empresaId = getEmpresaIdActual()!
  // Temporada (2026-11-16): la del documento de origen (Proforma Materiales,
  // Proforma Productor o Embarque); sin origen, la del selector superior.
  const temporadaId =
    data.proformaMaterialId != null ? await temporadaDeProformaMaterial(data.proformaMaterialId)
    : data.proformaProductorId != null ? await temporadaDeProformaProductor(data.proformaProductorId)
    : data.embarqueId != null ? await temporadaDeEmbarque(data.embarqueId)
    : await temporadaDelRegistro(data.fechaDocumento ?? new Date())
  const createArgs = {
    data: {
      empresaId,
      temporadaId,
      origenClase: data.origenClase,
      proformaMaterialId: data.proformaMaterialId ?? null,
      proformaProductorId: data.proformaProductorId ?? null,
      embarqueId: data.embarqueId ?? null,
      codigo: data.codigo,
      clienteId: data.clienteId,
      monedaId: data.monedaId,
      condicionPagoId: data.condicionPagoId,
      observaciones: data.observaciones ?? null,
      idioma: data.idioma,
      tipoDte: data.tipoDte,
      tipoCambio: data.tipoCambio ?? null,
      fechaTipoCambio: data.fechaTipoCambio ?? null,
      fechaDocumento: data.fechaDocumento ?? null,
      montoNeto: data.montoNeto,
      montoExento: data.montoExento,
      montoIva: data.montoIva,
      montoTotal: data.montoTotal,
      creadoPorId,
      lineas: { create: data.lineas.map((l) => ({ ...l })) },
    },
    include: facturaInclude,
  }

  // VENTA_NACIONAL: la validación final + INSERT van bajo el lock de despacho
  // del Embarque (mismo que anularDespacho), releyendo el estado DENTRO del lock
  // para que no quede un borrador sobre un despacho anulado en paralelo (VN-QA-006).
  if (data.origenClase === 'VENTA_NACIONAL' && data.embarqueId != null) {
    const embarqueId = data.embarqueId
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_EMBARQUE_DESPACHO}::int, ${embarqueId}::int)`
      const emb = await tx.embarque.findFirst({
        where: { id: embarqueId, eliminadoEn: null },
        select: { despachadoEn: true, despachoAnuladoEn: true, notaVenta: { select: { tipoVenta: true } } },
      })
      if (!emb || !emb.despachadoEn || emb.despachoAnuladoEn) {
        throw new ValidationError('El despacho del Embarque fue anulado — no se puede crear la factura')
      }
      if (emb.notaVenta.tipoVenta !== 'NACIONAL') {
        throw new ValidationError('El Cierre del Embarque ya no es una venta Nacional')
      }
      return tx.facturaNacional.create(createArgs)
    })
  }

  // PROFORMA_PRODUCTOR: la validación final + INSERT van bajo el lock de proceso
  // de la Proforma (mismo que rechazar/anular), releyendo el estado DENTRO del
  // lock para que no quede una factura activa sobre una proforma que se rechazó
  // o anuló en paralelo (FAS-PP-R1-001). Mismo criterio que VENTA_NACIONAL arriba.
  if (data.origenClase === 'PROFORMA_PRODUCTOR' && data.proformaProductorId != null) {
    const proformaProductorId = data.proformaProductorId
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_PROFORMA_PRODUCTOR_PROCESO}::int, ${proformaProductorId}::int)`
      const pf = await tx.proformaProductor.findFirst({ where: { id: proformaProductorId }, select: { estado: true } })
      if (!pf || pf.estado !== 'ENVIADA_VALIDACION') {
        throw new ValidationError('La Proforma a Productor ya no está en estado "Enviada a validación" — no se puede crear la factura')
      }
      return tx.facturaNacional.create(createArgs)
    })
  }
  return prisma.facturaNacional.create(createArgs)
}

export interface ActualizarBorradorData {
  fechaDocumento?: Date | null
  observaciones?: string | null
  tipoCambio?: number | null
  fechaTipoCambio?: Date | null
  tipoDte?: number
  montoNeto?: number
  montoExento?: number
  montoIva?: number
  montoTotal?: number
  lineas?: LineaPersistir[]
}

export async function actualizarBorrador(id: number, data: ActualizarBorradorData, actualizadoPor: string) {
  return prisma.$transaction(async (tx) => {
    // Lock del origen DTE: la edición del borrador y la invalidación de su DTE
    // temporal descartable son atómicas, sin ventana con otra firma.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION}::int, hashtext(${`${ORIGEN_TIPO_DTE}:${id}`}))`

    const dteEnCurso = await tx.documentoDte.findFirst({
      where: { eliminadoEn: null, origenTipo: ORIGEN_TIPO_DTE, origenId: id, estado: { in: ['EMITIENDO', 'GENERANDO', 'GENERADO'] } },
      select: { estado: true },
    })
    if (dteEnCurso) {
      throw new ValidationError('No se puede editar la Factura: su timbrado ante el SII está en curso o ya fue emitido. Recarga la página.')
    }
    const estadoActual = await tx.facturaNacional.findFirst({ where: { id }, select: { estado: true, eliminadoEn: true } })
    if (!estadoActual || estadoActual.eliminadoEn || estadoActual.estado !== 'BORRADOR') {
      throw new ValidationError('La Factura ya no está en un estado editable. Recarga la página.')
    }

    if (data.lineas !== undefined) {
      await tx.facturaNacionalLinea.deleteMany({ where: { facturaNacionalId: id } })
    }
    const factura = await tx.facturaNacional.update({
      where: { id },
      data: {
        ...(data.fechaDocumento !== undefined ? { fechaDocumento: data.fechaDocumento } : {}),
        ...(data.observaciones !== undefined ? { observaciones: data.observaciones } : {}),
        ...(data.tipoCambio !== undefined ? { tipoCambio: data.tipoCambio } : {}),
        ...(data.fechaTipoCambio !== undefined ? { fechaTipoCambio: data.fechaTipoCambio } : {}),
        ...(data.tipoDte !== undefined ? { tipoDte: data.tipoDte } : {}),
        ...(data.montoNeto !== undefined ? { montoNeto: data.montoNeto } : {}),
        ...(data.montoExento !== undefined ? { montoExento: data.montoExento } : {}),
        ...(data.montoIva !== undefined ? { montoIva: data.montoIva } : {}),
        ...(data.montoTotal !== undefined ? { montoTotal: data.montoTotal } : {}),
        ...(data.lineas !== undefined ? { lineas: { create: data.lineas.map((l) => ({ ...l })) } } : {}),
      },
      include: facturaInclude,
    })
    // Descarta el DTE temporal descartable (nunca en vuelo/timbrado): el borrador
    // cambió, "Enviar borrador al SII" reconstruirá uno fresco.
    await tx.documentoDte.updateMany({
      where: { origenTipo: ORIGEN_TIPO_DTE, origenId: id, eliminadoEn: null, estado: { in: ['TEMPORAL_CREADO', 'ERROR', 'PENDIENTE'] } },
      data: { eliminadoEn: new Date(), eliminadoPor: actualizadoPor },
    })
    return factura
  })
}

// Timbrada: marca ENVIADA_SII con folio (timbrada; veredicto del SII pendiente),
// mueve la Proforma de origen a FACTURADA y crea las Cuotas de cartera (Ciclo 2),
// todo atómicamente. El paso a APROBADA/RECHAZADA lo hace la reconciliación
// on-demand con el SII (ver sii-estado.ts / consultarEstadoSii).
export async function marcarFirmada(
  id: number,
  datos: {
    folio: number
    trackIdSii: string | null
    fechaEmision: Date
    fechaDocumento: Date
    proformaMaterialId: number | null
    proformaProductorId: number | null
    cuotas: CuotaCobranzaPersistir[]
    estadoCobranza: EstadoCobranza
  },
  userId: string,
) {
  return prisma.$transaction(async (tx) => {
    // FAS-FN-QA-007: mismo advisory lock del origen DTE que usa anularFactura —
    // firma y anulación quedan serializadas por el mismo candado.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION}::int, hashtext(${`${ORIGEN_TIPO_DTE}:${id}`}))`
    const actual = await tx.facturaNacional.findUnique({
      where: { id },
      select: { estado: true, eliminadoEn: true },
    })
    if (!actual || actual.eliminadoEn) {
      throw new ValidationError('La Factura Nacional fue anulada — no se puede confirmar la firma')
    }
    if (esFacturaTimbrada(actual.estado)) {
      // Ya timbrada por otra ejecución concurrente — idempotente.
      return tx.facturaNacional.findUnique({ where: { id }, include: facturaInclude })
    }
    // Idempotente ante reconciliación tras éxito parcial: borra cuotas previas
    // antes de recrearlas (mismo criterio que la Factura de Exportación).
    await tx.facturaNacionalCuota.deleteMany({ where: { facturaNacionalId: id } })
    const factura = await tx.facturaNacional.update({
      where: { id },
      data: {
        estado: 'ENVIADA_SII',
        folio: datos.folio,
        trackIdSii: datos.trackIdSii,
        fechaEmision: datos.fechaEmision,
        fechaDocumento: datos.fechaDocumento,
        emitidoPorId: userId,
        emitidoEn: datos.fechaEmision,
        errorMensajeSii: null,
        estadoCobranza: datos.estadoCobranza,
        cuotas: {
          create: datos.cuotas.map((c) => ({
            numeroCuota: c.numeroCuota,
            fechaReferencia: c.fechaReferencia,
            plazoDias: c.plazoDias,
            montoCuota: c.montoCuota,
            fechaVencimiento: c.fechaVencimiento ?? undefined,
            // Al crear la cuota nada está pagado aún → saldoPendiente = montoCuota.
            saldoPendiente: c.montoCuota,
          })),
        },
      },
      include: facturaInclude,
    })
    if (datos.proformaMaterialId != null) {
      // Exige atómicamente que la Proforma pase de ENVIADA_VALIDACION a FACTURADA
      // (FAS-FN-QA-007). El guard de anulación de Proforma impide que haya sido
      // anulada mientras existía esta factura, así que la transición es segura.
      const trans = await tx.proformaMaterial.updateMany({
        where: { id: datos.proformaMaterialId, estado: 'ENVIADA_VALIDACION' },
        data: { estado: 'FACTURADA' },
      })
      if (trans.count !== 1) {
        // No debería ocurrir (guard + índice único). Si ocurre, el DTE ya quedó
        // timbrado: se revierte la confirmación para no dejar factura APROBADA
        // sin Proforma facturada y se exige reconciliación manual.
        throw new ValidationError(
          'La Proforma de origen cambió de estado durante la firma — reconcilia el documento manualmente (el DTE pudo quedar timbrado)',
        )
      }
    }
    if (datos.proformaProductorId != null) {
      // Misma transición atómica que la Proforma de Materiales: ENVIADA_VALIDACION → FACTURADA.
      const trans = await tx.proformaProductor.updateMany({
        where: { id: datos.proformaProductorId, estado: 'ENVIADA_VALIDACION' },
        data: { estado: 'FACTURADA' },
      })
      if (trans.count !== 1) {
        throw new ValidationError(
          'La Proforma a Productor de origen cambió de estado durante la firma — reconcilia el documento manualmente (el DTE pudo quedar timbrado)',
        )
      }
      // FAS-PP-QA-002 / R16 / VN5: al timbrar la Factura Nacional de origen
      // PROFORMA_PRODUCTOR se impacta la cuenta corriente del productor
      // ATÓMICAMENTE dentro de esta misma transacción. La emisión NO debe
      // confirmarse sin el efecto CC.
      const proforma = await tx.proformaProductor.findUnique({
        where: { id: datos.proformaProductorId },
        select: { conceptoCtaCteId: true },
      })
      if (!proforma || proforma.conceptoCtaCteId == null) {
        throw new ValidationError(
          'La Proforma a Productor no tiene configurado el Concepto de Cuenta Corriente — no se puede confirmar la factura (el DTE pudo quedar timbrado, reconcilia manualmente)',
        )
      }
      // FAS-PP-QA-002 (R4): revalidación del concepto DENTRO de la transacción,
      // SERIALIZADA con el mantenedor. La prevalidación en `firmar()` reduce la
      // ventana, pero sin bloqueo de fila (READ COMMITTED) otra tx podría cambiar
      // la naturaleza a HABER, bloquear o eliminar el concepto entre la lectura y
      // la inserción del movimiento, dejando un DEBE incompatible con R6. El
      // `SELECT … FOR UPDATE` toma el lock de la fila: cualquier UPDATE/DELETE del
      // mantenedor queda en espera hasta que esta tx confirme, y si el mantenedor
      // confirmó antes, aquí se lee el valor ya actualizado y se valida. Si el
      // concepto quedó inválido, se revierte todo y se exige reconciliación
      // manual (el DTE pudo quedar timbrado) — corregir el concepto y reintentar.
      const [conceptoBloqueado] = await tx.$queryRaw<
        Array<{ naturaleza: NaturalezaCuentaCorriente; bloqueado: boolean; eliminadoEn: Date | null }>
      >(Prisma.sql`SELECT naturaleza, bloqueado, "eliminadoEn" FROM conceptos_cta_cte WHERE id = ${proforma.conceptoCtaCteId} FOR UPDATE`)
      if (!conceptoBloqueado || conceptoBloqueado.eliminadoEn != null || conceptoBloqueado.bloqueado) {
        throw new ValidationError(
          'El Concepto de Cuenta Corriente de la Proforma quedó bloqueado o eliminado durante la firma — corrígelo y reintenta (el DTE pudo quedar timbrado, reconcilia manualmente)',
        )
      }
      if (conceptoBloqueado.naturaleza === 'HABER') {
        throw new ValidationError(
          'El Concepto de Cuenta Corriente de la Proforma es de naturaleza HABER; una factura de venta al productor requiere DEBE o AMBOS (el DTE pudo quedar timbrado, reconcilia manualmente)',
        )
      }
      // Idempotencia ante reintento de firma: si ya existe el movimiento de esta
      // factura (mismo concepto + referencia = código de factura), no se duplica.
      const movimientoExistente = await tx.movimientoCuentaCorriente.findFirst({
        where: { tipoId: proforma.conceptoCtaCteId, referencia: factura.codigo },
        select: { id: true },
      })
      if (!movimientoExistente) {
        // SIGNO: una factura de venta de servicios al productor hace que el
        // productor nos deba → naturaleza DEBE. Es el inverso de la factura de
        // COMPRA (que es HABER). Saldo = ΣHABER − ΣDEBE (R5b): esta factura
        // reduce el saldo a favor del productor.
        await tx.movimientoCuentaCorriente.create({
          data: {
            // empresaId: la extensión de tenancy sobrescribe con la empresa activa.
            empresaId: getEmpresaIdActual()!,
            entidadId: factura.clienteId, // el productor = cliente nacional de la factura
            tipoId: proforma.conceptoCtaCteId,
            naturaleza: 'DEBE',
            fecha: datos.fechaEmision,
            glosa: `Factura ${factura.codigo}`,
            monto: factura.montoTotal,
            monedaId: factura.monedaId,
            referencia: factura.codigo,
            // Temporada de la factura que lo origina (2026-11-16).
            temporadaId: factura.temporadaId,
            usuarioId: userId,
          },
        })
      }
    }
    return factura
  })
}

// El SII aceptó el documento timbrado (reconciliación on-demand). Limpia glosa.
export async function marcarAprobada(id: number) {
  return prisma.facturaNacional.update({ where: { id }, data: { estado: 'APROBADA', errorMensajeSii: null }, include: facturaInclude })
}

export async function marcarRechazada(id: number, errorMensajeSii: string) {
  return prisma.facturaNacional.update({ where: { id }, data: { estado: 'RECHAZADA', errorMensajeSii }, include: facturaInclude })
}

export async function reabrirBorrador(id: number) {
  return prisma.facturaNacional.update({ where: { id }, data: { estado: 'BORRADOR', errorMensajeSii: null }, include: facturaInclude })
}

export async function anularFactura(id: number, userId: string) {
  // Serializado con la firma por el mismo advisory lock del origen DTE
  // (FAS-FN-QA-008): no se anula si hay un DTE en vuelo/timbrado, para no dejar
  // un DTE real "huérfano" sobre una factura anulada. El temporal descartable se
  // elimina en la misma transacción.
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_DOCUMENTO_DTE_EMISION}::int, hashtext(${`${ORIGEN_TIPO_DTE}:${id}`}))`

    const actual = await tx.facturaNacional.findFirst({ where: { id }, select: { estado: true, eliminadoEn: true } })
    if (!actual || actual.eliminadoEn) throw new ValidationError('La Factura ya no está disponible. Recarga la página.')
    if (actual.estado === 'APROBADA') {
      throw new ValidationError('No se puede anular una Factura ya aprobada (timbrada) — requiere una Nota de Crédito (próxima fase)')
    }
    const dteEnCurso = await tx.documentoDte.findFirst({
      where: { eliminadoEn: null, origenTipo: ORIGEN_TIPO_DTE, origenId: id, estado: { in: ['EMITIENDO', 'GENERANDO', 'GENERADO'] } },
      select: { estado: true },
    })
    if (dteEnCurso) {
      throw new ValidationError('No se puede anular la Factura: su timbrado ante el SII está en curso o ya fue emitido. Recarga la página.')
    }
    await tx.documentoDte.updateMany({
      where: { origenTipo: ORIGEN_TIPO_DTE, origenId: id, eliminadoEn: null, estado: { in: ['TEMPORAL_CREADO', 'ERROR', 'PENDIENTE'] } },
      data: { eliminadoEn: new Date(), eliminadoPor: userId },
    })
    return tx.facturaNacional.update({
      where: { id },
      data: { estado: 'ANULADA', eliminadoEn: new Date(), eliminadoPor: userId },
    })
  })
}

export async function listFacturas(filters: FacturasNacionalListFilters) {
  const { page = 1, limit = 20, estado, q } = filters
  const where: Prisma.FacturaNacionalWhereInput = {
    eliminadoEn: null,
    // Temporada del selector superior (2026-11-16).
    ...filtroTemporadaActiva(),
    ...(estado ? { estado } : {}),
    ...(q ? { OR: [{ codigo: { contains: q, mode: 'insensitive' } }, { cliente: { razonSocial: { contains: q, mode: 'insensitive' } } }] } : {}),
  }
  const [data, total] = await Promise.all([
    prisma.facturaNacional.findMany({
      where,
      include: facturaInclude,
      orderBy: { creadoEn: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.facturaNacional.count({ where }),
  ])
  return { data, total }
}

// Proformas de Materiales en ENVIADA_VALIDACION sin una Factura Nacional activa
// (para la landing: registros por facturar).
export async function listProformasFacturables(filters: { page?: number; limit?: number; q?: string }) {
  const { page = 1, limit = 20, q } = filters
  const where: Prisma.ProformaMaterialWhereInput = {
    estado: 'ENVIADA_VALIDACION',
    facturasNacional: { none: { eliminadoEn: null } },
    ...(q ? { OR: [{ numero: { contains: q, mode: 'insensitive' } }, { entidad: { razonSocial: { contains: q, mode: 'insensitive' } } }] } : {}),
    // Temporada del selector superior (2026-11-16).
    ...filtroTemporadaActiva(),
  }
  const [data, total] = await Promise.all([
    prisma.proformaMaterial.findMany({
      where,
      select: {
        id: true,
        numero: true,
        entidad: { select: { id: true, razonSocial: true } },
        moneda: { select: mantenedorSelect },
        _count: { select: { lineas: true } },
        creadoEn: true,
      },
      orderBy: { creadoEn: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.proformaMaterial.count({ where }),
  ])
  return { data, total }
}

import { prisma } from '../../../lib/prisma.js'
import { filtroTemporadaActiva } from '../../../shared/temporada-documento.js'
import { buscarEntidad } from '../../../shared/busqueda-listado.js'
import { Prisma } from '@prisma/client'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ConflictError, ValidationError } from '../../../shared/errors.js'
import type { ParCalidad } from '../../../shared/calidades-permitidas.js'
import type {
  AsignadoInput,
  EtapaAdjunto,
  SolicitudListFilters,
} from './solicitudes.types.js'

const includeDetalle = {
  temporada: { select: { id: true, codigo: true, descripcion: true } },
  usuarioSolicitante: { select: { id: true, nombre: true, email: true } },
  entidadProductor: { select: { id: true, codigo: true, descripcion: true, razonSocial: true } },
  planta: { select: { id: true, codigo: true, descripcion: true, razonSocial: true } },
  direccion: {
    select: {
      id: true,
      codigo: true,
      descripcion: true,
      direccion: true,
      latitud: true,
      longitud: true,
      comuna: { select: { id: true, descripcion: true } },
      pais: { select: { id: true, descripcion: true } },
    },
  },
  contacto: {
    select: { id: true, nombre: true, email: true, telefono: true, whatsapp: true, tipo: true },
  },
  mercado: { select: { id: true, codigo: true, descripcion: true } },
  cliente: { select: { id: true, codigo: true, descripcion: true, razonSocial: true } },
  paises: { select: { pais: { select: { id: true, codigo: true, descripcion: true } } } },
  // Detalle de producto por línea (2026-10-27): especie + embalaje + variedad +
  // categorías/calibres/calidades + cantidad de pallets.
  lineas: {
    select: {
      id: true,
      cantidadPallets: true,
      estadoCierre: true,
      especie: { select: { id: true, codigo: true, descripcion: true } },
      variedad: { select: { id: true, codigo: true, descripcion: true } },
      articulo: { select: { id: true, codigo: true, descripcion: true, descripcionComercial: true } },
      categorias: { select: { categoria: { select: { id: true, codigo: true, descripcion: true } } } },
      calibres: { select: { calibre: { select: { id: true, codigo: true, descripcion: true } } } },
      calidades: {
        select: {
          notaCalidad: { select: { id: true, codigo: true, descripcion: true } },
          notaCondicion: { select: { id: true, codigo: true, descripcion: true } },
        },
      },
    },
    orderBy: { id: 'asc' as const },
  },
  asignados: {
    select: {
      id: true,
      usuarioId: true,
      funcion: true,
      usuario: { select: { id: true, nombre: true, email: true } },
    },
  },
  // Defectos del cierre (2026-10-13): grupo + defecto + valor + unidad de medida.
  defectos: {
    select: {
      id: true,
      solicitudLineaId: true,
      grupoDefectoId: true,
      defectoId: true,
      valor: true,
      grupoDefecto: { select: { id: true, codigo: true, descripcion: true } },
      defecto: { select: { id: true, codigo: true, descripcion: true, tipoMedida: true } },
    },
    orderBy: { id: 'asc' as const },
  },
  // Características de madurez del cierre (2026-10-26): característica + unidad + valor.
  madurez: {
    select: {
      id: true,
      solicitudLineaId: true,
      caracteristicaId: true,
      valorNumerico: true,
      valorNumericoHasta: true,
      valores: true,
      valorTexto: true,
      caracteristica: {
        select: {
          id: true,
          codigo: true,
          descripcion: true,
          tipoDato: true,
          grupo: true,
          modoValor: true,
          cantidadValores: true,
          unidad: { select: { id: true, codigo: true, descripcion: true } },
        },
      },
    },
    orderBy: { id: 'asc' as const },
  },
  adjuntos: {
    where: { eliminadoEn: null },
    select: { id: true, nombre: true, mime: true, tamano: true, etapa: true, subidoEn: true, subidoPor: true },
    orderBy: { subidoEn: 'asc' as const },
  },
} satisfies Prisma.SolicitudInspeccionInclude

// ─── Fechas: límites de día en zona America/Santiago (QAS-SI-009) ────────────

/** Offset (minutos) de America/Santiago respecto de UTC para un instante dado (maneja DST). */
function offsetSantiagoMin(at: Date): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Santiago',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  })
  const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, x.value]))
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour === 24 ? 0 : +p.hour, +p.minute, +p.second)
  return (asUTC - at.getTime()) / 60000
}

/** Instante UTC correspondiente a `YYYY-MM-DD` a una hora de pared en Santiago. */
function santiagoWallClockToUtc(fecha: string, hh: number, mm: number, ss: number, ms: number): Date {
  const [y, m, d] = fecha.split('-').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm, ss, ms))
  // Corrige por el offset real (dos pasadas cubren cambios de DST)
  const off1 = offsetSantiagoMin(guess)
  const corrected = new Date(guess.getTime() - off1 * 60000)
  const off2 = offsetSantiagoMin(corrected)
  return new Date(guess.getTime() - off2 * 60000)
}

function inicioDiaSantiago(fecha: string): Date {
  return santiagoWallClockToUtc(fecha, 0, 0, 0, 0)
}
function finDiaSantiago(fecha: string): Date {
  return santiagoWallClockToUtc(fecha, 23, 59, 59, 999)
}

function buildWhere(filters: SolicitudListFilters): Prisma.SolicitudInspeccionWhereInput {
  return {
    eliminadoEn: null,
    ...(filters.estado ? { estado: filters.estado } : {}),
    // Filtro por especie del listado (2026-12-09): alguna línea de esa especie.
    ...(filters.especieId ? { lineas: { some: { especieId: filters.especieId } } } : {}),
    // La cabecera X-Temporada-Id manda (2026-11-16, TEC-R1-001).
    ...filtroTemporadaActiva(filters.temporadaId),
    ...(filters.entidadProductorId ? { entidadProductorId: filters.entidadProductorId } : {}),
    ...(filters.usuarioAsignadoId
      ? { asignados: { some: { usuarioId: filters.usuarioAsignadoId } } }
      : {}),
    ...((filters.fechaDesde || filters.fechaHasta)
      ? {
          fechaHora: {
            ...(filters.fechaDesde ? { gte: inicioDiaSantiago(filters.fechaDesde) } : {}),
            ...(filters.fechaHasta ? { lte: finDiaSantiago(filters.fechaHasta) } : {}),
          },
        }
      : {}),
    ...(filters.q
      ? {
          OR: [
            { codigo: { contains: filters.q, mode: 'insensitive' as const } },
            { observaciones: { contains: filters.q, mode: 'insensitive' as const } },
            // Productor por código, nombre o razón social (buscador estándar, 2026-12-09).
            { entidadProductor: buscarEntidad(filters.q) },
          ],
        }
      : {}),
  }
}

export async function listSolicitudes(filters: SolicitudListFilters) {
  const { page = 1, limit = 20 } = filters
  const where = buildWhere(filters)
  const [data, total] = await Promise.all([
    prisma.solicitudInspeccion.findMany({
      where,
      include: includeDetalle,
      // Orden por fecha de INGRESO (2026-10-13): `fechaHora` (visita) ahora puede
      // ser null y dejaría arriba las solicitudes sin visita (NULLS FIRST en desc).
      orderBy: { creadoEn: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.solicitudInspeccion.count({ where }),
  ])
  return { data, total }
}

export async function getSolicitudById(id: number) {
  return prisma.solicitudInspeccion.findFirst({
    where: { id, eliminadoEn: null },
    include: includeDetalle,
  })
}

export interface SolicitudCoreData {
  usuarioSolicitanteId: string
  entidadProductorId: number
  plantaId?: number | null
  direccionId: number
  contactoId?: number | null
  fechaHora: Date | null
  mercadoId?: number | null
  clienteId?: number | null
  fechaDespacho?: Date | null
  tipoInspeccion?: 'PRODUCTO_TERMINADO' | 'PROCESO' | null
  observaciones?: string | null
}

// Línea de producto (2026-10-27): especie + embalaje + variedad + categorías/
// calibres/calidades + cantidad de pallets.
export interface SolicitudLineaInput {
  especieId: number
  articuloId: number
  variedadId: number
  categoriaIds: number[]
  calibreIds: number[]
  calidadesPermitidas: ParCalidad[]
  cantidadPallets?: number | null
}

export interface SolicitudMultiSelects {
  paisIds: number[]
  lineas: SolicitudLineaInput[]
}

// Prisma nested-create de una línea (especie/variedad/embalaje + hijas).
function lineaCreateData(l: SolicitudLineaInput) {
  return {
    especieId: l.especieId,
    variedadId: l.variedadId,
    articuloId: l.articuloId,
    cantidadPallets: l.cantidadPallets ?? null,
    categorias: { create: l.categoriaIds.map((categoriaId) => ({ categoriaId })) },
    calibres: { create: l.calibreIds.map((calibreId) => ({ calibreId })) },
    calidades: { create: l.calidadesPermitidas.map((p) => ({ notaCalidadId: p.notaCalidadId, notaCondicionId: p.notaCondicionId })) },
  }
}

/**
 * Crea la solicitud con numeración correlativa por temporada.
 * Usa un advisory lock transaccional por temporada para serializar el cálculo
 * de `numero` y evitar colisiones bajo concurrencia (QAS-SI-006). El índice
 * único `(temporadaId, numero)` es la última línea de defensa.
 */
export async function createSolicitud(
  temporadaId: number,
  temporadaCodigo: string,
  data: SolicitudCoreData,
  multi: SolicitudMultiSelects,
  asignados: AsignadoInput[],
  userId: string,
) {
  return prisma.$transaction(async (tx) => {
    // Lock por temporada: dos altas simultáneas de la misma temporada se serializan;
    // temporadas distintas no se bloquean entre sí.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_SOLICITUD}::int, ${temporadaId}::int)`

    const max = await tx.solicitudInspeccion.aggregate({
      where: { temporadaId },
      _max: { numero: true },
    })
    const numero = (max._max.numero ?? 0) + 1
    const codigo = `SI-${temporadaCodigo}-${String(numero).padStart(4, '0')}`

    return tx.solicitudInspeccion.create({
      data: {
        // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
        // este valor con la empresa activa del contexto — se declara aquí
        // solo para satisfacer el tipo requerido por Prisma.
        empresaId: getEmpresaIdActual()!,
        numero,
        codigo,
        temporadaId,
        ...data,
        creadoPor: userId,
        asignados: { create: asignados },
        paises: { create: multi.paisIds.map((paisId) => ({ paisId })) },
        lineas: { create: multi.lineas.map(lineaCreateData) },
      },
      include: includeDetalle,
    })
  })
}

// Namespace arbitrario para el advisory lock (evita colisión con otros locks de la app)
const LOCK_NAMESPACE_SOLICITUD = 490231

export async function updateSolicitud(
  id: number,
  data: Partial<SolicitudCoreData>,
  asignados: AsignadoInput[] | undefined,
  multi: Partial<SolicitudMultiSelects>,
  userId: string,
) {
  return prisma.$transaction(async (tx) => {
    if (asignados !== undefined) {
      await tx.solicitudInspeccionAsignado.deleteMany({ where: { solicitudId: id } })
      await tx.solicitudInspeccionAsignado.createMany({
        data: asignados.map((a) => ({ solicitudId: id, ...a })),
      })
    }
    if (multi.paisIds !== undefined) {
      await tx.solicitudInspeccionPais.deleteMany({ where: { solicitudId: id } })
      await tx.solicitudInspeccionPais.createMany({ data: multi.paisIds.map((paisId) => ({ solicitudId: id, paisId })) })
    }
    // Líneas (replace-all): borra las existentes — el Cascade elimina sus
    // categorías/calibres/calidades — y recrea cada una con sus hijas anidadas
    // (createMany no soporta writes anidados, por eso el create por línea).
    if (multi.lineas !== undefined) {
      await tx.solicitudInspeccionLinea.deleteMany({ where: { solicitudId: id } })
      for (const l of multi.lineas) {
        await tx.solicitudInspeccionLinea.create({ data: { solicitudId: id, ...lineaCreateData(l) } })
      }
    }
    return tx.solicitudInspeccion.update({
      where: { id },
      data: { ...data, actualizadoPor: userId },
      include: includeDetalle,
    })
  })
}

/**
 * Ejecuta una transición de estado de forma atómica (QAS-SI-013): el `updateMany`
 * con `estado: estadoEsperado` en el `where` actúa como compare-and-swap a nivel
 * de BD, así dos requests concurrentes sobre la misma solicitud no pueden
 * ejecutar ambas la transición ni encolar el correo dos veces — solo una gana
 * la condición y la otra recibe `count: 0`.
 */
async function transicionAtomica(
  id: number,
  estadoEsperado:
    | 'PENDIENTE'
    | 'NOTIFICADA'
    | 'APROBADA'
    | 'RECHAZADA'
    | 'OBJETADA'
    | ('APROBADA' | 'RECHAZADA' | 'OBJETADA')[],
  data: Prisma.SolicitudInspeccionUpdateInput,
) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.solicitudInspeccion.updateMany({
      where: {
        id,
        estado: Array.isArray(estadoEsperado) ? { in: estadoEsperado } : estadoEsperado,
        eliminadoEn: null,
      },
      data,
    })
    if (result.count === 0) {
      throw new ConflictError(
        'La solicitud ya no está en el estado esperado: probablemente fue modificada por otro usuario. Recarga e intenta de nuevo.',
      )
    }
    return tx.solicitudInspeccion.findUniqueOrThrow({ where: { id }, include: includeDetalle })
  })
}

export async function marcarNotificada(id: number, userId: string) {
  return transicionAtomica(id, 'PENDIENTE', {
    estado: 'NOTIFICADA',
    notificadaEn: new Date(),
    actualizadoPor: userId,
  })
}

// Medición de una característica en el cierre (2026-11-30): valorNumerico es el
// valor (UNICO), el "Desde" (RANGO) o el promedio (MULTIPLE).
export interface MedicionCaracteristicaInput {
  caracteristicaId: number
  valorNumerico: number | null
  valorNumericoHasta: number | null
  valores: number[]
  valorTexto: string | null
}

export interface CierreLineaData {
  solicitudLineaId: number
  // null = aún sin veredicto (borrador guardado con "Editar inspección").
  veredicto: 'APROBADA' | 'RECHAZADA' | 'OBJETADA' | null
  defectos: { grupoDefectoId: number; defectoId: number; valor: number }[]
  caracteristicas: MedicionCaracteristicaInput[]
}

// Datos de la inspección guardados con "Editar inspección" (2026-11-10): la
// solicitud sigue NOTIFICADA; "Cerrar inspección" luego solo cambia el estado.
export interface CierreBorradorData {
  comentarios: string | null
  // Fecha/hora de la visita. undefined = no tocar.
  fechaHora?: Date | null
  servicioTercero: string | null
  // Set COMPLETO de asignados (ACUDIR elegidos + NOTIFICAR vigentes, intactos).
  asignados: AsignadoInput[]
  // Por línea (solicitudes con líneas) o de cabecera (legacy sin líneas).
  lineas?: CierreLineaData[]
  defectosCabecera?: { grupoDefectoId: number; defectoId: number; valor: number }[]
  caracteristicasCabecera?: MedicionCaracteristicaInput[]
  // Planta y dirección de la visita (2026-11-30): Calidad puede cambiarlas al
  // registrar la inspección. undefined = no tocar.
  plantaId?: number
  direccionId?: number
}

function datosMedicion(c: MedicionCaracteristicaInput) {
  return {
    caracteristicaId: c.caracteristicaId,
    valorNumerico: c.valorNumerico,
    valorNumericoHasta: c.valorNumericoHasta,
    valores: c.valores,
    valorTexto: c.valorTexto,
  }
}

// Guarda el borrador de la inspección (CAS: solo NOTIFICADA) en una transacción:
// comentarios, visita, servicio tercero, asignados, veredictos/defectos/madurez.
export async function guardarCierreBorrador(id: number, data: CierreBorradorData, userId: string) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.solicitudInspeccion.updateMany({
      where: { id, estado: 'NOTIFICADA', eliminadoEn: null },
      data: {
        comentariosCierre: data.comentarios,
        servicioTercero: data.servicioTercero,
        actualizadoPor: userId,
        ...(data.fechaHora !== undefined ? { fechaHora: data.fechaHora } : {}),
        ...(data.plantaId !== undefined ? { plantaId: data.plantaId } : {}),
        ...(data.direccionId !== undefined ? { direccionId: data.direccionId } : {}),
      },
    })
    if (result.count === 0) {
      throw new ConflictError(
        'La solicitud ya no está en el estado esperado: probablemente fue modificada por otro usuario. Recarga e intenta de nuevo.',
      )
    }
    await tx.solicitudInspeccionAsignado.deleteMany({ where: { solicitudId: id } })
    if (data.asignados.length > 0) {
      await tx.solicitudInspeccionAsignado.createMany({ data: data.asignados.map((a) => ({ solicitudId: id, ...a })) })
    }

    // Se reescriben defectos/madurez completos con lo enviado.
    await tx.solicitudInspeccionDefecto.deleteMany({ where: { solicitudId: id } })
    await tx.solicitudInspeccionMadurez.deleteMany({ where: { solicitudId: id } })

    if (data.lineas !== undefined) {
      for (const linea of data.lineas) {
        await tx.solicitudInspeccionLinea.update({
          where: { id: linea.solicitudLineaId },
          data: { estadoCierre: linea.veredicto },
        })
        if (linea.defectos.length > 0) {
          await tx.solicitudInspeccionDefecto.createMany({
            data: linea.defectos.map((d) => ({
              solicitudId: id,
              solicitudLineaId: linea.solicitudLineaId,
              grupoDefectoId: d.grupoDefectoId,
              defectoId: d.defectoId,
              valor: d.valor,
            })),
          })
        }
        if (linea.caracteristicas.length > 0) {
          await tx.solicitudInspeccionMadurez.createMany({
            data: linea.caracteristicas.map((c) => ({
              solicitudId: id,
              solicitudLineaId: linea.solicitudLineaId,
              ...datosMedicion(c),
            })),
          })
        }
      }
    } else {
      if (data.defectosCabecera && data.defectosCabecera.length > 0) {
        await tx.solicitudInspeccionDefecto.createMany({
          data: data.defectosCabecera.map((d) => ({ solicitudId: id, solicitudLineaId: null, grupoDefectoId: d.grupoDefectoId, defectoId: d.defectoId, valor: d.valor })),
        })
      }
      if (data.caracteristicasCabecera && data.caracteristicasCabecera.length > 0) {
        await tx.solicitudInspeccionMadurez.createMany({
          data: data.caracteristicasCabecera.map((c) => ({ solicitudId: id, solicitudLineaId: null, ...datosMedicion(c) })),
        })
      }
    }
    return tx.solicitudInspeccion.findUniqueOrThrow({ where: { id }, include: includeDetalle })
  })
}

export type SolicitudConDetalle = Prisma.SolicitudInspeccionGetPayload<{ include: typeof includeDetalle }>

// "Cerrar inspección" (2026-11-10): solo cambia el estado sobre los datos ya
// guardados. CIG-001: bloqueo + relectura + validación + transición en UNA
// transacción. `SELECT … FOR UPDATE` toma el lock de la fila; "Guardar"
// (guardarCierreBorrador) escribe esa misma fila primero en su transacción, así
// que ambas operaciones se serializan y el cierre siempre valida lo vigente.
// `decidir` valida la solicitud releída y devuelve el resultado (o lanza).
export async function cerrarConValidacion(
  id: number,
  userId: string,
  decidir: (solicitud: SolicitudConDetalle) => 'APROBADA' | 'RECHAZADA' | 'OBJETADA' | 'MIXTO',
) {
  const empresaId = getEmpresaIdActual()!
  return prisma.$transaction(async (tx) => {
    const bloqueada = await tx.$queryRaw<{ id: number }[]>(
      Prisma.sql`SELECT id FROM solicitudes_inspeccion WHERE id = ${id} AND "empresaId" = ${empresaId} AND "eliminadoEn" IS NULL FOR UPDATE`,
    )
    if (bloqueada.length === 0) {
      throw new ConflictError('La solicitud ya no existe o fue eliminada. Recarga e intenta de nuevo.')
    }
    const actual = await tx.solicitudInspeccion.findUniqueOrThrow({ where: { id }, include: includeDetalle })
    const resultado = decidir(actual)
    const result = await tx.solicitudInspeccion.updateMany({
      where: { id, estado: 'NOTIFICADA', eliminadoEn: null },
      data: { estado: resultado, fechaCierre: new Date(), cerradaPor: userId, actualizadoPor: userId },
    })
    if (result.count === 0) {
      throw new ConflictError(
        'La solicitud ya no está en el estado esperado: probablemente fue modificada por otro usuario. Recarga e intenta de nuevo.',
      )
    }
    return tx.solicitudInspeccion.findUniqueOrThrow({ where: { id }, include: includeDetalle })
  })
}

// Cancelar (2026-12-14): mismo bloqueo + relectura que cerrarConValidacion.
// Se rechaza si la solicitud ya está vinculada a una OC (el puente solo tiene
// filas de OC vigentes: eliminar la OC las libera).
export async function cancelarConValidacion(
  id: number,
  userId: string,
  comentario: string,
  validar: (solicitud: SolicitudConDetalle) => void,
) {
  const empresaId = getEmpresaIdActual()!
  return prisma.$transaction(async (tx) => {
    const bloqueada = await tx.$queryRaw<{ id: number }[]>(
      Prisma.sql`SELECT id FROM solicitudes_inspeccion WHERE id = ${id} AND "empresaId" = ${empresaId} AND "eliminadoEn" IS NULL FOR UPDATE`,
    )
    if (bloqueada.length === 0) {
      throw new ConflictError('La solicitud ya no existe o fue eliminada. Recarga e intenta de nuevo.')
    }
    const actual = await tx.solicitudInspeccion.findUniqueOrThrow({ where: { id }, include: includeDetalle })
    validar(actual)
    const enOc = await tx.ordenCompraSolicitudInspeccion.count({ where: { solicitudInspeccionId: id } })
    if (enOc > 0) {
      throw new ValidationError('No se puede cancelar: la solicitud está vinculada a una Orden de Compra. Desvincúlala primero.')
    }
    const result = await tx.solicitudInspeccion.updateMany({
      where: { id, estado: 'NOTIFICADA', eliminadoEn: null },
      data: { estado: 'CANCELADA', comentariosCierre: comentario, fechaCierre: new Date(), cerradaPor: userId, actualizadoPor: userId },
    })
    if (result.count === 0) {
      throw new ConflictError(
        'La solicitud ya no está en el estado esperado: probablemente fue modificada por otro usuario. Recarga e intenta de nuevo.',
      )
    }
    return tx.solicitudInspeccion.findUniqueOrThrow({ where: { id }, include: includeDetalle })
  })
}

// Usuarios con el permiso "Inspector Calidad" (2026-11-10): opciones de "Quién
// asiste". Activos (no eliminados) y con email (los asignados reciben correos).
// Plantas activas con sus direcciones (2026-11-30): opciones de "Planta" y
// "Dirección de la visita" en "Editar inspección" para Calidad, sin exigir
// lectura del mantenedor de Entidades.
export async function listPlantasConDirecciones() {
  return prisma.entidad.findMany({
    where: { eliminadoEn: null, activo: true, tipos: { has: 'PLANTA' } },
    select: {
      id: true,
      codigo: true,
      descripcion: true,
      direcciones: {
        where: { eliminadoEn: null },
        select: { id: true, descripcion: true, direccion: true, comuna: { select: { id: true, descripcion: true } } },
        orderBy: { id: 'asc' },
      },
    },
    orderBy: { descripcion: 'asc' },
  })
}

export async function listUsuariosNotificables() {
  return prisma.usuario.findMany({
    where: { eliminadoEn: null, email: { not: '' } },
    select: { id: true, nombre: true, email: true },
    orderBy: { nombre: 'asc' },
  })
}

export async function listInspectoresCalidad() {
  return prisma.usuario.findMany({
    where: { esInspectorCalidad: true, eliminadoEn: null },
    select: { id: true, nombre: true, email: true },
    orderBy: { nombre: 'asc' },
  })
}

export async function getInspectoresCalidad(ids: string[]) {
  if (ids.length === 0) return []
  return prisma.usuario.findMany({
    where: { id: { in: ids }, esInspectorCalidad: true, eliminadoEn: null },
    select: { id: true },
  })
}

// Lookups para validar las líneas de defecto del cierre (2026-10-13), mismo
// criterio que reclamos: activos (no eliminados ni bloqueados).
export async function getGrupoDefectoActivo(id: number) {
  return prisma.grupoDefecto.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getDefectoActivo(id: number) {
  return prisma.defecto.findFirst({
    where: { id, eliminadoEn: null, bloqueado: false },
    // especies: validez por especie — un defecto sin especies es genérico.
    select: { id: true, grupoDefectoId: true, tipoMedida: true, especies: { select: { especieId: true } } },
  })
}

// Lookup para validar las características de madurez del cierre (2026-10-26):
// activa (no eliminada ni bloqueada); especies para validez por especie
// (sin especies = genérica) y tipoDato para validar el tipo de valor.
export async function getCaracteristicaMadurezActiva(id: number) {
  return prisma.caracteristicaMadurez.findFirst({
    where: { id, eliminadoEn: null, bloqueado: false },
    select: { id: true, tipoDato: true, modoValor: true, cantidadValores: true, especies: { select: { especieId: true } } },
  })
}

export async function reabrirSolicitud(id: number, userId: string) {
  // QAS-SI-004: al reabrir se limpian los datos de cierre para no dejar una
  // solicitud NOTIFICADA con evidencia de que sigue cerrada — incluye los
  // defectos registrados en el cierre (2026-10-13) y las características de
  // madurez (2026-10-26), que son evidencia de la visita cerrada. La
  // `fechaHora` (visita) NO se limpia: es editable y puede
  // haberse fijado antes del cierre.
  return prisma.$transaction(async (tx) => {
    const result = await tx.solicitudInspeccion.updateMany({
      where: { id, estado: { in: ['APROBADA', 'RECHAZADA', 'OBJETADA', 'MIXTO', 'CANCELADA'] }, eliminadoEn: null },
      data: { estado: 'NOTIFICADA', comentariosCierre: null, fechaCierre: null, cerradaPor: null, actualizadoPor: userId },
    })
    if (result.count === 0) {
      throw new ConflictError(
        'La solicitud ya no está en el estado esperado: probablemente fue modificada por otro usuario. Recarga e intenta de nuevo.',
      )
    }
    // Veredicto por línea capturado en el cierre: se limpia al reabrir.
    await tx.solicitudInspeccionLinea.updateMany({ where: { solicitudId: id }, data: { estadoCierre: null } })
    await tx.solicitudInspeccionDefecto.deleteMany({ where: { solicitudId: id } })
    // Características de madurez capturadas en el cierre (2026-10-26): también
    // son evidencia de la visita cerrada; se limpian al reabrir (CM-004).
    await tx.solicitudInspeccionMadurez.deleteMany({ where: { solicitudId: id } })
    return tx.solicitudInspeccion.findUniqueOrThrow({ where: { id }, include: includeDetalle })
  })
}

export async function softDeleteSolicitud(id: number, userId: string) {
  return prisma.solicitudInspeccion.update({
    where: { id },
    data: { eliminadoEn: new Date(), eliminadoPor: userId },
  })
}

export async function marcarRecordatorioEnviado(id: number) {
  return prisma.solicitudInspeccion.update({
    where: { id },
    data: { recordatorioEnviadoEn: new Date() },
  })
}

// ─── Adjuntos ────────────────────────────────────────────────────────────────

export async function createAdjunto(
  solicitudId: number,
  meta: { nombre: string; mime: string; tamano: number; etapa: EtapaAdjunto },
  datos: Buffer,
  userId: string,
) {
  return prisma.solicitudInspeccionAdjunto.create({
    data: {
      solicitudId,
      ...meta,
      subidoPor: userId,
      contenido: { create: { datos } },
    },
    select: { id: true, nombre: true, mime: true, tamano: true, etapa: true, subidoEn: true, subidoPor: true },
  })
}

export async function getAdjuntoMeta(solicitudId: number, adjuntoId: number) {
  return prisma.solicitudInspeccionAdjunto.findFirst({
    where: { id: adjuntoId, solicitudId, eliminadoEn: null },
  })
}

// Archivos a adjuntar en un correo (2026-11-30): metadatos + binario, en el
// orden de subida. Solo los ids pedidos que sigan existiendo.
export async function getAdjuntosParaCorreo(solicitudId: number, ids: number[]) {
  const filas = await prisma.solicitudInspeccionAdjunto.findMany({
    where: { solicitudId, id: { in: ids }, eliminadoEn: null },
    select: { nombre: true, mime: true, contenido: { select: { datos: true } } },
    orderBy: { subidoEn: 'asc' },
  })
  return filas.filter((f) => f.contenido).map((f) => ({ nombre: f.nombre, mime: f.mime, datos: f.contenido!.datos }))
}

export async function getAdjuntoContenido(adjuntoId: number) {
  return prisma.solicitudInspeccionAdjuntoContenido.findUnique({
    where: { adjuntoId },
  })
}

export async function deleteAdjunto(adjuntoId: number, eliminadoPor: string) {
  // Soft delete (2026-12-04): nunca se borra físicamente; el contenido se conserva.
  return prisma.solicitudInspeccionAdjunto.update({ where: { id: adjuntoId }, data: { eliminadoEn: new Date(), eliminadoPor } })
}

// ─── Auxiliares para validación ──────────────────────────────────────────────

export async function getDireccionDeEntidad(direccionId: number, entidadId: number) {
  return prisma.entidadDireccion.findFirst({
    where: { id: direccionId, entidadId, eliminadoEn: null },
  })
}

export async function getContactoDeEntidad(contactoId: number, entidadId: number) {
  return prisma.entidadContacto.findFirst({
    where: { id: contactoId, entidadId, eliminadoEn: null },
  })
}

// QAS-SI-002: la entidad productora debe estar activa (no solo no eliminada)
export async function getEntidadProductor(entidadId: number) {
  return prisma.entidad.findFirst({
    where: { id: entidadId, eliminadoEn: null, activo: true, tipos: { has: 'PRODUCTOR' } },
  })
}

export async function getEntidadPlanta(entidadId: number) {
  return prisma.entidad.findFirst({
    where: { id: entidadId, eliminadoEn: null, activo: true, tipos: { has: 'PLANTA' } },
  })
}

export async function getUsuariosActivos(ids: string[]) {
  return prisma.usuario.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    select: { id: true, nombre: true, email: true },
  })
}

export async function getUsuarioById(id: string) {
  return prisma.usuario.findFirst({
    where: { id, eliminadoEn: null },
    select: { id: true, nombre: true, email: true },
  })
}

// QAS-SI-002: los maestros referenciados no deben estar bloqueados
export async function getEspecieActiva(especieId: number) {
  return prisma.especie.findFirst({
    where: { id: especieId, eliminadoEn: null, bloqueado: false },
  })
}

export async function getTemporadaActiva(temporadaId: number) {
  return prisma.temporada.findFirst({
    where: { id: temporadaId, eliminadoEn: null, bloqueado: false },
  })
}

export async function getMercadoActivo(id: number) {
  return prisma.mercado.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

// El "Cliente" de la solicitud es el cliente extranjero destino de la fruta
export async function getClienteExtranjero(id: number) {
  return prisma.entidad.findFirst({
    where: { id, eliminadoEn: null, activo: true, tipos: { has: 'CLIENTE_EXTRANJERO' } },
    select: { id: true },
  })
}

export async function getNotasCalidadActivas(ids: number[]) {
  return prisma.notaCalidad.findMany({
    where: { id: { in: ids }, eliminadoEn: null, bloqueado: false },
    select: { id: true, especies: { select: { especieId: true } } },
  })
}

export async function getNotasCondicionActivas(ids: number[]) {
  return prisma.notaCondicion.findMany({
    where: { id: { in: ids }, eliminadoEn: null, bloqueado: false },
    select: { id: true, especies: { select: { especieId: true } } },
  })
}

export async function getPaisesActivos(ids: number[]) {
  return prisma.pais.findMany({ where: { id: { in: ids }, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

// Fase 2b: Pais ya no tiene mercadoId propio (ver MercadoPais) — cuenta
// cuántos de los países dados están mapeados al mercado indicado, para la
// empresa activa (tenant-scoped por la extensión de Prisma).
export async function contarPaisesEnMercado(paisIds: number[], mercadoId: number): Promise<number> {
  return prisma.mercadoPais.count({ where: { paisId: { in: paisIds }, mercadoId } })
}

export async function getVariedadesActivas(ids: number[]) {
  return prisma.variedad.findMany({ where: { id: { in: ids }, eliminadoEn: null, bloqueado: false }, select: { id: true, especieId: true } })
}

export async function getCalibresActivos(ids: number[]) {
  return prisma.calibre.findMany({ where: { id: { in: ids }, eliminadoEn: null, bloqueado: false }, select: { id: true, especieId: true } })
}

export async function getCategoriasActivas(ids: number[]) {
  return prisma.categoria.findMany({ where: { id: { in: ids }, eliminadoEn: null, bloqueado: false }, select: { id: true, especieId: true } })
}

export async function getArticulosEmbalaje(ids: number[]) {
  // especieId: los embalajes pueden ser específicos de una especie o genéricos
  // (null) — la validación por línea acepta ambos (mismo criterio que la OC).
  return prisma.articulo.findMany({ where: { id: { in: ids } }, select: { id: true, tipo: true, activo: true, especieId: true } })
}

// ─── Conteo de referencias (para bloquear soft delete de maestros, QAS-SI-001) ─

export async function countSolicitudesPorCampo(
  campo: 'temporadaId' | 'entidadProductorId' | 'direccionId' | 'contactoId',
  valor: number,
): Promise<number> {
  return prisma.solicitudInspeccion.count({
    where: { [campo]: valor, eliminadoEn: null },
  })
}

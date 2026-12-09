import { prisma } from '../../../lib/prisma.js'
import { filtroTemporadaActiva } from '../../../shared/temporada-documento.js'
import { buscarEntidad, enteroBuscado } from '../../../shared/busqueda-listado.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ValidationError } from '../../../shared/errors.js'
import { lockInstructivosVinculo, revalidarProductorInstructivoConOc } from '../../../shared/instructivo-vinculo.js'
import type { InstructivoEmbalajeCreateInput, InstructivoEmbalajeDetalleInput, InstructivoEmbalajeUpdateInput } from './instructivo-embalaje.types.js'

const mantenedorSelect = { id: true, codigo: true, descripcion: true }
const entidadSelect = { id: true, codigo: true, descripcion: true, razonSocial: true }

const includeDetalle = {
  entidadProductor: { select: entidadSelect },
  // Exportador (2026-10-05) — Entidad tipo EXPORTADORA, opcional.
  exportador: { select: entidadSelect },
  calidadesPermitidas: {
    select: {
      notaCalidad: { select: { id: true, codigo: true, descripcion: true } },
      notaCondicion: { select: { id: true, codigo: true, descripcion: true } },
    },
  },
  detalle: {
    include: {
      // Mercado a nivel de línea (2026-10-14, supersede grupoMercado).
      mercado: { select: mantenedorSelect },
      // articulo.etiqueta: la Etiqueta del Artículo (sugerencia por defecto).
      // kgNetoEnvase: agregado (2026-08-19) — lo usa el PDF del Instructivo
      // (documentos/resolvers/instructivo-embalaje.resolver.ts), mismo campo
      // que ya expone ordenes-compra.repository.ts para su propio PDF.
      articulo: { select: { ...mantenedorSelect, descripcionComercial: true, etiqueta: { select: mantenedorSelect }, kgNetoEnvase: true } },
      // etiqueta (Marca) elegida por línea (2026-10-05) — puede diferir de la
      // etiqueta del artículo.
      etiqueta: { select: mantenedorSelect },
      especie: { select: mantenedorSelect },
      variedad: { select: mantenedorSelect },
      variedadRotulada: { select: mantenedorSelect },
      categoria: { select: mantenedorSelect },
      calibres: { select: { calibre: { select: mantenedorSelect } } },
      tipoPallet: { select: mantenedorSelect },
      altura: { select: mantenedorSelect },
    },
  },
}

export async function listInstructivos(page: number, limit: number, entidadProductorId?: number, temporadaId?: number, sinOrdenCompra = false, especieId?: number, q?: string) {
  const numeroBuscado = q ? enteroBuscado(q) : null
  const where = {
    eliminadoEn: null,
    ...(sinOrdenCompra ? { ordenesCompra: { none: {} } } : {}),
    // La cabecera X-Temporada-Id manda (2026-11-16, TEC-R1-001).
    ...filtroTemporadaActiva(temporadaId),
    ...(entidadProductorId ? { entidadProductorId } : {}),
    ...(especieId ? { detalle: { some: { especieId } } } : {}),
    ...(q ? { OR: [...(numeroBuscado !== null ? [{ numero: numeroBuscado }] : []), { entidadProductor: buscarEntidad(q) }] } : {}),
  }

  const [data, total] = await Promise.all([
    prisma.instructivoEmbalaje.findMany({
      where,
      include: {
        entidadProductor: { select: entidadSelect },
        exportador: { select: entidadSelect },
        ordenesCompra: { select: { ordenCompra: { select: { id: true, numero: true } } } },
        // Columna "Especie(s)" del listado (2026-12-09): especies distintas del detalle.
        detalle: {
          select: { especieId: true, especie: { select: { id: true, descripcion: true } } },
          distinct: ['especieId'],
          orderBy: { especieId: 'asc' },
        },
      },
      orderBy: { numero: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.instructivoEmbalaje.count({ where }),
  ])

  return {
    data: data.map(({ detalle, ...ie }) => ({ ...ie, especies: detalle.map((d) => d.especie) })),
    total,
  }
}

export async function getInstructivoById(id: number) {
  return prisma.instructivoEmbalaje.findFirst({ where: { id, eliminadoEn: null }, include: includeDetalle })
}

// OC (activa) que usa el Instructivo como documento de respaldo (2026-11-30).
export async function getOrdenCompraVinculada(instructivoId: number) {
  const v = await prisma.ordenCompraInstructivoEmbalaje.findFirst({
    where: { instructivoId, ordenCompra: { eliminadoEn: null } },
    select: { ordenCompra: { select: { numero: true } } },
  })
  return v?.ordenCompra ?? null
}

// Soft delete — sin condición de estado (2026-09-02: el Instructivo ya no
// tiene veredicto de Calidad que lo congele, ver compras.md §4.1).
// FAS-OCIE-R1-002 (2026-12-01): bajo el lock por Instructivo se revalida que
// no respalde una OC activa — serializa contra crear/editar la OC.
export async function softDeleteInstructivo(id: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockInstructivosVinculo(tx, [id])
    const vinculo = await tx.ordenCompraInstructivoEmbalaje.findFirst({
      where: { instructivoId: id, ordenCompra: { eliminadoEn: null } },
      select: { ordenCompra: { select: { numero: true } } },
    })
    if (vinculo) {
      throw new ValidationError(
        `El Instructivo está asociado a la Orden de Compra ${vinculo.ordenCompra.numero}: desvincúlelo de la OC antes de eliminarlo`,
      )
    }
    const result = await tx.instructivoEmbalaje.updateMany({
      where: { id, eliminadoEn: null },
      data: { eliminadoEn: new Date(), eliminadoPor },
    })
    return result.count
  })
}

const LOCK_NAMESPACE_INSTRUCTIVO_EMBALAJE = 490235

export async function createInstructivo(body: InstructivoEmbalajeCreateInput & { temporadaId: number }, creadoPor: string) {
  const { detalle, calidadesPermitidas, ...resto } = body
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_INSTRUCTIVO_EMBALAJE}::int, 0)`

    const max = await tx.instructivoEmbalaje.aggregate({ _max: { numero: true } })
    const numero = (max._max.numero ?? 0) + 1

    return tx.instructivoEmbalaje.create({
      data: {
        // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
        // este valor con la empresa activa del contexto — se declara aquí
        // solo para satisfacer el tipo requerido por Prisma.
        empresaId: getEmpresaIdActual()!,
        numero,
        ...resto,
        creadoPor,
        detalle: {
          create: detalle.map(({ calibreIds, ...lineaResto }) => ({
            ...lineaResto,
            calibres: { create: calibreIds.map((calibreId) => ({ calibreId })) },
          })),
        },
        ...(calidadesPermitidas && calidadesPermitidas.length > 0
          ? { calidadesPermitidas: { create: calidadesPermitidas.map((p) => ({ notaCalidadId: p.notaCalidadId, notaCondicionId: p.notaCondicionId })) } }
          : {}),
      },
      include: includeDetalle,
    })
  })
}

// Reemplazo atómico — sin condición de estado (2026-09-02, ver
// softDeleteInstructivo arriba). Si viene `detalle`, se dropea toda la línea
// previa y se recrea completa (mismo patrón que `calibres: { deleteMany,
// create }` en ordenes-compra.repository.ts updateLinea) — el Instructivo se
// crea/edita como documento completo, no por línea individual (a diferencia
// de la OC).
export async function updateInstructivo(id: number, data: InstructivoEmbalajeUpdateInput) {
  // temporadaId null no se persiste (columna NOT NULL; el service lo rechaza).
  const { detalle, calidadesPermitidas, temporadaId, ...resto } = data
  return prisma.$transaction(async (tx) => {
    const claim = await tx.instructivoEmbalaje.updateMany({ where: { id, eliminadoEn: null }, data: {} })
    if (claim.count === 0) return null
    // FAS-OCIE-R2-003 (2026-12-01): cambiar el productor de un Instructivo que
    // respalda una OC activa de otro productor rompe Docs/compras.md §4.2.
    // Bajo el lock por Instructivo (el mismo de vincular/eliminar).
    if (resto.entidadProductorId != null) {
      await lockInstructivosVinculo(tx, [id])
      await revalidarProductorInstructivoConOc(tx, id, resto.entidadProductorId)
    }

    return tx.instructivoEmbalaje.update({
      where: { id },
      data: {
        ...resto,
        ...(temporadaId != null ? { temporadaId } : {}),
        ...(detalle
          ? {
              detalle: {
                deleteMany: {},
                create: detalle.map(({ calibreIds, ...linea }) => ({
                  ...linea,
                  calibres: { create: calibreIds.map((calibreId) => ({ calibreId })) },
                })),
              },
            }
          : {}),
        ...(calidadesPermitidas !== undefined
          ? {
              calidadesPermitidas: {
                deleteMany: {},
                create: calidadesPermitidas.map((p) => ({ notaCalidadId: p.notaCalidadId, notaCondicionId: p.notaCondicionId })),
              },
            }
          : {}),
      },
      include: includeDetalle,
    })
  })
}

export async function getEntidadProductor(id: number) {
  return prisma.entidad.findFirst({
    where: { id, eliminadoEn: null, activo: true },
    select: { id: true, tipos: true },
  })
}

export async function getMercado(id: number) {
  return prisma.mercado.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getExportador(id: number) {
  return prisma.entidad.findFirst({
    where: { id, eliminadoEn: null, activo: true },
    select: { id: true, tipos: true },
  })
}

export async function getArticuloTipo(articuloId: number) {
  return prisma.articulo.findUnique({
    where: { id: articuloId },
    select: {
      id: true,
      tipo: true,
      activo: true,
      descripcion: true,
      descripcionComercial: true,
      // Set de etiquetas permitido = principal ∪ adicionales (misma regla que OC).
      etiquetaId: true,
      etiquetasAdicionales: { select: { etiquetaId: true } },
    },
  })
}

export async function getEspecie(especieId: number) {
  return prisma.especie.findFirst({ where: { id: especieId, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getVariedad(variedadId: number) {
  return prisma.variedad.findFirst({
    where: { id: variedadId, eliminadoEn: null, bloqueado: false },
    select: { id: true, especieId: true },
  })
}

export async function getCategoria(categoriaId: number) {
  return prisma.categoria.findFirst({
    where: { id: categoriaId, eliminadoEn: null, bloqueado: false },
    select: { id: true, especieId: true },
  })
}

export async function getCalibresActivos(ids: number[]) {
  return prisma.calibre.findMany({
    where: { id: { in: ids }, eliminadoEn: null, bloqueado: false },
    select: { id: true, especieId: true },
  })
}

export async function getTipoPallet(id: number) {
  return prisma.tipoPallet.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

export async function getAltura(id: number) {
  return prisma.altura.findFirst({ where: { id, eliminadoEn: null, bloqueado: false }, select: { id: true } })
}

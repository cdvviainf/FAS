import { prisma } from '../../../lib/prisma.js'
import { ValidationError } from '../../../shared/errors.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import type { TipoEntidad, Prisma } from '@prisma/client'
import type { RelacionesCliente } from './entidades.service.js'
import type {
  EntidadCreateInput,
  EntidadUpdateInput,
  DireccionCreateInput,
  DireccionUpdateInput,
  ContactoCreateInput,
  ContactoUpdateInput,
} from './entidades.schema.js'

// ─── Selectores reutilizables ─────────────────────────────────────────────────

// Notify / Consignatarios del Cliente Extranjero (2026-11-05, rev.), en orden.
const relacionesClienteInclude = {
  relacionesComoCliente: {
    orderBy: [{ rol: 'asc' }, { orden: 'asc' }, { id: 'asc' }],
    select: {
      rol: true,
      orden: true,
      entidadId: true,
      entidad: { select: { id: true, codigo: true, descripcion: true, razonSocial: true, tipos: true, activo: true, eliminadoEn: true } },
    },
  },
} satisfies Prisma.EntidadInclude

// Reescribe (borra + inserta en orden) las relaciones de un cliente.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function reemplazarRelaciones(tx: any, clienteId: number, relaciones: RelacionesCliente) {
  await tx.entidadRelacionCliente.deleteMany({ where: { clienteId } })
  const filas = [
    ...relaciones.notifyIds.map((entidadId, orden) => ({ clienteId, entidadId, rol: 'NOTIFY' as const, orden })),
    ...relaciones.consignatarioIds.map((entidadId, orden) => ({ clienteId, entidadId, rol: 'CONSIGNATARIO' as const, orden })),
  ]
  if (filas.length > 0) await tx.entidadRelacionCliente.createMany({ data: filas })
}

const paisSelect = {
  id: true,
  codigo: true,
  descripcion: true,
} as const

const paisConOrigenSelect = {
  id: true,
  codigo: true,
  descripcion: true,
  esPaisNacional: true,
} as const

const comunaSelect = {
  id: true,
  codigo: true,
  descripcion: true,
} as const

// ─── Entidades ────────────────────────────────────────────────────────────────

// Orden dinámico del listado (FAS-ENT-SORT): el frontend manda `sort` como JSON
// [{id,desc}] (mismo formato que useDataTable). Mapea los ids de columna del
// listado a campos ordenables. Por defecto, código ascendente.
function resolveOrderByEntidad(sort?: string): Prisma.EntidadOrderByWithRelationInput[] {
  if (sort) {
    try {
      const arr = JSON.parse(sort) as Array<{ id: string; desc: boolean }>
      const first = Array.isArray(arr) ? arr[0] : null
      if (first?.id) {
        const dir = first.desc ? 'desc' : 'asc'
        // Desempate por `codigo` (único) en los campos no únicos, para que la
        // paginación server-side tenga un orden total y reproducible.
        switch (first.id) {
          case 'codigo': return [{ codigo: dir }]
          case 'descripcion': return [{ descripcion: dir }, { codigo: 'asc' }]
          case 'activo': return [{ activo: dir }, { codigo: 'asc' }]
        }
      }
    } catch {
      /* sort inválido: orden por defecto */
    }
  }
  return [{ codigo: 'asc' }]
}

export async function findAllEntidades(
  page: number,
  limit: number,
  q?: string,
  tipo?: TipoEntidad,
  activo?: boolean,
  sort?: string,
) {
  const where = {
    eliminadoEn: null as null,
    ...(q
      ? {
          OR: [
            { codigo: { contains: q, mode: 'insensitive' as const } },
            { descripcion: { contains: q, mode: 'insensitive' as const } },
            { razonSocial: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : {}),
    ...(tipo ? { tipos: { has: tipo } } : {}),
    ...(activo !== undefined ? { activo } : {}),
  }

  const [data, total] = await Promise.all([
    prisma.entidad.findMany({
      where,
      select: {
        id: true,
        codigo: true,
        descripcion: true,
        razonSocial: true,
        tipos: true,
        activo: true,
        creadoEn: true,
        pais: { select: paisSelect },
      },
      orderBy: resolveOrderByEntidad(sort),
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.entidad.count({ where }),
  ])

  return { data, total }
}

export async function findEntidadById(id: number) {
  return prisma.entidad.findFirst({
    where: { id, eliminadoEn: null },
    include: {
      pais: { select: paisConOrigenSelect },
      direcciones: {
        where: { eliminadoEn: null },
        select: {
          id: true,
          codigo: true,
          descripcion: true,
          direccion: true,
          esPorDefecto: true,
          latitud: true,
          longitud: true,
          creadoEn: true,
          pais: { select: paisSelect },
          comuna: { select: comunaSelect },
          puertoId: true,
          puerto: { select: { id: true, codigo: true, descripcion: true } },
        },
        orderBy: [{ esPorDefecto: 'desc' }, { codigo: 'asc' }],
      },
      contactos: {
        where: { eliminadoEn: null },
        select: {
          id: true,
          codigo: true,
          nombre: true,
          rut: true,
          whatsapp: true,
          email: true,
          telefono: true,
          tipo: true,
          esRepresentanteLegal: true,
          esComprador: true,
          esDocumental: true,
          creadoEn: true,
        },
        orderBy: [{ esRepresentanteLegal: 'desc' }, { codigo: 'asc' }],
      },
      ...relacionesClienteInclude,
    },
  })
}

export async function findEntidadByCodigo(codigo: string, excludeId?: number) {
  return prisma.entidad.findFirst({
    where: {
      codigo,
      eliminadoEn: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  })
}

// RUT ya ocupado (2026-12-17): compara la forma canónica (sin puntos ni
// espacios, sin ceros a la izquierda, K mayúscula) también contra datos
// antiguos guardados con puntos. Las entidades PACKING no cuentan: un Packing
// puede repetir el RUT de su Productor (y viceversa).
export async function findEntidadByIdentificador(rutNormalizado: string, excludeId?: number) {
  const empresaId = getEmpresaIdActual()
  const filas = await prisma.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "entidades"
    WHERE "empresaId" = ${empresaId}
      AND "eliminadoEn" IS NULL
      AND NOT ('PACKING' = ANY("tipos"))
      AND "id" <> ${excludeId ?? 0}
      AND regexp_replace(upper(regexp_replace(coalesce("identificador", ''), '[.[:space:]]', '', 'g')), '^0+(?=[0-9])', '') = ${rutNormalizado}
    LIMIT 1`
  return filas[0] ?? null
}

// Packing propio del Productor (2026-12-17): Entidad PACKING aparte con los
// datos tributarios del Productor + Nombre / Nombre SAG / CSP, asociada a él.
export interface PackingPropioCrear {
  codigo: string
  descripcion: string
  nombreSag: string
  csp: string
}

async function crearPackingPropio(tx: Prisma.TransactionClient, productor: {
  id: number; razonSocial: string; giro: string | null; identificador: string | null; paisId: number; email: string | null; telefono: string | null
}, packing: PackingPropioCrear, creadoPor: string) {
  const empresaId = getEmpresaIdActual()!
  const creado = await tx.entidad.create({
    data: {
      empresaId,
      codigo: packing.codigo,
      descripcion: packing.descripcion,
      razonSocial: productor.razonSocial,
      giro: productor.giro,
      identificador: productor.identificador,
      paisId: productor.paisId,
      email: productor.email,
      telefono: productor.telefono,
      csp: packing.csp,
      nombreSag: packing.nombreSag,
      activo: true,
      tipos: ['PACKING'],
      creadoPor,
    },
    select: { id: true },
  })
  await tx.productorPacking.create({ data: { empresaId, productorId: productor.id, packingId: creado.id, creadoPor } })
}

export async function createEntidad(
  data: Omit<EntidadCreateInput, 'notifyIds' | 'consignatarioIds' | 'packingPropio'>,
  relaciones: RelacionesCliente,
  creadoPor: string,
  packingPropio?: PackingPropioCrear,
) {
  return prisma.$transaction(async (tx) => {
  const creada = await tx.entidad.create({
    data: {
      // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe este
      // valor con la empresa activa del contexto — se declara aquí solo para
      // satisfacer el tipo requerido por Prisma.
      empresaId: getEmpresaIdActual()!,
      codigo: data.codigo,
      descripcion: data.descripcion,
      descripcionExtranjera: data.descripcionExtranjera,
      razonSocial: data.razonSocial,
      giro: data.giro,
      identificador: data.identificador,
      paisId: data.paisId,
      email: data.email,
      telefono: data.telefono,
      codigoExterno: data.codigoExterno,
      csp: data.csp,
      nombreSag: data.nombreSag,
      taxId: data.taxId,
      activo: data.activo,
      tipos: data.tipos,
      creadoPor,
    },
    include: {
      pais: { select: paisConOrigenSelect },
      direcciones: { where: { eliminadoEn: null } },
      contactos: { where: { eliminadoEn: null } },
    },
  })
  await reemplazarRelaciones(tx, creada.id, relaciones)
  if (packingPropio) await crearPackingPropio(tx, creada, packingPropio, creadoPor)
  return creada
  })
}

export async function updateEntidad(
  id: number,
  data: Omit<EntidadUpdateInput, 'notifyIds' | 'consignatarioIds' | 'packingPropio'>,
  relaciones: RelacionesCliente | undefined,
  actualizadoPor: string,
  packingPropio?: PackingPropioCrear,
) {
  return prisma.$transaction(async (tx) => {
  const actualizada = await tx.entidad.update({
    where: { id },
    data: {
      ...(data.codigo !== undefined ? { codigo: data.codigo } : {}),
      ...(data.descripcion !== undefined ? { descripcion: data.descripcion } : {}),
      ...(data.descripcionExtranjera !== undefined ? { descripcionExtranjera: data.descripcionExtranjera } : {}),
      ...(data.razonSocial !== undefined ? { razonSocial: data.razonSocial } : {}),
      ...(data.giro !== undefined ? { giro: data.giro } : {}),
      ...(data.identificador !== undefined ? { identificador: data.identificador } : {}),
      ...(data.paisId !== undefined ? { paisId: data.paisId } : {}),
      ...(data.email !== undefined ? { email: data.email } : {}),
      ...(data.telefono !== undefined ? { telefono: data.telefono } : {}),
      ...(data.codigoExterno !== undefined ? { codigoExterno: data.codigoExterno } : {}),
      ...(data.csp !== undefined ? { csp: data.csp } : {}),
      ...(data.nombreSag !== undefined ? { nombreSag: data.nombreSag } : {}),
      ...(data.taxId !== undefined ? { taxId: data.taxId } : {}),
      ...(data.activo !== undefined ? { activo: data.activo } : {}),
      ...(data.tipos !== undefined ? { tipos: data.tipos } : {}),
      actualizadoPor,
    },
    include: {
      pais: { select: paisConOrigenSelect },
      direcciones: { where: { eliminadoEn: null } },
      contactos: { where: { eliminadoEn: null } },
    },
  })
  if (relaciones) await reemplazarRelaciones(tx, id, relaciones)
  if (packingPropio) await crearPackingPropio(tx, actualizada, packingPropio, actualizadoPor)
  return actualizada
  })
}

export async function softDeleteEntidad(id: number, eliminadoPor: string) {
  return prisma.entidad.update({
    where: { id },
    data: { eliminadoEn: new Date(), eliminadoPor },
  })
}

export async function countEntidadUsos(id: number): Promise<number> {
  // Los módulos operativos (compras, ventas, etc.) aún no existen.
  // Cuando se implementen, agregar conteos aquí.
  // QAS-SI-001: solicitudes de inspección vigentes que usan esta entidad como productor.
  // QAS-SI-014: también como cliente (extranjero) del Documento 107.
  // 2026-11-05: también como Notify/Consignatario de un Cliente Extranjero vigente.
  // 2026-12-17 (FAS-PP-R3-004): también asociaciones vigentes Productor ↔ Packing.
  const [comoProductor, comoCliente, comoRelacionada, productorPacking] = await Promise.all([
    prisma.solicitudInspeccion.count({ where: { entidadProductorId: id, eliminadoEn: null } }),
    prisma.solicitudInspeccion.count({ where: { clienteId: id, eliminadoEn: null } }),
    prisma.entidadRelacionCliente.count({ where: { entidadId: id, cliente: { eliminadoEn: null } } }),
    prisma.productorPacking.count({
      where: {
        eliminadoEn: null,
        OR: [
          { productorId: id, packing: { eliminadoEn: null } },
          { packingId: id, productor: { eliminadoEn: null } },
        ],
      },
    }),
  ])
  return comoProductor + comoCliente + comoRelacionada + productorPacking
}

/** Solicitudes de inspección vigentes que usan una dirección de entidad. */
export async function countDireccionUsos(dirId: number): Promise<number> {
  return prisma.solicitudInspeccion.count({
    where: { direccionId: dirId, eliminadoEn: null },
  })
}

/** Solicitudes de inspección vigentes que usan un contacto de entidad. */
export async function countContactoUsos(conId: number): Promise<number> {
  return prisma.solicitudInspeccion.count({
    where: { contactoId: conId, eliminadoEn: null },
  })
}

// ─── Pais helpers ─────────────────────────────────────────────────────────────

export async function findPaisById(id: number) {
  return prisma.pais.findFirst({
    where: { id, eliminadoEn: null },
    select: { id: true, esPaisNacional: true, descripcion: true },
  })
}

export async function findComunaById(id: number) {
  return prisma.comuna.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      id: true,
      descripcion: true,
      provincia: { select: { region: { select: { id: true } } } },
    },
  })
}

// Puerto activo de la empresa actual (la extensión de tenancy inyecta empresaId),
// para validar el puertoId opcional de una dirección.
export async function findPuertoActivo(id: number) {
  return prisma.puerto.findFirst({ where: { id, eliminadoEn: null }, select: { id: true } })
}

// ─── Direcciones ──────────────────────────────────────────────────────────────

export async function findDireccionById(id: number, entidadId: number) {
  return prisma.entidadDireccion.findFirst({
    where: { id, entidadId, eliminadoEn: null },
    include: {
      pais: { select: paisSelect },
      comuna: { select: comunaSelect },
    },
  })
}

export async function findDireccionByCodigo(
  codigo: string,
  entidadId: number,
  excludeId?: number,
) {
  return prisma.entidadDireccion.findFirst({
    where: {
      codigo,
      entidadId,
      eliminadoEn: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  })
}





// ─── R4 (D11, 2026-12-08): exactamente una dirección por defecto ─────────────
// Las tres operaciones toman un lock de la fila de la entidad para serializar
// los cambios de "por defecto" de sus direcciones; el índice único parcial
// entidad_direcciones_una_por_defecto es la última barrera.

async function lockEntidad(tx: Prisma.TransactionClient, entidadId: number) {
  await tx.$executeRaw`SELECT 1 FROM "entidades" WHERE "id" = ${entidadId} FOR UPDATE`
}

export async function createDireccionConDefecto(entidadId: number, data: DireccionCreateInput, creadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockEntidad(tx, entidadId)
    const vigentes = await tx.entidadDireccion.count({ where: { entidadId, eliminadoEn: null } })
    const esPorDefecto = vigentes === 0 ? true : data.esPorDefecto === true
    if (esPorDefecto) {
      await tx.entidadDireccion.updateMany({
        where: { entidadId, esPorDefecto: true, eliminadoEn: null },
        data: { esPorDefecto: false, actualizadoPor: creadoPor },
      })
    }
    return tx.entidadDireccion.create({
      data: {
        entidadId,
        codigo: data.codigo,
        descripcion: data.descripcion,
        paisId: data.paisId,
        comunaId: data.comunaId,
        direccion: data.direccion,
        esPorDefecto,
        latitud: data.latitud,
        longitud: data.longitud,
        puertoId: data.puertoId ?? null,
        creadoPor,
      },
      include: { pais: { select: paisSelect }, comuna: { select: comunaSelect } },
    })
  })
}

export async function updateDireccionConDefecto(
  entidadId: number,
  id: number,
  data: DireccionUpdateInput,
  actualizadoPor: string,
) {
  return prisma.$transaction(async (tx) => {
    await lockEntidad(tx, entidadId)
    if (data.esPorDefecto === true) {
      await tx.entidadDireccion.updateMany({
        where: { entidadId, esPorDefecto: true, eliminadoEn: null, id: { not: id } },
        data: { esPorDefecto: false, actualizadoPor },
      })
    } else if (data.esPorDefecto === false) {
      // Revalidado bajo lock: la predeterminada no se desmarca sin otra.
      const actual = await tx.entidadDireccion.findFirst({ where: { id, entidadId, eliminadoEn: null }, select: { esPorDefecto: true } })
      if (actual?.esPorDefecto) {
        throw new ValidationError(
          'La entidad debe tener una dirección por defecto: marque otra dirección como predeterminada en vez de desmarcar esta',
        )
      }
    }
    return tx.entidadDireccion.update({
      where: { id },
      data: {
        ...(data.codigo !== undefined ? { codigo: data.codigo } : {}),
        ...(data.descripcion !== undefined ? { descripcion: data.descripcion } : {}),
        ...(data.paisId !== undefined ? { paisId: data.paisId } : {}),
        ...(data.comunaId !== undefined ? { comunaId: data.comunaId } : {}),
        ...(data.direccion !== undefined ? { direccion: data.direccion } : {}),
        ...(data.esPorDefecto !== undefined ? { esPorDefecto: data.esPorDefecto } : {}),
        ...(data.latitud !== undefined ? { latitud: data.latitud } : {}),
        ...(data.longitud !== undefined ? { longitud: data.longitud } : {}),
        ...(data.puertoId !== undefined ? { puertoId: data.puertoId } : {}),
        actualizadoPor,
      },
      include: { pais: { select: paisSelect }, comuna: { select: comunaSelect } },
    })
  })
}

export async function softDeleteDireccionReasignandoDefecto(entidadId: number, id: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await lockEntidad(tx, entidadId)
    const dir = await tx.entidadDireccion.update({
      where: { id },
      data: { eliminadoEn: new Date(), eliminadoPor, esPorDefecto: false },
    })
    const quedaDefecto = await tx.entidadDireccion.count({ where: { entidadId, eliminadoEn: null, esPorDefecto: true } })
    if (quedaDefecto === 0) {
      const masAntigua = await tx.entidadDireccion.findFirst({
        where: { entidadId, eliminadoEn: null },
        orderBy: { id: 'asc' },
        select: { id: true },
      })
      if (masAntigua) {
        await tx.entidadDireccion.update({
          where: { id: masAntigua.id },
          data: { esPorDefecto: true, actualizadoPor: eliminadoPor },
        })
      }
    }
    return dir
  })
}

// ─── Contactos ────────────────────────────────────────────────────────────────

// Entidades candidatas a Notify/Consignatario de un cliente: activas, no
// eliminadas y de la empresa activa (Entidad es tenant: la extensión filtra).
export async function findEntidadesRelacionables(ids: number[]) {
  return prisma.entidad.findMany({
    where: { id: { in: ids }, eliminadoEn: null, activo: true },
    select: { id: true, descripcion: true, tipos: true },
  })
}

export async function findContactoById(id: number, entidadId: number) {
  return prisma.entidadContacto.findFirst({
    where: { id, entidadId, eliminadoEn: null },
  })
}

export async function findContactoByCodigo(
  codigo: string,
  entidadId: number,
  excludeId?: number,
) {
  return prisma.entidadContacto.findFirst({
    where: {
      codigo,
      entidadId,
      eliminadoEn: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  })
}

export async function findRepresentanteLegalActivo(entidadId: number, excludeId?: number) {
  return prisma.entidadContacto.findFirst({
    where: {
      entidadId,
      esRepresentanteLegal: true,
      eliminadoEn: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  })
}

export async function createContacto(
  entidadId: number,
  data: ContactoCreateInput,
  creadoPor: string,
) {
  return prisma.entidadContacto.create({
    data: {
      entidadId,
      codigo: data.codigo,
      nombre: data.nombre,
      rut: data.rut,
      whatsapp: data.whatsapp,
      email: data.email,
      telefono: data.telefono,
      tipo: data.tipo,
      esRepresentanteLegal: data.esRepresentanteLegal,
      esComprador: data.esComprador ?? false,
      esDocumental: data.esDocumental ?? false,
      creadoPor,
    },
  })
}

export async function updateContacto(
  id: number,
  data: ContactoUpdateInput,
  actualizadoPor: string,
) {
  return prisma.entidadContacto.update({
    where: { id },
    data: {
      ...(data.codigo !== undefined ? { codigo: data.codigo } : {}),
      ...(data.nombre !== undefined ? { nombre: data.nombre } : {}),
      ...(data.rut !== undefined ? { rut: data.rut } : {}),
      ...(data.whatsapp !== undefined ? { whatsapp: data.whatsapp } : {}),
      ...(data.email !== undefined ? { email: data.email } : {}),
      ...(data.telefono !== undefined ? { telefono: data.telefono } : {}),
      ...(data.tipo !== undefined ? { tipo: data.tipo } : {}),
      ...(data.esRepresentanteLegal !== undefined ? { esRepresentanteLegal: data.esRepresentanteLegal } : {}),
      ...(data.esComprador !== undefined ? { esComprador: data.esComprador } : {}),
      ...(data.esDocumental !== undefined ? { esDocumental: data.esDocumental } : {}),
      actualizadoPor,
    },
  })
}

export async function softDeleteContacto(id: number, eliminadoPor: string) {
  return prisma.entidadContacto.update({
    where: { id },
    data: { eliminadoEn: new Date(), eliminadoPor },
  })
}

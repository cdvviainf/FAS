import { Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { getEmpresaIdActual } from '../../lib/empresa-context.js'
import { LOCK_NAMESPACE_SESION_CARGA_NUMERO } from '../../shared/advisory-locks.js'
import type { EstadoSesionCarga } from '@prisma/client'

// Carga asistida con DataNorm (Docs/carga-asistida/fas-integracion.md).
// SesionCarga es tenant (prisma-tenancy.ts): toda consulta queda acotada a la
// empresa activa. Soft delete: toda lectura filtra eliminadoEn = null.

export const ESTADOS_ACTIVOS: EstadoSesionCarga[] = ['EN_REVISION', 'CONFIRMANDO']

const sesionSelect = {
  id: true,
  codigo: true,
  origen: true,
  tipo: true,
  estado: true,
  recepcionId: true,
  sesionRevisionId: true,
  revisionVenceEn: true,
  extraccionId: true,
  resultado: true,
  ultimaValidacion: true,
  usuarioId: true,
  temporadaId: true,
  creadoEn: true,
  actualizadoEn: true,
} as const

export type SesionCargaFila = Prisma.SesionCargaGetPayload<{ select: typeof sesionSelect }>

// ─── Sesiones ──────────────────────────────────────────────────────────────

export async function getSesion(id: number) {
  return prisma.sesionCarga.findFirst({ where: { id, eliminadoEn: null }, select: sesionSelect })
}

export async function getSesionConDatos(id: number) {
  return prisma.sesionCarga.findFirst({
    where: { id, eliminadoEn: null },
    select: { ...sesionSelect, datosConfirmados: true, advertenciasAceptadas: true },
  })
}

export async function getSesionPorRevision(sesionRevisionId: string) {
  return prisma.sesionCarga.findFirst({ where: { sesionRevisionId, eliminadoEn: null }, select: sesionSelect })
}

export async function getSesionActivaDeRecepcion(recepcionId: number) {
  return prisma.sesionCarga.findFirst({
    where: { recepcionId, eliminadoEn: null, estado: { in: ESTADOS_ACTIVOS } },
    select: sesionSelect,
  })
}

export async function listSesionesDeRecepcion(recepcionId: number) {
  return prisma.sesionCarga.findMany({
    where: { recepcionId, eliminadoEn: null },
    select: sesionSelect,
    orderBy: { id: 'desc' },
    take: 20,
  })
}

// Crea la sesión con su correlativo SC-{AAAA}-{NNNN} (por empresa y año).
export async function createSesion(data: { recepcionId: number; temporadaId: number; usuarioId: string }) {
  const empresaId = getEmpresaIdActual()!
  const anio = new Date().getFullYear()
  const prefijo = `SC-${anio}-`
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_SESION_CARGA_NUMERO}::int, hashtext(${`${empresaId}:${anio}`}))`
    // Cuenta también las anuladas a propósito (mismo criterio que el número de
    // la Recepción): un código no se reutiliza aunque su sesión se haya anulado.
    const total = await tx.sesionCarga.count({ where: { codigo: { startsWith: prefijo } } })
    return tx.sesionCarga.create({
      data: {
        empresaId,
        codigo: `${prefijo}${String(total + 1).padStart(4, '0')}`,
        origen: 'WEB',
        tipo: 'RECEPCION',
        estado: 'EN_REVISION',
        recepcionId: data.recepcionId,
        temporadaId: data.temporadaId,
        usuarioId: data.usuarioId,
        creadoPor: data.usuarioId,
      },
      select: sesionSelect,
    })
  })
}

export async function updateSesion(
  id: number,
  data: Prisma.SesionCargaUpdateManyMutationInput,
  actualizadoPor: string,
) {
  await prisma.sesionCarga.updateMany({ where: { id, eliminadoEn: null }, data: { ...data, actualizadoPor } })
  return getSesion(id)
}

// Transición condicional (compare-and-set): solo si la sesión sigue en uno de
// los estados esperados. Devuelve true si la aplicó — evita dos cargas
// concurrentes de la misma sesión (webhook repetido + job de respaldo).
export async function transicionarSesion(
  id: number,
  desde: EstadoSesionCarga[],
  data: Prisma.SesionCargaUpdateManyMutationInput,
  actualizadoPor: string,
) {
  const r = await prisma.sesionCarga.updateMany({
    where: { id, eliminadoEn: null, estado: { in: desde } },
    data: { ...data, actualizadoPor },
  })
  return r.count === 1
}

// ─── Webhooks y jobs: ubicar la empresa de una sesión ────────────────────────
// Sin empresa activa todavía (el webhook no trae sesión de usuario): consulta
// cruda, fuera de la extensión de tenencia, solo para resolver el tenant.

export async function findEmpresaDeSesionRevision(sesionRevisionId: string): Promise<number | null> {
  const filas = await prisma.$queryRaw<{ empresaId: number }[]>`
    SELECT "empresaId" FROM "sesiones_carga"
    WHERE "sesionRevisionId" = ${sesionRevisionId} AND "eliminadoEn" IS NULL
    LIMIT 1`
  return filas[0]?.empresaId ?? null
}

// Sesiones web abiertas o a medio cargar, de todas las empresas (job de respaldo).
export async function listSesionesPendientesTodas() {
  return prisma.$queryRaw<{ id: number; empresaId: number }[]>`
    SELECT "id", "empresaId" FROM "sesiones_carga"
    WHERE "eliminadoEn" IS NULL AND "origen" = 'WEB'
      AND "estado" IN ('EN_REVISION', 'CONFIRMANDO')
    ORDER BY "id"
    LIMIT 500`
}

// ─── Datos para armar los valores válidos de la sesión (§5.2) ─────────────────

const VIGENTE = { eliminadoEn: null, bloqueado: false }
const BASICO = { id: true, codigo: true, descripcion: true } as const

export async function getMaestrosFruta() {
  const [especies, variedades, categorias, calibres, embalajes, etiquetas, notasCalidad, notasCondicion, packings] = await Promise.all([
    prisma.especie.findMany({ where: VIGENTE, select: BASICO, orderBy: { codigo: 'asc' } }),
    prisma.variedad.findMany({ where: VIGENTE, select: { ...BASICO, especieId: true }, orderBy: { codigo: 'asc' } }),
    prisma.categoria.findMany({ where: VIGENTE, select: { ...BASICO, especieId: true }, orderBy: { codigo: 'asc' } }),
    prisma.calibre.findMany({ where: VIGENTE, select: { ...BASICO, especieId: true }, orderBy: { codigo: 'asc' } }),
    prisma.articulo.findMany({ where: { tipo: 'EMBALAJE', activo: true }, select: BASICO, orderBy: { codigo: 'asc' } }),
    prisma.etiqueta.findMany({ where: VIGENTE, select: BASICO, orderBy: { codigo: 'asc' } }),
    prisma.notaCalidad.findMany({ where: VIGENTE, select: BASICO, orderBy: { codigo: 'asc' } }),
    prisma.notaCondicion.findMany({ where: VIGENTE, select: BASICO, orderBy: { codigo: 'asc' } }),
    prisma.entidad.findMany({
      where: { eliminadoEn: null, activo: true, tipos: { has: 'PACKING' } },
      select: BASICO,
      orderBy: { codigo: 'asc' },
    }),
  ])
  return { especies, variedades, categorias, calibres, embalajes, etiquetas, notasCalidad, notasCondicion, packings }
}

// Líneas de la referencia de la Recepción (2026-12-09): las líneas vigentes de
// la OC (COMPRA) o el detalle de los Instructivos (PROCESO), con códigos. Lo
// que traen es lo único que se puede elegir en la revisión de DataNorm y la
// base para clasificar lo que no se reconoció (clasificar-no-reconocidos.ts).
const LINEA_REFERENCIA = {
  especie: { select: BASICO },
  variedad: { select: BASICO },
  categoria: { select: BASICO },
  articulo: {
    select: {
      ...BASICO,
      etiqueta: { select: BASICO },
      etiquetasAdicionales: { select: { etiqueta: { select: BASICO } } },
    },
  },
  etiqueta: { select: BASICO },
  calibres: { select: { calibre: { select: BASICO } } },
} as const

export interface ReferenciaParaValores {
  tipo: 'OC' | 'INSTRUCTIVOS'
  /** "OC-2026-0012" o "Instructivos 15, 16". */
  nombre: string
  lineas: Array<{
    especie: Basico | null
    variedad: Basico | null
    categoria: Basico | null
    articulo: (Basico & { etiqueta: Basico | null; etiquetasAdicionales: { etiqueta: Basico }[] }) | null
    etiqueta: Basico | null
    calibres: { calibre: Basico }[]
  }>
}

type Basico = { id: number; codigo: string; descripcion: string }

export async function getReferenciaParaValores(ordenCompraId: number | null, instructivoIds: number[]): Promise<ReferenciaParaValores | null> {
  if (ordenCompraId != null) {
    const oc = await prisma.ordenCompra.findFirst({
      where: { id: ordenCompraId, eliminadoEn: null },
      select: { numero: true, lineas: { where: { eliminadoEn: null }, select: LINEA_REFERENCIA } },
    })
    return oc ? { tipo: 'OC', nombre: oc.numero, lineas: oc.lineas } : null
  }
  if (instructivoIds.length === 0) return null
  const instructivos = await prisma.instructivoEmbalaje.findMany({
    where: { id: { in: instructivoIds }, eliminadoEn: null },
    select: { numero: true, detalle: { select: LINEA_REFERENCIA } },
    orderBy: { numero: 'asc' },
  })
  if (instructivos.length === 0) return null
  const numeros = instructivos.map((i) => i.numero).join(', ')
  return {
    tipo: 'INSTRUCTIVOS',
    nombre: instructivos.length === 1 ? `Instructivo ${numeros}` : `Instructivos ${numeros}`,
    lineas: instructivos.flatMap((i) => i.detalle),
  }
}

// Notas de Calidad/Condición que permite la referencia de la Recepción
// (decisión 2026-12-11, opción A): los pares (calidad, condición) de su
// documento de respaldo — COMPRA: las líneas de las Inspecciones de Compra de
// la OC o los `calidadesPermitidas` de sus Instructivos de Embalaje; PROCESO:
// los de los Instructivos de la Recepción. Las listas de DataNorm son por
// campo, así que los pares se separan en dos listas sin repetir.
export async function getNotasPermitidasDeReferencia(ordenCompraId: number | null, instructivoIds: number[]) {
  // Un par cuya nota se anuló o bloqueó después no se ofrece (el motor no la encontraría).
  const NOTA = { select: { ...BASICO, eliminadoEn: true, bloqueado: true } } as const
  const PAR = { notaCalidad: NOTA, notaCondicion: NOTA } as const
  type Nota = Basico & { eliminadoEn: Date | null; bloqueado: boolean }
  const pares: { notaCalidad: Nota; notaCondicion: Nota }[] = []
  let idsInstructivos = instructivoIds
  if (ordenCompraId != null) {
    const oc = await prisma.ordenCompra.findFirst({
      where: { id: ordenCompraId, eliminadoEn: null },
      select: {
        solicitudes: {
          where: { solicitudInspeccion: { eliminadoEn: null } },
          select: { solicitudInspeccion: { select: { lineas: { select: { calidades: { select: PAR } } } } } },
        },
        instructivos: { select: { instructivoId: true } },
      },
    })
    for (const s of oc?.solicitudes ?? []) for (const l of s.solicitudInspeccion.lineas) pares.push(...l.calidades)
    idsInstructivos = oc?.instructivos.map((i) => i.instructivoId) ?? []
  }
  if (idsInstructivos.length > 0) {
    const instructivos = await prisma.instructivoEmbalaje.findMany({
      where: { id: { in: idsInstructivos }, eliminadoEn: null },
      select: { calidadesPermitidas: { select: PAR } },
    })
    for (const i of instructivos) pares.push(...i.calidadesPermitidas)
  }
  const porCodigo = (xs: Nota[]): Basico[] =>
    dedupePorId(xs.filter((n) => n.eliminadoEn == null && !n.bloqueado))
      .map(({ id, codigo, descripcion }) => ({ id, codigo, descripcion }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo))
  return {
    notasCalidad: porCodigo(pares.map((p) => p.notaCalidad)),
    notasCondicion: porCodigo(pares.map((p) => p.notaCondicion)),
  }
}

function dedupePorId<T extends { id: number }>(xs: T[]): T[] {
  const m = new Map<number, T>()
  for (const x of xs) if (!m.has(x.id)) m.set(x.id, x)
  return [...m.values()]
}

// Códigos de especie que fija la referencia de la Recepción (líneas vigentes de
// la OC o detalle de los Instructivos) — para el `contexto.ambito` de la sesión.
export async function especiesDeReferencia(ordenCompraId: number | null, instructivoIds: number[]): Promise<string[]> {
  if (ordenCompraId != null) {
    const oc = await prisma.ordenCompra.findFirst({
      where: { id: ordenCompraId, eliminadoEn: null },
      select: { lineas: { where: { eliminadoEn: null }, select: { especie: { select: { codigo: true } } } } },
    })
    return [...new Set((oc?.lineas ?? []).map((l) => l.especie?.codigo).filter((c): c is string => !!c))]
  }
  if (instructivoIds.length === 0) return []
  const instructivos = await prisma.instructivoEmbalaje.findMany({
    where: { id: { in: instructivoIds }, eliminadoEn: null },
    select: { detalle: { select: { especie: { select: { codigo: true } } } } },
  })
  return [...new Set(instructivos.flatMap((i) => i.detalle.map((d) => d.especie.codigo)))]
}

// Predios con CSG de los productores esperados (columna PRODUCTOR = predio, D12).
// Packings asociados a los productores esperados (2026-12-17, "tal como
// Plantas"): si hay, la lista de valores válidos de PACKING se acota a ellos.
export async function getPackingsDeProductores(productorIds: number[]) {
  if (productorIds.length === 0) return []
  const filas = await prisma.productorPacking.findMany({
    where: {
      productorId: { in: productorIds },
      eliminadoEn: null,
      packing: { eliminadoEn: null, activo: true, tipos: { has: 'PACKING' } },
    },
    select: { productorId: true, packing: { select: BASICO } },
    orderBy: { packing: { codigo: 'asc' } },
  })
  // Si algún productor esperado no tiene asociados, para él vale cualquier
  // Packing (2026-12-18): no se acota (lista vacía = maestros completos).
  const conAsociados = new Set(filas.map((f) => f.productorId))
  if (productorIds.some((id) => !conAsociados.has(id))) return []
  const vistos = new Set<number>()
  return filas.map((f) => f.packing).filter((p) => (vistos.has(p.id) ? false : (vistos.add(p.id), true)))
}

export async function getPrediosConCsg(productorIds: number[]) {
  if (productorIds.length === 0) return []
  return prisma.predio.findMany({
    where: { entidadId: { in: productorIds }, eliminadoEn: null, codigoCsg: { not: null }, entidad: { eliminadoEn: null, activo: true } },
    select: { codigoCsg: true, nombreCsg: true, descripcion: true, entidad: { select: { descripcion: true } } },
    orderBy: { codigoCsg: 'asc' },
  })
}

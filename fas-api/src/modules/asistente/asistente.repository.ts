import { Prisma, type TipoSesionCarga } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { getEmpresaIdActual } from '../../lib/empresa-context.js'
import { LOCK_NAMESPACE_SESION_CARGA_NUMERO } from '../../shared/advisory-locks.js'

// Acciones del Asistente OpsRelay (fas-integracion.md §5.3). Las sesiones son
// `SesionCarga` con origen ASISTENTE (modelo tenant: la empresa la pone la
// extensión de tenancy desde el contexto que arma `requireAsistente`).

const sesionSelect = {
  id: true,
  codigo: true,
  tipo: true,
  estado: true,
  usuarioId: true,
  temporadaId: true,
  palletId: true,
  claveIdempotencia: true,
  propuesta: true,
  respuestasPorClave: true,
  claveEjecucion: true,
  ultimaRespuesta: true,
  actualizadoEn: true,
} satisfies Prisma.SesionCargaSelect

export type SesionAsistente = Prisma.SesionCargaGetPayload<{ select: typeof sesionSelect }>

export async function getSesionPorClave(usuarioId: string, tipo: TipoSesionCarga, claveIdempotencia: string) {
  return prisma.sesionCarga.findFirst({
    where: { origen: 'ASISTENTE', usuarioId, tipo, claveIdempotencia, eliminadoEn: null },
    select: sesionSelect,
  })
}

/** refSistema = código de la sesión; solo las del creador (D7). */
export async function getSesionPorCodigo(codigo: string, usuarioId: string, tipo: TipoSesionCarga) {
  return prisma.sesionCarga.findFirst({
    where: { origen: 'ASISTENTE', codigo, usuarioId, tipo, eliminadoEn: null },
    select: sesionSelect,
  })
}

/**
 * Crea la sesión con su correlativo SC-{AAAA}-{NNNN} (mismo correlativo y
 * candado que las sesiones web). La unicidad de la clave de idempotencia la
 * garantiza un índice parcial: ante una carrera, el segundo recibe P2002.
 */
export async function crearSesion(data: {
  tipo: TipoSesionCarga
  temporadaId: number
  usuarioId: string
  claveIdempotencia: string
  estado: 'FALTAN_DATOS' | 'PROPUESTA' | 'ERROR' | 'PROCESANDO'
  propuesta: Prisma.InputJsonValue
  palletId: number | null
  ultimaRespuesta: Prisma.InputJsonValue
}) {
  const empresaId = getEmpresaIdActual()!
  const anio = new Date().getFullYear()
  const prefijo = `SC-${anio}-`
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_SESION_CARGA_NUMERO}::int, hashtext(${`${empresaId}:${anio}`}))`
    const total = await tx.sesionCarga.count({ where: { codigo: { startsWith: prefijo } } })
    return tx.sesionCarga.create({
      data: {
        empresaId,
        codigo: `${prefijo}${String(total + 1).padStart(4, '0')}`,
        origen: 'ASISTENTE',
        tipo: data.tipo,
        estado: data.estado,
        temporadaId: data.temporadaId,
        usuarioId: data.usuarioId,
        claveIdempotencia: data.claveIdempotencia,
        propuesta: data.propuesta,
        palletId: data.palletId,
        ultimaRespuesta: data.ultimaRespuesta,
        creadoPor: data.usuarioId,
      },
      select: sesionSelect,
    })
  })
}

/**
 * Actualización optimista: solo si nadie la tocó desde que se leyó
 * (`actualizadoEn`) y sigue en uno de los estados esperados. false = carrera.
 */
export async function actualizarSesion(
  sesion: Pick<SesionAsistente, 'id' | 'actualizadoEn'>,
  estadosEsperados: SesionAsistente['estado'][],
  data: Prisma.SesionCargaUpdateManyMutationInput & { palletId?: number | null },
  actualizadoPor: string,
): Promise<boolean> {
  const r = await prisma.sesionCarga.updateMany({
    where: { id: sesion.id, estado: { in: estadosEsperados }, actualizadoEn: sesion.actualizadoEn, eliminadoEn: null },
    data: { ...data, actualizadoPor },
  })
  return r.count === 1
}

export async function getSesion(id: number) {
  return prisma.sesionCarga.findFirst({ where: { id, eliminadoEn: null }, select: sesionSelect })
}

// ─── Corrección de pallet ────────────────────────────────────────────────────

/** Pallets vigentes de la temporada con ese N° de Pallet (sin distinguir mayúsculas). */
export async function buscarPallets(numeroPallet: string, temporadaId: number) {
  return prisma.pallet.findMany({
    where: { numeroPallet: { equals: numeroPallet.trim(), mode: 'insensitive' }, temporadaId, eliminadoEn: null },
    select: {
      id: true,
      numeroPallet: true,
      embarqueId: true,
      productor: { select: { codigo: true, descripcion: true } },
      recepcion: { select: { numero: true } },
    },
    orderBy: { id: 'asc' },
    take: 20,
  })
}

const BASICO = { id: true, codigo: true, descripcion: true } as const
const VIGENTE = { eliminadoEn: null, bloqueado: false }

export type Opcion = { id: number; codigo: string; descripcion: string }

export async function listarVariedades(especieId: number): Promise<Opcion[]> {
  return prisma.variedad.findMany({ where: { especieId, ...VIGENTE }, select: BASICO, orderBy: { codigo: 'asc' }, take: 101 })
}
export async function listarCategorias(especieId: number): Promise<Opcion[]> {
  return prisma.categoria.findMany({ where: { especieId, ...VIGENTE }, select: BASICO, orderBy: { codigo: 'asc' }, take: 101 })
}
export async function listarCalibres(especieId: number): Promise<Opcion[]> {
  return prisma.calibre.findMany({ where: { especieId, ...VIGENTE }, select: BASICO, orderBy: [{ orden: 'asc' }, { codigo: 'asc' }], take: 101 })
}
export async function listarNotasCalidad(): Promise<Opcion[]> {
  return prisma.notaCalidad.findMany({ where: VIGENTE, select: BASICO, orderBy: { codigo: 'asc' }, take: 101 })
}
export async function listarNotasCondicion(): Promise<Opcion[]> {
  return prisma.notaCondicion.findMany({ where: VIGENTE, select: BASICO, orderBy: { codigo: 'asc' }, take: 101 })
}

/** Etiquetas permitidas del embalaje: la principal ∪ las adicionales (2026-10-12). */
export async function etiquetasPermitidas(articuloId: number): Promise<Opcion[]> {
  const art = await prisma.articulo.findFirst({
    where: { id: articuloId },
    select: { etiquetaId: true, etiquetasAdicionales: { select: { etiquetaId: true } } },
  })
  const ids = [...new Set([art?.etiquetaId, ...(art?.etiquetasAdicionales.map((e) => e.etiquetaId) ?? [])])].filter(
    (v): v is number => v != null,
  )
  if (ids.length === 0) return []
  return prisma.etiqueta.findMany({ where: { id: { in: ids }, eliminadoEn: null }, select: BASICO, orderBy: { codigo: 'asc' } })
}

/** Código y descripción de un valor por id, para mostrar el antes/después. */
export async function describir(
  maestro: 'variedad' | 'categoria' | 'calibre' | 'articulo' | 'etiqueta' | 'notaCalidad' | 'notaCondicion' | 'especie',
  id: number,
): Promise<Opcion | null> {
  const args = { where: { id }, select: BASICO }
  switch (maestro) {
    case 'variedad':
      return prisma.variedad.findFirst(args)
    case 'categoria':
      return prisma.categoria.findFirst(args)
    case 'calibre':
      return prisma.calibre.findFirst(args)
    case 'articulo':
      return prisma.articulo.findFirst(args)
    case 'etiqueta':
      return prisma.etiqueta.findFirst(args)
    case 'notaCalidad':
      return prisma.notaCalidad.findFirst(args)
    case 'notaCondicion':
      return prisma.notaCondicion.findFirst(args)
    case 'especie':
      return prisma.especie.findFirst(args)
  }
}

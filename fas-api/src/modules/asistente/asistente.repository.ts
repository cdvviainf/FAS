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
  extraccionId: true,
  recepcionId: true,
  feedbackEnviadoEn: true,
  creadoEn: true,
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
  archivos?: { nombre: string; mime: string; contenido: Uint8Array }[]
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
        ...(data.archivos?.length
          ? {
              archivos: {
                create: data.archivos.map((a, orden) => ({
                  orden,
                  nombre: a.nombre,
                  mime: a.mime,
                  tamano: a.contenido.byteLength,
                  contenido: Buffer.from(a.contenido),
                })),
              },
            }
          : {}),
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

/**
 * Pallets de la temporada cuyo N° termina en `sufijo` (búsqueda por los últimos
 * dígitos). Solo los corregibles: sin Embarque (reservado o despachado).
 * Trae hasta `limite` para saber si hay más de los que se pueden ofrecer.
 */
export async function buscarPalletsPorSufijo(sufijo: string, temporadaId: number, limite: number) {
  return prisma.pallet.findMany({
    where: { numeroPallet: { endsWith: sufijo }, temporadaId, embarqueId: null, eliminadoEn: null },
    select: {
      id: true,
      numeroPallet: true,
      embarqueId: true,
      productor: { select: { codigo: true, descripcion: true } },
      recepcion: { select: { numero: true } },
    },
    orderBy: { numeroPallet: 'asc' },
    take: limite,
  })
}

export async function contarPalletsPorSufijo(sufijo: string, temporadaId: number) {
  return prisma.pallet.count({ where: { numeroPallet: { endsWith: sufijo }, temporadaId, embarqueId: null, eliminadoEn: null } })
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

// ─── Carga de recepción ──────────────────────────────────────────────────────

export async function getArchivos(sesionCargaId: number) {
  return prisma.sesionCargaArchivo.findMany({
    where: { sesionCargaId, eliminadoEn: null },
    select: { nombre: true, mime: true, contenido: true },
    orderBy: { orden: 'asc' },
  })
}

/** Datos de la sesión que no van en la propuesta (sin la lógica optimista). */
export async function marcarSesion(id: number, data: Prisma.SesionCargaUpdateManyMutationInput & { recepcionId?: number | null }, actualizadoPor: string) {
  await prisma.sesionCarga.updateMany({ where: { id, eliminadoEn: null }, data: { ...data, actualizadoPor } })
}

const ENTIDAD = { id: true, codigo: true, descripcion: true, razonSocial: true } as const
export type EntidadBasica = { id: number; codigo: string; descripcion: string; razonSocial: string }

function porTexto(texto: string) {
  const t = texto.trim()
  return [
    { codigo: { equals: t, mode: 'insensitive' as const } },
    { descripcion: { equals: t, mode: 'insensitive' as const } },
    { razonSocial: { equals: t, mode: 'insensitive' as const } },
    { identificador: { equals: t, mode: 'insensitive' as const } },
  ]
}

/** Entidades activas del tipo, por código, nombre, razón social o RUT exactos (sin distinguir mayúsculas). */
export async function buscarEntidades(tipo: 'PRODUCTOR' | 'PLANTA', texto: string): Promise<EntidadBasica[]> {
  if (!texto.trim()) return []
  const exactas = await prisma.entidad.findMany({
    where: { eliminadoEn: null, activo: true, tipos: { has: tipo }, OR: porTexto(texto) },
    select: ENTIDAD,
    take: 10,
  })
  if (exactas.length > 0) return exactas
  // Sin exacta: contiene el texto en el nombre o la razón social (≥ 3 letras).
  if (texto.trim().length < 3) return []
  return prisma.entidad.findMany({
    where: {
      eliminadoEn: null,
      activo: true,
      tipos: { has: tipo },
      OR: [
        { descripcion: { contains: texto.trim(), mode: 'insensitive' } },
        { razonSocial: { contains: texto.trim(), mode: 'insensitive' } },
      ],
    },
    select: ENTIDAD,
    orderBy: { descripcion: 'asc' },
    take: 10,
  })
}

export async function getEntidades(ids: number[]): Promise<EntidadBasica[]> {
  if (ids.length === 0) return []
  return prisma.entidad.findMany({ where: { id: { in: ids }, eliminadoEn: null, activo: true }, select: ENTIDAD, orderBy: { descripcion: 'asc' } })
}

export async function listarEntidades(tipo: 'PRODUCTOR' | 'PLANTA'): Promise<EntidadBasica[]> {
  return prisma.entidad.findMany({
    where: { eliminadoEn: null, activo: true, tipos: { has: tipo } },
    select: ENTIDAD,
    orderBy: { codigo: 'asc' },
    take: 5000,
  })
}

/** Productores dueños de los predios con esos CSG (para deducir el productor desde las filas). */
export async function productoresDeCsgs(csgs: string[]): Promise<number[]> {
  if (csgs.length === 0) return []
  const predios = await prisma.predio.findMany({
    where: { eliminadoEn: null, codigoCsg: { in: csgs, mode: 'insensitive' }, entidad: { eliminadoEn: null, activo: true } },
    select: { entidadId: true },
  })
  return [...new Set(predios.map((p) => p.entidadId))]
}

/**
 * OC que admiten una Recepción (las mismas reglas de recepciones.service):
 * emitidas, por cajas, sin Recepción vigente, de la temporada. Opcionalmente
 * de un productor y/o con ese número.
 */
export async function ordenesCompraRecepcionables(filtro: { temporadaId: number; productorId?: number; numero?: string }) {
  return prisma.ordenCompra.findMany({
    where: {
      temporadaId: filtro.temporadaId,
      eliminadoEn: null,
      estado: 'EMITIDA',
      modalidad: 'CAJAS',
      recepciones: { none: { eliminadoEn: null } },
      ...(filtro.productorId != null ? { entidadProductorId: filtro.productorId } : {}),
      ...(filtro.numero ? { numero: { equals: filtro.numero.trim(), mode: 'insensitive' as const } } : {}),
    },
    select: {
      id: true,
      numero: true,
      fecha: true,
      entidadProductorId: true,
      entidadProductor: { select: { descripcion: true } },
      lineas: {
        where: { eliminadoEn: null },
        select: { especie: { select: { codigo: true, descripcion: true } }, variedad: { select: { codigo: true, descripcion: true } } },
      },
    },
    orderBy: { numero: 'desc' },
    take: 100,
  })
}

export type OcRecepcionable = Awaited<ReturnType<typeof ordenesCompraRecepcionables>>[number]

/** Dirección por defecto de la planta (D11: siempre existe una). */
export async function direccionPorDefecto(plantaId: number) {
  return prisma.entidadDireccion.findFirst({
    where: { entidadId: plantaId, eliminadoEn: null, esPorDefecto: true },
    select: { id: true, descripcion: true },
  })
}

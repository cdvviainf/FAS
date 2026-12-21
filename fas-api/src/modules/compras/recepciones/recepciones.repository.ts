import { Prisma } from '@prisma/client'
import { obtenerReglasCalce } from '../../config/empresas/reglas-calce.js'
import { prisma } from '../../../lib/prisma.js'
import { filtroTemporadaActiva } from '../../../shared/temporada-documento.js'
import { buscarEntidad, contiene } from '../../../shared/busqueda-listado.js'
import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { ValidationError } from '../../../shared/errors.js'
import { LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO } from '../../../shared/advisory-locks.js'
import { lockInstructivosVinculo, revalidarInstructivosParaRecepcionProceso } from '../../../shared/instructivo-vinculo.js'
import {
  compararLineasOcConExcel,
  compararInstructivoConExcel,
  type FilaParaComparar,
  type FilaInstructivoParaComparar,
  type LineaInstructivoParaComparar,
} from './recepciones.comparacion.js'
import type { RecepcionCreateInput, RecepcionUpdateInput } from './recepciones.types.js'

const entidadSelect = { id: true, codigo: true, descripcion: true, razonSocial: true }
const direccionSelect = { id: true, codigo: true, descripcion: true, direccion: true }
const mantenedorSelect = { id: true, codigo: true, descripcion: true }

const includeDetalle = {
  // Productor (2026-12-08): lo muestra el encabezado de la carga asistida.
  ordenCompra: { select: { id: true, numero: true, estado: true, entidadProductor: { select: { id: true, descripcion: true } } } },
  // Instructivos de Embalaje seleccionados (modo PROCESO, 2026-09-01).
  instructivos: {
    select: { instructivo: { select: { id: true, numero: true, entidadProductor: { select: { id: true, descripcion: true } } } } },
  },
  planta: { select: entidadSelect },
  direccionPlanta: { select: direccionSelect },
  templateCarga: { select: mantenedorSelect },
  adjuntos: {
    where: { eliminadoEn: null },
    select: { id: true, nombre: true, mime: true, tamano: true, subidoEn: true, subidoPor: true },
    orderBy: { subidoEn: 'desc' as const },
  },
  // QA-RCV-002 (ronda 1): el frontend necesita saber si ya hay pallets
  // generados para bloquear edición/carga/eliminación en consignación, donde
  // el estado por sí solo (CARGADA) no lo distingue — ver puedeModificarse()
  // en recepciones.service.ts.
  _count: { select: { pallets: { where: { eliminadoEn: null } } } },
}

// Namespace de advisory lock distinto al de OrdenCompra (490236) y NotaVenta
// (490234) — evita colisiones de correlativo entre módulos.
const LOCK_NAMESPACE_RECEPCION = 490237

// Namespace de advisory lock distinto de LOCK_NAMESPACE_RECEPCION (490237,
// usado para el correlativo) — este serializa el PROCESAMIENTO de una misma
// Recepción (QA-RCV-003): sin esto, dos cargas concurrentes podían pasar
// ambas el pre-check de `tienePallets` (hecho fuera de esta transacción, en
// el service) antes de que cualquiera terminara de escribir, y duplicar
// pallets. IMPQ-RCV-001 (ronda 1): el mismo lock también serializa
// actualizar/eliminar la Recepción contra la generación de pallets — antes
// solo lo tomaba crearPalletsYValidar, y editar/eliminar podían pasar su
// propio pre-check (puedeModificarse, en el service) al mismo tiempo que una
// carga de Excel concurrente generaba stock.
const LOCK_NAMESPACE_RECEPCION_PROCESO = 490238

export async function listRecepciones(page: number, limit: number, plantaId?: number, origen?: string, estado?: string, temporadaId?: number, especieId?: number, q?: string) {
  const where = {
    eliminadoEn: null,
    // La cabecera X-Temporada-Id manda (2026-11-16, TEC-R1-001).
    ...filtroTemporadaActiva(temporadaId),
    ...(plantaId ? { plantaId } : {}),
    ...(origen ? { origen: origen as 'COMPRA' | 'PROCESO' } : {}),
    ...(estado ? { estado: estado as 'CARGADA' | 'VALIDADA' | 'RECHAZADA' } : {}),
    // Especie (2026-12-09): la de los documentos de referencia — líneas de la
    // OC (COMPRA) o detalle de los Instructivos (PROCESO).
    AND: [
      ...(especieId
        ? [{
            OR: [
              { ordenCompra: { lineas: { some: { eliminadoEn: null, especieId } } } },
              { instructivos: { some: { instructivo: { detalle: { some: { especieId } } } } } },
            ],
          }]
        : []),
      // Buscador (2026-12-09): N° de Recepción u OC, Planta o Productor
      // (de la OC o de los Instructivos) por código/nombre.
      ...(q
        ? [{
            OR: [
              { numero: contiene(q) },
              { planta: buscarEntidad(q) },
              { ordenCompra: { numero: contiene(q) } },
              { ordenCompra: { entidadProductor: buscarEntidad(q) } },
              { instructivos: { some: { instructivo: { entidadProductor: buscarEntidad(q) } } } },
            ],
          }]
        : []),
    ],
  }

  const [data, total] = await Promise.all([
    prisma.recepcion.findMany({
      where,
      include: {
        // Productor (2026-12-09): el de la OC o los de los Instructivos.
        // Especies (2026-12-09): de las líneas de la OC o del detalle de los Instructivos.
        ordenCompra: {
          select: {
            id: true,
            numero: true,
            entidadProductor: { select: { id: true, descripcion: true } },
            lineas: { where: { eliminadoEn: null }, select: { especie: { select: { id: true, descripcion: true } } } },
          },
        },
        instructivos: {
          select: {
            instructivo: {
              select: {
                id: true,
                entidadProductor: { select: { id: true, descripcion: true } },
                detalle: { select: { especie: { select: { id: true, descripcion: true } } } },
              },
            },
          },
        },
        planta: { select: entidadSelect },
        // QA-RCV-002: mismo motivo que includeDetalle — el listado también
        // debe poder bloquear el botón "Eliminar" por fila.
        _count: { select: { pallets: { where: { eliminadoEn: null } } } },
      },
      orderBy: { id: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.recepcion.count({ where }),
  ])

  return {
    data: data.map(({ ordenCompra, instructivos, ...r }) => {
      const especies = new Map<number, { id: number; descripcion: string }>()
      for (const l of ordenCompra?.lineas ?? []) especies.set(l.especie.id, l.especie)
      for (const i of instructivos) for (const d of i.instructivo.detalle) especies.set(d.especie.id, d.especie)
      return {
        ...r,
        ordenCompra: ordenCompra ? { id: ordenCompra.id, numero: ordenCompra.numero, entidadProductor: ordenCompra.entidadProductor } : null,
        instructivos: instructivos.map((i) => ({ instructivo: { id: i.instructivo.id, entidadProductor: i.instructivo.entidadProductor } })),
        especies: [...especies.values()].sort((a, b) => a.id - b.id),
      }
    }),
    total,
  }
}

export async function getRecepcionById(id: number) {
  return prisma.recepcion.findFirst({ where: { id, eliminadoEn: null }, include: includeDetalle })
}

export async function createRecepcion(data: RecepcionCreateInput & { temporadaId: number }, creadoPor: string) {
  const anio = new Date().getFullYear()
  const prefijo = `RC-${anio}-`
  const { ordenCompraId, esProceso, instructivoIds, ...resto } = data
  const instructivosUnicos = Array.from(new Set(instructivoIds ?? []))

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_RECEPCION}::int, ${anio}::int)`

    // FAS-OCIE-R1-001 (2026-12-01): un Instructivo que respalda una OC no se
    // recepciona como Proceso — revalidado bajo el lock por Instructivo.
    if (instructivosUnicos.length > 0) {
      await lockInstructivosVinculo(tx, instructivosUnicos)
      await revalidarInstructivosParaRecepcionProceso(tx, instructivosUnicos)
    }

    const total = await tx.recepcion.count({ where: { numero: { startsWith: prefijo } } })
    const numero = `${prefijo}${String(total + 1).padStart(4, '0')}`

    return tx.recepcion.create({
      data: {
        // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
        // este valor con la empresa activa del contexto — se declara aquí
        // solo para satisfacer el tipo requerido por Prisma.
        empresaId: getEmpresaIdActual()!,
        ...resto,
        ordenCompraId: ordenCompraId ?? null,
        // Con OC → COMPRA; sin OC → PROCESO (2026-10-01: ya no existe
        // CONSIGNACION). El service/schema garantiza que venga exactamente uno.
        origen: ordenCompraId ? 'COMPRA' : 'PROCESO',
        numero,
        creadoPor,
        instructivos: {
          create: instructivosUnicos.map((instructivoId) => ({ instructivoId, creadoPor })),
        },
      },
      include: includeDetalle,
    })
  })
}

// IMPQ-RCV-001 (ronda 1): el pre-check del service (puedeModificarse, hecho
// antes de llamar a esta función) no es atómico con la escritura — una carga
// de Excel concurrente puede generar pallets justo después de ese chequeo y
// antes de este update. Tomar el mismo lock que crearPalletsYValidar y
// releer estado/eliminadoEn/pallets ya bajo el lock sí lo es: si perdió la
// carrera contra una carga que generó stock, o la Recepción ya no existe
// (eliminada por otra operación), aborta antes de escribir.
async function relockYReleerModificable(tx: Prisma.TransactionClient, id: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_RECEPCION_PROCESO}::int, ${id}::int)`
  const fresca = await tx.recepcion.findFirst({
    where: { id, eliminadoEn: null },
    include: { _count: { select: { pallets: { where: { eliminadoEn: null } } } } },
  })
  if (!fresca) throw new ValidationError('La Recepción ya no existe — pudo haber sido eliminada por otra operación')
  if (!['CARGADA', 'RECHAZADA'].includes(fresca.estado) || fresca._count.pallets > 0) {
    throw new ValidationError('La Recepción ya fue procesada por otra operación y no puede modificarse')
  }
  return fresca
}

export async function updateRecepcion(id: number, data: RecepcionUpdateInput, actualizadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await relockYReleerModificable(tx, id)
    // temporadaId null no se persiste (columna NOT NULL; el service lo rechaza).
    const { temporadaId, ...resto } = data
    return tx.recepcion.update({
      where: { id },
      data: { ...resto, ...(temporadaId != null ? { temporadaId } : {}), actualizadoPor },
      include: includeDetalle,
    })
  })
}

// Planta/Dirección de una Recepción ya procesada (2026-11-19): dato de
// cabecera, corregible en cualquier estado mientras no esté eliminada.
export async function updatePlantaRecepcion(id: number, data: { plantaId: number; direccionPlantaId: number }, actualizadoPor: string) {
  return prisma.recepcion.update({
    where: { id, eliminadoEn: null },
    data: { ...data, actualizadoPor },
    include: includeDetalle,
  })
}

export async function softDeleteRecepcion(id: number, eliminadoPor: string) {
  return prisma.$transaction(async (tx) => {
    await relockYReleerModificable(tx, id)
    return tx.recepcion.update({
      where: { id },
      data: { eliminadoEn: new Date(), eliminadoPor },
    })
  })
}

// ─── Validación de referencias ────────────────────────────────────────────────

export async function getEntidadPlanta(id: number) {
  return prisma.entidad.findFirst({ where: { id, eliminadoEn: null }, select: { id: true, tipos: true, activo: true } })
}

export async function getDireccionDeEntidad(direccionId: number, entidadId: number) {
  return prisma.entidadDireccion.findFirst({ where: { id: direccionId, entidadId, eliminadoEn: null } })
}

export async function getOrdenCompra(id: number) {
  return prisma.ordenCompra.findFirst({
    where: { id, eliminadoEn: null },
    select: { id: true, estado: true, modalidad: true },
  })
}

// Instructivos de Embalaje elegidos (modo PROCESO, 2026-09-01) — valida
// existencia. Sin estado que filtrar (2026-09-02: el Instructivo ya no tiene
// veredicto, ver instructivo-embalaje).
export async function getInstructivosParaSeleccion(ids: number[]) {
  return prisma.instructivoEmbalaje.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    // Vinculado a una OC (2026-11-30): es respaldo de una compra, no de Proceso.
    select: { id: true, _count: { select: { ordenesCompra: true } } },
  })
}

// Ignora Recepciones eliminadas (soft delete) — una OC vuelve a estar
// disponible si su única Recepción previa fue eliminada (QAR-RCT-004). Se
// consulta aparte porque Prisma no filtra relaciones 1:1 dentro de `select`.
export async function getRecepcionActivaPorOrdenCompra(ordenCompraId: number) {
  return prisma.recepcion.findFirst({ where: { ordenCompraId, eliminadoEn: null }, select: { id: true } })
}

export async function getTemplateCarga(id: number) {
  return prisma.templateCarga.findFirst({ where: { id, eliminadoEn: null } })
}

// Con el mapeo de campos incluido — lo que necesita el lector de Excel
// (recepciones.excel.ts), a diferencia de getTemplateCarga() (solo valida
// existencia/estado al crear/editar la Recepción).
export async function getTemplateCargaParaLectura(id: number) {
  return prisma.templateCarga.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      // tipo (2026-12-20, FAS-MDE-004): el motor rechaza el template mixto
      // RECEPCION_DESPACHO si la empresa ya no despacha con datos de la Recepción.
      tipo: true,
      tieneCabecera: true,
      filaCabecera: true,
      filaPrimerRegistro: true,
      campos: { select: { campo: true, columna: true } },
    },
  })
}

// ─── Motor de validación de carga (compras.md §7) ─────────────────────────────
// Resolución de texto del Excel -> ID real. Match exacto (no `contains`),
// case-insensitive (decisión del usuario), contra `codigo` o `descripcion` —
// mismo patrón que `findMantenedorByCodigo` (config.repository.ts).

const insensible = { mode: 'insensitive' as const }

// Genera variantes singular/plural de un texto — el Excel puede traer
// "Manzanas" cuando el maestro tiene "Manzana" (o al revés). El español
// pluraliza agregando "s" (terminación en vocal) o "es" (terminación en
// consonante) en la enorme mayoría de nombres de fruta/variedad/calibre que
// aparecen acá; esto no es un singularizador general, solo cubre ese caso
// común sin arriesgar falsos positivos (sigue siendo match exacto contra
// cada variante, no `contains`).
function candidatosTexto(texto: string): string[] {
  const t = texto.trim()
  const candidatos = new Set([t])
  if (/es$/i.test(t)) candidatos.add(t.slice(0, -2)) // Limones -> Limon
  if (/s$/i.test(t)) candidatos.add(t.slice(0, -1)) // Manzanas -> Manzana
  if (!/s$/i.test(t)) {
    candidatos.add(`${t}s`) // Manzana -> Manzanas
    candidatos.add(`${t}es`) // Limon -> Limones
  }
  return [...candidatos]
}

function condicionesPorCampos(campos: readonly string[], texto: string) {
  return candidatosTexto(texto).flatMap((c) => campos.map((campo) => ({ [campo]: { equals: c, ...insensible } })))
}

// Rama OR para matchear por los CÓDIGOS ALTERNATIVOS del maestro (2026-10-14):
// acepta que el Excel traiga un código externo (cliente/proveedor) registrado en
// la lista `codigosEquivalentes` del maestro. Mismo criterio insensible/espacios
// que condicionesPorCampos, pero contra la relación hija.
// conSoftDelete: Especie/Variedad/Categoría/Calibre tienen soft delete en sus
// códigos (2026-12-14); ArticuloCodigoEquivalente aún no.
function condicionCodigosEquivalentes(texto: string, conSoftDelete = true) {
  return {
    codigosEquivalentes: {
      some: { ...(conSoftDelete ? { eliminadoEn: null } : {}), OR: candidatosTexto(texto).map((c) => ({ codigo: { equals: c, ...insensible } })) },
    },
  }
}

// El formato base guiado por OC precarga "código - nombre" para Productor
// (código CSG del Predio) y Packing (CSP de la Entidad), pero el match es SOLO
// por el código → se toma la parte ANTES de " - " (2026-10-14). Si no hay " - ",
// devuelve el texto completo (compat con Excel que trae solo el código).
function codigoAntesDeGuion(texto: string): string {
  const i = texto.indexOf(' - ')
  return (i >= 0 ? texto.slice(0, i) : texto).trim()
}

// PRECEDENCIA (QAS-CAMS-001): primero se resuelve por código/descripción
// (principal); solo si no hay match se cae a los códigos alternativos. Así, si
// un código principal coincide con el alias de otro registro, gana el principal
// (determinista). En la rama de alias, si hay MÁS de un candidato (dos registros
// comparten el mismo código alternativo), NO se elige arbitrariamente: se deja
// sin resolver (el motor reporta la fila como no encontrada) — nunca una
// asignación incorrecta silenciosa.
export async function findEspecieByTexto(texto: string) {
  const principal = await prisma.especie.findFirst({
    where: { eliminadoEn: null, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
  })
  if (principal) return principal
  const alias = await prisma.especie.findMany({ where: { eliminadoEn: null, ...condicionCodigosEquivalentes(texto) }, take: 2 })
  return alias.length === 1 ? alias[0] : null
}

export async function findVariedadByTexto(especieId: number, texto: string) {
  const principal = await prisma.variedad.findFirst({
    where: { especieId, eliminadoEn: null, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
  })
  if (principal) return principal
  const alias = await prisma.variedad.findMany({ where: { especieId, eliminadoEn: null, ...condicionCodigosEquivalentes(texto) }, take: 2 })
  return alias.length === 1 ? alias[0] : null
}

export async function findCategoriaByTexto(especieId: number, texto: string) {
  const principal = await prisma.categoria.findFirst({
    where: { especieId, eliminadoEn: null, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
  })
  if (principal) return principal
  const alias = await prisma.categoria.findMany({ where: { especieId, eliminadoEn: null, ...condicionCodigosEquivalentes(texto) }, take: 2 })
  return alias.length === 1 ? alias[0] : null
}

export async function findCalibreByTexto(especieId: number, texto: string) {
  const principal = await prisma.calibre.findFirst({
    where: { especieId, eliminadoEn: null, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
  })
  if (principal) return principal
  const alias = await prisma.calibre.findMany({ where: { especieId, eliminadoEn: null, ...condicionCodigosEquivalentes(texto) }, take: 2 })
  return alias.length === 1 ? alias[0] : null
}

export async function findArticuloByTexto(texto: string) {
  // etiquetaId (principal) + etiquetasAdicionales = conjunto de etiquetas
  // permitidas del embalaje (2026-10-12) — el motor valida la etiqueta de la
  // fila contra este conjunto.
  const incluir = { etiquetasAdicionales: { select: { etiquetaId: true } } }
  const principal = await prisma.articulo.findFirst({
    where: { tipo: 'EMBALAJE', activo: true, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
    include: incluir,
  })
  if (principal) return principal
  const alias = await prisma.articulo.findMany({
    where: { tipo: 'EMBALAJE', activo: true, ...condicionCodigosEquivalentes(texto, false) },
    include: incluir,
    take: 2,
  })
  return alias.length === 1 ? alias[0] : null
}

// Nota de Calidad / Condición (compras.md §4.8, 2026-09-02) — opcionales,
// solo se resuelven si la celda trae texto (ver recepciones.motor.ts).
// `bloqueado: false` — una nota bloqueada no es asignable a una carga nueva
// (QAS-PCN-001); si el Excel referencia su código, se trata igual que un
// código inexistente.
export async function findNotaCalidadByTexto(texto: string) {
  return prisma.notaCalidad.findFirst({
    where: { eliminadoEn: null, bloqueado: false, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
  })
}

export async function findNotaCondicionByTexto(texto: string) {
  return prisma.notaCondicion.findFirst({
    where: { eliminadoEn: null, bloqueado: false, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
  })
}

// El Packing List real trae en la columna "Productor" el código CSG del
// Predio (ej. "114802"), no el código/nombre de la Entidad productor — se
// busca primero por ahí. Si no hay match (predio sin CSG cargado, o el
// Excel excepcionalmente trae el código de la Entidad), se cae al match
// directo contra la Entidad como antes.
export async function findProductorByTexto(texto: string, productoresPreferidos: number[] = []) {
  return (await findProductorYPredioByTexto(texto, productoresPreferidos))?.productor ?? null
}

// Igual que findProductorByTexto, pero conserva el Predio cuando el match fue
// por código CSG (2026-11-13) — la Recepción lo guarda por línea de pallet.
// `predio` es null si el texto matcheó directo contra la Entidad.
//
// CSG compartido entre productores (2026-11-19, RC-2026-0033): un mismo
// código CSG puede estar en Predios de distintos productores. Ya NO se toma
// el primero que aparezca: si alguno pertenece a `productoresPreferidos` (el
// productor de la OC / de los Instructivos / del pallet), gana ese; si aun así
// quedan varios productores posibles, el resultado es AMBIGUO (`productor`
// null + `ambiguos` con sus nombres) y el llamador lo reporta como error —
// nunca una asignación silenciosa al productor equivocado.
export async function findProductorYPredioByTexto(texto: string, productoresPreferidos: number[] = []) {
  // "código CSG - Nombre CSG" (formato base) o solo el código CSG (Packing List
  // real) → se matchea por el código CSG (parte antes de " - ").
  const codigoCsg = codigoAntesDeGuion(texto)
  const predios = await prisma.predio.findMany({
    where: {
      eliminadoEn: null,
      codigoCsg: { equals: codigoCsg, ...insensible },
      entidad: { eliminadoEn: null, activo: true, tipos: { has: 'PRODUCTOR' } },
    },
    include: { entidad: true },
    orderBy: { id: 'asc' },
  })
  if (predios.length > 0) {
    const deLosPreferidos = predios.filter((p) => productoresPreferidos.includes(p.entidadId))
    const candidatos = deLosPreferidos.length > 0 ? deLosPreferidos : predios
    const productores = new Map(candidatos.map((p) => [p.entidadId, p.entidad.descripcion]))
    if (productores.size > 1) {
      return { productor: null, predio: null, ambiguos: [...productores.values()] }
    }
    const { entidad, ...resto } = candidatos[0]!
    return { productor: entidad, predio: resto, ambiguos: [] as string[] }
  }

  const productor = await prisma.entidad.findFirst({
    where: {
      eliminadoEn: null,
      activo: true,
      tipos: { has: 'PRODUCTOR' },
      OR: condicionesPorCampos(['codigo', 'descripcion', 'razonSocial'], texto.trim()),
    },
  })
  return productor ? { productor, predio: null, ambiguos: [] as string[] } : null
}

// Productores "esperados" de una Recepción (2026-11-19): el de su OC (modo
// COMPRA) o los de sus Instructivos (modo PROCESO). Desempatan un CSG
// compartido entre productores en findProductorYPredioByTexto.
export async function productoresEsperadosRecepcion(ordenCompraId: number | null, instructivoIds: number[]): Promise<number[]> {
  if (ordenCompraId != null) {
    const oc = await prisma.ordenCompra.findFirst({ where: { id: ordenCompraId }, select: { entidadProductorId: true } })
    return oc ? [oc.entidadProductorId] : []
  }
  if (instructivoIds.length === 0) return []
  const ins = await prisma.instructivoEmbalaje.findMany({ where: { id: { in: instructivoIds } }, select: { entidadProductorId: true } })
  return [...new Set(ins.map((i) => i.entidadProductorId))]
}

// Etiqueta y Packing (compras.md §4.6, 2026-09-21) — obligatorios por línea.
// Mismo criterio que findNotaCalidadByTexto (bloqueado:false = no asignable
// a una carga nueva) y findProductorByTexto (Entidad por tipo + texto).
export async function findEtiquetaByTexto(texto: string) {
  return prisma.etiqueta.findFirst({
    where: { eliminadoEn: null, bloqueado: false, OR: condicionesPorCampos(['codigo', 'descripcion'], texto) },
  })
}

// Resolución del Packing de una línea de carga (2026-12-18, FAS-PVC-QA-R2-001):
// el formato base precarga "CSP - Nombre" → match por CSP (parte antes de
// " - ") y por código/descripción/razón social, sin elegir al azar entre varios.
// `idsPermitidos`: packings asociados al Productor (undefined = cualquiera activo).
// Si el texto coincide con más de un packing (p. ej. CSP repetido), se prefiere
// el de CÓDIGO exacto; si aún quedan varios, se devuelven como ambiguos y la
// fila da error. Aplica siempre (con o sin packings asociados al productor).
export async function resolverPackingPorTexto(texto: string, idsPermitidos?: number[]) {
  const base = {
    eliminadoEn: null,
    activo: true,
    tipos: { has: 'PACKING' as const },
    ...(idsPermitidos ? { id: { in: idsPermitidos } } : {}),
  }
  const select = { id: true, codigo: true, descripcion: true } as const
  // 1) Código exacto primero, en consulta propia (FAS-PVC-QA-R4-001): el
  // desempate no depende del límite de candidatos de abajo.
  const porCodigo = await prisma.entidad.findMany({
    where: { ...base, codigo: { equals: texto.trim(), ...insensible } },
    select,
    orderBy: { id: 'asc' },
    take: 2,
  })
  if (porCodigo.length === 1) return { packing: porCodigo[0], ambiguos: [] as string[] }
  // 2) Resto de coincidencias. El límite solo acota la lista del mensaje.
  const csp = codigoAntesDeGuion(texto)
  const candidatos = await prisma.entidad.findMany({
    where: {
      ...base,
      OR: [
        ...condicionesPorCampos(['codigo', 'descripcion', 'razonSocial'], texto),
        { csp: { equals: csp, ...insensible } },
      ],
    },
    select,
    orderBy: { id: 'asc' },
    take: 10,
  })
  if (candidatos.length <= 1) return { packing: candidatos[0] ?? null, ambiguos: [] as string[] }
  return { packing: null, ambiguos: candidatos.map((c) => `${c.codigo} - ${c.descripcion}`) }
}

// Packings asociados (vigentes y activos) de cada Productor (2026-12-18): la
// carga de stock limita el Packing de una línea a los de su Productor; un
// Productor sin asociaciones no aparece en el mapa (acepta cualquiera).
export async function getPackingsAsociadosPorProductor(productorIds: number[]) {
  const mapa = new Map<number, { id: number; nombre: string }[]>()
  if (productorIds.length === 0) return mapa
  const filas = await prisma.productorPacking.findMany({
    where: {
      productorId: { in: productorIds },
      eliminadoEn: null,
      packing: { eliminadoEn: null, activo: true, tipos: { has: 'PACKING' } },
    },
    select: { productorId: true, packing: { select: { id: true, descripcion: true, csp: true } } },
    orderBy: { id: 'asc' },
  })
  for (const f of filas) {
    const lista = mapa.get(f.productorId) ?? []
    lista.push({ id: f.packing.id, nombre: f.packing.csp ? `${f.packing.csp} - ${f.packing.descripcion}` : f.packing.descripcion })
    mapa.set(f.productorId, lista)
  }
  return mapa
}

// OC con lineas + calibres, para el motor de comparación §7.2. Distinta de
// getOrdenCompra() (usada solo para validar estado al crear la Recepción).
export async function getOrdenCompraConLineas(id: number) {
  return prisma.ordenCompra.findFirst({
    where: { id, eliminadoEn: null },
    include: {
      lineas: {
        where: { eliminadoEn: null },
        include: { calibres: { select: { calibreId: true } } },
      },
    },
  })
}

// OC con las DESCRIPCIONES de cada campo (no solo IDs) para guiar la descarga
// del formato base (2026-10-14): precargar valores únicos y restringir los
// multivalor por dropdown. El texto debe calzar con lo que el cargador matchea
// (findXByTexto acepta código o descripción; productor acepta descripción).
export async function getOrdenCompraParaFormatoBase(id: number) {
  return prisma.ordenCompra.findFirst({
    where: { id, eliminadoEn: null },
    select: {
      // Productor: sus Predios dan "código CSG - Nombre CSG" para la columna
      // Productor (2026-10-14); el match de carga es por el código CSG.
      entidadProductor: {
        select: {
          id: true,
          descripcion: true,
          predios: { where: { eliminadoEn: null }, select: { codigoCsg: true, nombreCsg: true } },
        },
      },
      lineas: {
        where: { eliminadoEn: null },
        select: {
          especie: { select: { descripcion: true } },
          variedad: { select: { descripcion: true } },
          categoria: { select: { descripcion: true } },
          // Artículo por CÓDIGO (2026-10-14).
          articulo: {
            select: {
              codigo: true,
              etiqueta: { select: { descripcion: true } },
              etiquetasAdicionales: { select: { etiqueta: { select: { descripcion: true } } } },
            },
          },
          // Etiqueta de la línea (2026-10-15): valor único conocido → precarga y
          // valida la columna Etiqueta del formato base (en vez del set del
          // artículo). Null en OCs históricas → se usa el set del artículo.
          etiqueta: { select: { descripcion: true } },
          calibres: { select: { calibre: { select: { descripcion: true } } } },
        },
      },
    },
  })
}

// Planta de la Recepción (2026-10-14): si también es PACKING, el formato base
// precarga su "CSP - Nombre" en la columna Packing.
export async function getPlantaParaFormatoBase(plantaId: number) {
  // Debe ser una PLANTA activa (FBOC-R1-002). El service además exige que sea
  // también PACKING y tenga CSP para precargar la columna Packing.
  return prisma.entidad.findFirst({
    where: { id: plantaId, eliminadoEn: null, activo: true, tipos: { has: 'PLANTA' } },
    select: { descripcion: true, razonSocial: true, csp: true, tipos: true },
  })
}

// Packings activos (2026-12-15): alimentan el dropdown de la columna Packing del
// formato base. Rótulo "CSP - Nombre" (lo que matchea resolverPackingPorTexto por
// CSP); sin CSP, solo el nombre (matchea por descripción/razón social).
// Packings del Productor (2026-12-17): si el Productor de la OC tiene packings
// asociados, el dropdown se acota a ellos; si no tiene, se ofrecen todos.
export async function getPackingsParaFormatoBase(productorId?: number | null) {
  const asociados = productorId != null
    ? (await prisma.productorPacking.findMany({
        where: { productorId, eliminadoEn: null, packing: { eliminadoEn: null, activo: true, tipos: { has: 'PACKING' } } },
        select: { packingId: true },
      })).map((a) => a.packingId)
    : []
  const packings = await prisma.entidad.findMany({
    where: {
      eliminadoEn: null,
      activo: true,
      tipos: { has: 'PACKING' },
      ...(asociados.length > 0 ? { id: { in: asociados } } : {}),
    },
    select: { descripcion: true, razonSocial: true, csp: true },
  })
  const rotulos = packings.map((p) => {
    const nombre = p.descripcion || p.razonSocial
    return p.csp ? `${p.csp} - ${nombre}` : nombre
  })
  const opciones = [...new Set(rotulos.filter((r): r is string => !!r?.trim()))].sort((a, b) => a.localeCompare(b))
  return { opciones, acotado: asociados.length > 0 }
}

// Notas de Calidad/Condición activas (2026-10-14): alimentan los dropdowns del
// formato base (validadas contra la lista del maestro).
export async function getNotasParaFormatoBase() {
  const [calidad, condicion] = await Promise.all([
    prisma.notaCalidad.findMany({ where: { eliminadoEn: null, bloqueado: false }, select: { descripcion: true }, orderBy: { descripcion: 'asc' } }),
    prisma.notaCondicion.findMany({ where: { eliminadoEn: null, bloqueado: false }, select: { descripcion: true }, orderBy: { descripcion: 'asc' } }),
  ])
  return { calidad: calidad.map((n) => n.descripcion), condicion: condicion.map((n) => n.descripcion) }
}

const detalleParaComparar = {
  especieId: true,
  variedadId: true,
  categoriaId: true,
  articuloId: true,
  calibres: { select: { calibreId: true } },
} as const

// Detalle combinado (todas las líneas, de todos los Instructivos
// seleccionados) para el motor de comparación en modo PROCESO (compras.md
// §7, equivalente a getOrdenCompraConLineas en modo OC) — 2026-09-02, ya no
// hay folio, se compara directo contra el/los Instructivo(s).
export async function getDetalleInstructivos(instructivoIds: number[]): Promise<LineaInstructivoParaComparar[]> {
  const instructivos = await prisma.instructivoEmbalaje.findMany({
    where: { id: { in: instructivoIds }, eliminadoEn: null },
    select: { detalle: { select: detalleParaComparar } },
  })
  return instructivos.flatMap((i) => i.detalle)
}

async function getDetalleInstructivosTx(tx: Prisma.TransactionClient, instructivoIds: number[]): Promise<LineaInstructivoParaComparar[]> {
  const instructivos = await tx.instructivoEmbalaje.findMany({
    where: { id: { in: instructivoIds }, eliminadoEn: null },
    select: { detalle: { select: detalleParaComparar } },
  })
  return instructivos.flatMap((i) => i.detalle)
}

// Crea los Pallet/PalletLinea a partir de los grupos ya resueltos — todo en
// una transacción (todo o nada, compras.md §7.3: "Todo cuadra -> se cargan
// los pallets a Stock"). El estado final depende del modo (§8): modo OC pasa
// a VALIDADA (y la OC pasa a RECEPCIONADA, QA-RCV-001 — compras.md §6.2/§8:
// la OC es editable hasta recepcionar); consignación se queda en CARGADA (no
// existe transición propia para ese modo, aunque ya tenga pallets).
//
// `filas` (además de `pallets`, ya agrupados) viaja para poder re-hacer la
// comparación contra la OC (recepciones.comparacion.ts) DENTRO de esta
// transacción, con una lectura fresca de sus líneas bajo lock — QA-RCV-007:
// la comparación optimista del motor (recepciones.motor.ts) corre antes de
// esta transacción, así que por sí sola no protege contra una edición
// concurrente de la OC entre ese chequeo y la creación de pallets.
export async function crearPalletsYValidar(
  recepcionId: number,
  origen: 'COMPRA' | 'PROCESO',
  ordenCompraId: number | null,
  instructivoIds: number[],
  templateCargaIdUsado: number | null,
  filas: FilaParaComparar[],
  pallets: Array<{
    numeroPallet: string
    productorId: number
    notaCalidadId: number | null
    notaCondicionId: number | null
    completo: boolean
    // Datos de despacho por pallet (2026-12-20, modo de despacho RECEPCION):
    // solo vienen con el template mixto; ausentes = no se declararon.
    numeroGuiaDespacho?: string
    emisorGuiaId?: number
    termografo?: string
    temperatura?: number
    lineas: Array<{
      especieId: number
      variedadId: number
      categoriaId: number
      articuloId: number
      calibreId: number
      cajas: number
      fechaEmbalaje: Date
      etiquetaId: number
      packingId: number
      predioId: number | null
    }>
  }>,
  opciones: { aceptarAdvertencias: boolean; userId: string },
) {
  // COMPRA valida contra la OC y PROCESO contra los folios/Instructivos: ambos
  // quedan VALIDADA al generar pallets (ya no existe CONSIGNACION).
  const estadoFinal = 'VALIDADA' as const
  return prisma.$transaction(async (tx) => {
    // Lock + re-chequeo DENTRO de la transacción (QA-RCV-003): el pre-check
    // del service (estado/tienePallets) no es atómico con esta escritura —
    // esto sí lo es. Si otra carga concurrente ganó la carrera y ya generó
    // pallets, se aborta sin duplicar (todo-o-nada también aplica acá).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_RECEPCION_PROCESO}::int, ${recepcionId}::int)`
    // Solo pallets vigentes (2026-11-11): una Recepción reabierta conserva sus
    // pallets eliminados como historial y debe poder recargarse.
    const yaTienePallets = await tx.pallet.count({ where: { recepcionId, eliminadoEn: null } })
    if (yaTienePallets > 0) {
      throw new ValidationError('La Recepción ya fue procesada por otra carga concurrente')
    }
    // IMPQ-RCV-001 (ronda 1): mismo lock que ahora comparten
    // updateRecepcion/softDeleteRecepcion (relockYReleerModificable) — si un
    // PATCH/DELETE concurrente ganó la carrera y ya editó la cabecera o
    // eliminó la Recepción antes de que esta carga tomara el lock, aborta en
    // vez de generar pallets sobre datos obsoletos o una Recepción borrada.
    const recepcionFresca = await tx.recepcion.findFirst({ where: { id: recepcionId, eliminadoEn: null } })
    if (!recepcionFresca) throw new ValidationError('La Recepción ya no existe — pudo haber sido eliminada por otra operación')
    if (!['CARGADA', 'RECHAZADA'].includes(recepcionFresca.estado)) {
      throw new ValidationError('La Recepción ya no está en un estado que admita procesar una nueva carga')
    }
    // IMPQ-RCV-001 (ronda 2): el Excel ya se mapeó (Etapa 1, fuera del lock)
    // con el template leído al inicio de subirAdjunto(). Si un PATCH
    // concurrente cambió el template de la Recepción antes de este lock, esa
    // lectura quedó obsoleta — crear pallets igual dejaría la Recepción
    // persistida con un template distinto al que realmente se usó para leer
    // el archivo, sin trazabilidad. Se aborta y se pide reintentar la carga.
    if (recepcionFresca.templateCargaId !== templateCargaIdUsado) {
      throw new ValidationError('El Template de Carga de la Recepción cambió mientras se procesaba el Excel — vuelve a intentar la carga')
    }

    // QA-RCV-007: mismo lock que toman las mutaciones de OC en
    // ordenes-compra.repository.ts (LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO) —
    // serializa esta carga contra cualquier edición/eliminación de línea o
    // de cabecera concurrente sobre la misma OC. Con el lock tomado, se
    // relee la OC (no se reutiliza lo que el motor leyó antes de la
    // transacción) y se recompara desde cero.
    // Advertencias (de cantidad en COMPRA, o de Instructivo en PROCESO) aceptadas
    // por el usuario — se auditan en la Recepción al final (2026-10-26: se unifica
    // la auditoría de ambos orígenes en esta variable).
    let advertenciasAceptadasDetalle: string[] = []
    if (origen === 'COMPRA' && ordenCompraId != null) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_ORDEN_COMPRA_PROCESO}::int, ${ordenCompraId}::int)`
      // eliminadoEn: null — QA-RCV-007 (ronda 4): sin este filtro, una OC
      // borrada (soft delete) justo antes de tomar este lock igual se
      // consideraba válida si conservaba estado EMITIDA.
      const ocFresca = await tx.ordenCompra.findFirst({
        where: { id: ordenCompraId, eliminadoEn: null },
        include: { lineas: { where: { eliminadoEn: null }, include: { calibres: { select: { calibreId: true } } } } },
      })
      if (!ocFresca) throw new ValidationError('La Orden de Compra de esta Recepción ya no existe')
      if (ocFresca.estado !== 'EMITIDA') {
        throw new ValidationError('La Orden de Compra ya no está en estado Emitida — no se pudo recepcionar')
      }
      const { advertencias, errores } = compararLineasOcConExcel(ocFresca.lineas, filas, await obtenerReglasCalce())
      // Estructurales (calibre/fruta no en la OC) → siempre bloquean.
      if (errores.length > 0) {
        throw new ValidationError('No coincide la OC con la carga', { diferencias: errores })
      }
      // Cantidades distintas → advertencia aceptable (2026-10-26): se recepciona
      // igual si el usuario las aceptó; si no, se devuelven para que las confirme.
      if (advertencias.length > 0 && !opciones.aceptarAdvertencias) {
        throw new ValidationError('La carga tiene diferencias de cantidad con la Orden de Compra', { advertencias })
      }
      advertenciasAceptadasDetalle = advertencias
    }

    // Etapa 3 (2026-09-02): re-chequeo bajo lock, mismo motivo que el bloque
    // OC de arriba — el chequeo optimista del motor corrió antes de esta
    // transacción y el detalle de los Instructivos pudo haber cambiado
    // mientras tanto. Sin folio no hay recurso escaso que reclamar
    // atómicamente (a diferencia de la versión anterior) — la única defensa
    // necesaria es releer el detalle fresco y decidir si las advertencias ya
    // fueron aceptadas.
    if (origen === 'PROCESO') {
      const detalle = await getDetalleInstructivosTx(tx, instructivoIds)
      const filasParaComparar: FilaInstructivoParaComparar[] = pallets.flatMap((p) =>
        p.lineas.map((l) => ({
          numeroPallet: p.numeroPallet,
          especieId: l.especieId,
          variedadId: l.variedadId,
          categoriaId: l.categoriaId,
          articuloId: l.articuloId,
          calibreId: l.calibreId,
        })),
      )
      advertenciasAceptadasDetalle = compararInstructivoConExcel(detalle, filasParaComparar, await obtenerReglasCalce())
      if (advertenciasAceptadasDetalle.length > 0 && !opciones.aceptarAdvertencias) {
        throw new ValidationError('La carga no coincide con los Instructivos de Embalaje seleccionados', {
          advertencias: advertenciasAceptadasDetalle,
        })
      }
    }

    for (const p of pallets) {
      await tx.pallet.create({
        data: {
          // empresaId: la extensión de tenancy (prisma-tenancy.ts) sobrescribe
          // este valor con la empresa activa del contexto — se declara aquí
          // solo para satisfacer el tipo requerido por Prisma (mismo patrón
          // que createRecepcion() más arriba en este archivo).
          empresaId: getEmpresaIdActual()!,
          // Temporada de la Recepción (2026-11-16): el pallet la copia.
          temporadaId: recepcionFresca.temporadaId,
          recepcionId,
          numeroPallet: p.numeroPallet,
          origen,
          productorId: p.productorId,
          notaCalidadId: p.notaCalidadId,
          notaCondicionId: p.notaCondicionId,
          completo: p.completo,
          ...(p.numeroGuiaDespacho !== undefined ? { numeroGuiaDespacho: p.numeroGuiaDespacho } : {}),
          ...(p.emisorGuiaId !== undefined ? { emisorGuiaId: p.emisorGuiaId } : {}),
          ...(p.termografo !== undefined ? { termografo: p.termografo } : {}),
          ...(p.temperatura !== undefined ? { temperatura: p.temperatura } : {}),
          lineas: { create: p.lineas },
        },
      })
    }

    const recepcionActualizada = await tx.recepcion.update({
      where: { id: recepcionId },
      data: {
        estado: estadoFinal,
        // Auditoría (2026-09-02; unificada COMPRA/PROCESO 2026-10-26): solo se
        // marca si de verdad hubo advertencias y el usuario las aceptó — las
        // diferencias de cantidad aceptadas en COMPRA o las de Instructivo en
        // PROCESO. Una carga limpia (sin diferencias) no toca estos campos.
        ...(advertenciasAceptadasDetalle.length > 0
          ? {
              advertenciasAceptadas: true,
              advertenciasDetalle: advertenciasAceptadasDetalle,
              advertenciasAceptadasEn: new Date(),
              advertenciasAceptadasPor: opciones.userId,
            }
          : {}),
      },
      include: includeDetalle,
    })

    // QA-RCV-001: la Recepción validada (modo OC) deja firme la OC — pasa a
    // RECEPCIONADA. Ya se confirmó EMITIDA/eliminadoEn:null arriba bajo el
    // mismo lock, pero la transición igual se condiciona por las tres
    // columnas (defensa en profundidad, QA-RCV-007 ronda 4) y aborta toda la
    // transacción si no afecta exactamente una fila.
    if (origen === 'COMPRA' && ordenCompraId != null) {
      const res = await tx.ordenCompra.updateMany({
        where: { id: ordenCompraId, estado: 'EMITIDA', eliminadoEn: null },
        data: { estado: 'RECEPCIONADA' },
      })
      if (res.count !== 1) {
        throw new ValidationError('La Orden de Compra ya no está en estado Emitida — no se pudo recepcionar')
      }
    }

    return recepcionActualizada
  })
}

export async function tienePallets(recepcionId: number) {
  const count = await prisma.pallet.count({ where: { recepcionId, eliminadoEn: null } })
  return count > 0
}

// updateMany (no update) a propósito: si esta carga perdió la carrera de
// concurrencia (QA-RCV-003) contra otra que sí generó stock, no debe
// pisarse con RECHAZADA. `estado: { not: 'VALIDADA' }` cubre el modo OC,
// pero consignación se queda en CARGADA aunque haya generado pallets
// (compras.md §8) — por eso `pallets: { none: {} }` es la condición
// realmente universal para ambos modos (QA-RCV-005, ronda 2: el primer fix
// solo cubría VALIDADA y dejaba marcar RECHAZADA una consignación exitosa).
export async function marcarRechazada(recepcionId: number) {
  return prisma.recepcion.updateMany({
    where: { id: recepcionId, estado: { not: 'VALIDADA' }, pallets: { none: { eliminadoEn: null } } },
    data: { estado: 'RECHAZADA' },
  })
}

// ─── Adjuntos ──────────────────────────────────────────────────────────────

export async function createAdjunto(
  recepcionId: number,
  meta: { nombre: string; mime: string; tamano: number },
  datos: Buffer,
  subidoPor: string,
) {
  return prisma.recepcionAdjunto.create({
    data: { recepcionId, ...meta, subidoPor, contenido: { create: { datos } } },
    select: { id: true, nombre: true, mime: true, tamano: true, subidoEn: true, subidoPor: true },
  })
}

// Carga asistida: el Excel generado de una sesión se guarda una sola vez.
export async function findAdjuntoVigentePorNombre(recepcionId: number, nombre: string) {
  return prisma.recepcionAdjunto.findFirst({
    where: { recepcionId, nombre, eliminadoEn: null },
    select: { id: true, nombre: true, mime: true, tamano: true, subidoEn: true, subidoPor: true },
    orderBy: { id: 'asc' },
  })
}

export async function getAdjuntoMeta(recepcionId: number, adjuntoId: number) {
  return prisma.recepcionAdjunto.findFirst({ where: { id: adjuntoId, recepcionId, eliminadoEn: null } })
}

export async function getAdjuntoContenido(adjuntoId: number) {
  return prisma.recepcionAdjuntoContenido.findUnique({ where: { adjuntoId } })
}

export async function deleteAdjunto(adjuntoId: number, eliminadoPor: string) {
  return prisma.recepcionAdjunto.update({ where: { id: adjuntoId }, data: { eliminadoEn: new Date(), eliminadoPor } })
}

// ─── Eliminar / reabrir una Recepción validada sin fruta comprometida ───────
// (2026-11-11, decisión del usuario: "una recepción con fruta no comprometida
// se debe poder eliminar o modificar"). Fruta comprometida = algún pallet de la
// Recepción (vigente o eliminado) asociado a un Embarque o a un Reclamo.

export interface PalletComprometido {
  numeroPallet: string
  motivo: string
}

async function palletsComprometidos(tx: Prisma.TransactionClient, recepcionId: number): Promise<PalletComprometido[]> {
  // Lock de las filas de pallets: una reserva concurrente en un Embarque
  // (UPDATE pallets SET embarqueId) queda serializada con esta operación.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM pallets WHERE "recepcionId" = ${recepcionId} FOR UPDATE`)
  const pallets = await tx.pallet.findMany({
    where: {
      recepcionId,
      OR: [{ embarqueId: { not: null } }, { lineas: { some: { reclamoLineas: { some: {} } } } }],
    },
    select: {
      numeroPallet: true,
      embarque: { select: { numeroInstructivo: true } },
      lineas: { select: { reclamoLineas: { select: { id: true }, take: 1 } } },
    },
    take: 10,
  })
  return pallets.map((p) => ({
    numeroPallet: p.numeroPallet,
    motivo: p.embarque ? `asociado al Embarque ${p.embarque.numeroInstructivo}` : 'asociado a un Reclamo',
  }))
}

export async function liberarRecepcion(id: number, modo: 'ELIMINAR' | 'REABRIR', userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE_RECEPCION_PROCESO}::int, ${id}::int)`
    const recepcion = await tx.recepcion.findFirst({
      where: { id, eliminadoEn: null },
      select: { id: true, estado: true, origen: true, ordenCompraId: true },
    })
    if (!recepcion) throw new ValidationError('La Recepción ya no existe — pudo haber sido eliminada por otra operación')
    if (modo === 'REABRIR' && recepcion.estado !== 'VALIDADA') {
      throw new ValidationError('Solo se puede reabrir una Recepción validada')
    }

    const comprometidos = await palletsComprometidos(tx, id)
    if (comprometidos.length > 0) {
      const detalle = comprometidos.map((c) => `pallet ${c.numeroPallet} ${c.motivo}`).join('; ')
      throw new ValidationError(
        `La Recepción tiene fruta comprometida y no puede ${modo === 'ELIMINAR' ? 'eliminarse' : 'reabrirse'}: ${detalle}`,
      )
    }

    const ahora = new Date()
    // Pallets aún vigentes en Stock → eliminados (borrado lógico).
    await tx.pallet.updateMany({ where: { recepcionId: id, eliminadoEn: null }, data: { eliminadoEn: ahora, eliminadoPor: userId } })

    // La OC vuelve a EMITIDA para poder recepcionarla de nuevo.
    if (recepcion.ordenCompraId != null) {
      await tx.ordenCompra.updateMany({
        where: { id: recepcion.ordenCompraId, estado: 'RECEPCIONADA', eliminadoEn: null },
        data: { estado: 'EMITIDA' },
      })
    }

    if (modo === 'ELIMINAR') {
      await tx.recepcion.update({ where: { id }, data: { eliminadoEn: ahora, eliminadoPor: userId } })
      return null
    }
    return tx.recepcion.update({
      where: { id },
      data: {
        estado: 'CARGADA',
        advertenciasAceptadas: false,
        advertenciasDetalle: Prisma.DbNull,
        advertenciasAceptadasEn: null,
        advertenciasAceptadasPor: null,
      },
      include: includeDetalle,
    })
  })
}

// Emisores de la Guía válidos en una Recepción con datos de despacho
// (2026-12-20, modo RECEPCION): los productores esperados (OC o Instructivos)
// y la Planta de la Recepción.
export async function getEntidadesEmisorRecepcion(recepcionId: number, productorIds: number[]) {
  const recepcion = await prisma.recepcion.findFirst({ where: { id: recepcionId }, select: { plantaId: true } })
  const ids = [...new Set([...productorIds, ...(recepcion?.plantaId != null ? [recepcion.plantaId] : [])])]
  if (ids.length === 0) return []
  const entidades = await prisma.entidad.findMany({
    where: { id: { in: ids }, eliminadoEn: null },
    select: { id: true, codigo: true, descripcion: true, razonSocial: true },
  })
  return entidades.map((e) => ({ ...e, razonSocial: e.razonSocial ?? '' }))
}

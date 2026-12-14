import { prisma } from '../../../lib/prisma.js'
import type { MaestroExterno } from './maestros-externo.schema.js'

// Consultas de maestros para la API Externa (Docs/api-externa.md §4.1). Los
// maestros por empresa quedan acotados a la empresa de la API key por la
// extensión de tenencia (prisma-tenancy.ts); Pais/Puerto/Moneda/TipoEmbarque
// son globales. Solo registros vigentes (no eliminados ni bloqueados/inactivos).

interface DefinicionMaestro {
  modelo: string
  where: Record<string, unknown>
  select: Record<string, unknown>
  porEspecie?: boolean
  mapear?: (row: Record<string, unknown>) => Record<string, unknown>
}

const BASE = { id: true, codigo: true, descripcion: true, descripcionExtranjera: true }
const VIGENTE = { eliminadoEn: null, bloqueado: false }
const ENTIDAD_SELECT = { id: true, codigo: true, descripcion: true, descripcionExtranjera: true, razonSocial: true, identificador: true }
const entidadVigente = (tipos: string[]) => ({ eliminadoEn: null, activo: true, tipos: { hasSome: tipos } })
// Pedido DataNorm (2026-12-14), en la MISMA consulta del maestro (sin N+1):
// - codigosEquivalentes: string[] con los códigos alternativos vigentes de
//   especies/variedades/categorías/calibres/embalajes (1.M3; mismo criterio que
//   condicionCodigosEquivalentes del motor de Recepción). ArticuloCodigoEquivalente
//   aún no tiene soft delete → sin filtro.
// - embalajes.cajasPorPallet: number[] con las cantidades distintas de
//   CajasPorPallet vigentes del artículo, de todos los tipos de pallet, asc (1.R8).
const CODIGOS_EQ_SELECT = { select: { codigo: true }, orderBy: { id: 'asc' as const } }
const CODIGOS_EQ = { codigosEquivalentes: { where: { eliminadoEn: null }, ...CODIGOS_EQ_SELECT } }
// Límites de DataNorm (fuera de ellos ignora la propiedad del registro): hasta
// 100 valores; códigos de 1 a 100 caracteres. Sin repetidos.
const MAX_VALORES_DATANORM = 100
const aCodigos = (v: unknown) =>
  [...new Set((v as { codigo: string }[]).map((c) => c.codigo).filter((c) => c.length >= 1 && c.length <= 100))].slice(0, MAX_VALORES_DATANORM)
const conCodigos = ({ codigosEquivalentes, ...resto }: Record<string, unknown>) => ({ ...resto, codigosEquivalentes: aCodigos(codigosEquivalentes) })
const soloFecha = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d)

const MAESTROS: Record<MaestroExterno, DefinicionMaestro> = {
  especies: { modelo: 'especie', where: VIGENTE, select: { ...BASE, ...CODIGOS_EQ }, mapear: conCodigos },
  'grupos-variedad': { modelo: 'grupoVariedad', where: VIGENTE, select: { ...BASE, especieId: true }, porEspecie: true },
  variedades: { modelo: 'variedad', where: VIGENTE, select: { ...BASE, especieId: true, grupoVariedadId: true, ...CODIGOS_EQ }, porEspecie: true, mapear: conCodigos },
  categorias: { modelo: 'categoria', where: VIGENTE, select: { ...BASE, especieId: true, orden: true, ...CODIGOS_EQ }, porEspecie: true, mapear: conCodigos },
  calibres: { modelo: 'calibre', where: VIGENTE, select: { ...BASE, especieId: true, orden: true, ...CODIGOS_EQ }, porEspecie: true, mapear: conCodigos },
  alturas: { modelo: 'altura', where: VIGENTE, select: BASE },
  'tipos-produccion': { modelo: 'tipoProduccion', where: VIGENTE, select: BASE },
  etiquetas: { modelo: 'etiqueta', where: VIGENTE, select: BASE },
  'tipos-pallet': { modelo: 'tipoPallet', where: VIGENTE, select: BASE },
  embalajes: {
    modelo: 'articulo',
    where: { tipo: 'EMBALAJE', activo: true },
    select: {
      id: true, codigo: true, descripcion: true, especieId: true, etiquetaId: true,
      etiquetasAdicionales: { select: { etiquetaId: true } },
      codigosEquivalentes: CODIGOS_EQ_SELECT,
      cajasPorPallet: { where: { eliminadoEn: null }, select: { cajasPorPallet: true } },
    },
    porEspecie: true,
    mapear: ({ etiquetaId, etiquetasAdicionales, codigosEquivalentes, cajasPorPallet, ...resto }) => {
      const ids = new Set<number>()
      if (typeof etiquetaId === 'number') ids.add(etiquetaId)
      for (const e of etiquetasAdicionales as { etiquetaId: number }[]) ids.add(e.etiquetaId)
      const cajas = [...new Set((cajasPorPallet as { cajasPorPallet: number }[]).map((c) => c.cajasPorPallet))]
        .filter((n) => Number.isInteger(n) && n > 0)
        .sort((a, b) => a - b)
        .slice(0, MAX_VALORES_DATANORM)
      return {
        ...resto,
        etiquetaIds: [...ids].sort((a, b) => a - b),
        codigosEquivalentes: aCodigos(codigosEquivalentes),
        cajasPorPallet: cajas,
      }
    },
  },
  'notas-calidad': { modelo: 'notaCalidad', where: VIGENTE, select: { ...BASE, orden: true } },
  'notas-condicion': { modelo: 'notaCondicion', where: VIGENTE, select: { ...BASE, orden: true } },
  // Carga asistida (2026-12-08, api-externa.md §4.1): productores con los CSG
  // de sus predios vigentes; packings con su CSP.
  productores: {
    modelo: 'entidad',
    where: entidadVigente(['PRODUCTOR']),
    select: { ...ENTIDAD_SELECT, predios: { where: { eliminadoEn: null }, select: { codigoCsg: true } } },
    mapear: ({ predios, ...resto }) => ({
      ...resto,
      csgs: [...new Set((predios as { codigoCsg: string | null }[]).map((p) => p.codigoCsg).filter((c): c is string => !!c))].sort(),
    }),
  },
  packings: { modelo: 'entidad', where: entidadVigente(['PACKING']), select: { ...ENTIDAD_SELECT, csp: true } },
  clientes: { modelo: 'entidad', where: entidadVigente(['CLIENTE_NACIONAL', 'CLIENTE_EXTRANJERO']), select: ENTIDAD_SELECT },
  consignatarios: { modelo: 'entidad', where: entidadVigente(['CONSIGNATARIO']), select: ENTIDAD_SELECT },
  notifies: { modelo: 'entidad', where: entidadVigente(['NOTIFY']), select: ENTIDAD_SELECT },
  exportadores: { modelo: 'entidad', where: entidadVigente(['EXPORTADORA']), select: ENTIDAD_SELECT },
  'tipos-embarque': { modelo: 'tipoEmbarque', where: VIGENTE, select: BASE },
  mercados: { modelo: 'mercado', where: VIGENTE, select: BASE },
  paises: { modelo: 'pais', where: VIGENTE, select: BASE },
  puertos: { modelo: 'puerto', where: VIGENTE, select: { ...BASE, paisId: true, tipoEmbarqueId: true } },
  monedas: { modelo: 'moneda', where: VIGENTE, select: BASE },
  'clausulas-venta': { modelo: 'clausulaVenta', where: VIGENTE, select: BASE },
  'condiciones-pago': { modelo: 'condicionPago', where: { ...VIGENTE, tipo: 'VENTA' }, select: { id: true, codigo: true, descripcion: true } },
  'formas-pago': { modelo: 'formaPago', where: VIGENTE, select: { id: true, codigo: true, descripcion: true } },
  temporadas: {
    modelo: 'temporada',
    where: VIGENTE,
    select: { ...BASE, fechaInicio: true, fechaTermino: true, predeterminada: true },
    mapear: (r) => ({ ...r, fechaInicio: soloFecha(r.fechaInicio), fechaTermino: soloFecha(r.fechaTermino) }),
  },
}

export function maestroPorEspecie(maestro: MaestroExterno): boolean {
  return MAESTROS[maestro].porEspecie === true
}

export async function listarMaestro(
  maestro: MaestroExterno,
  filtros: { page: number; limit: number; especieId?: number; codigo?: string },
) {
  const def = MAESTROS[maestro]
  const where = {
    ...def.where,
    ...(filtros.especieId != null ? { especieId: filtros.especieId } : {}),
    ...(filtros.codigo != null ? { codigo: filtros.codigo } : {}),
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const delegate = (prisma as any)[def.modelo]
  const [rows, total] = await Promise.all([
    delegate.findMany({
      where,
      select: def.select,
      orderBy: [{ codigo: 'asc' }, { id: 'asc' }],
      skip: (filtros.page - 1) * filtros.limit,
      take: filtros.limit,
    }) as Promise<Record<string, unknown>[]>,
    delegate.count({ where }) as Promise<number>,
  ])
  return { data: def.mapear ? rows.map(def.mapear) : rows, total }
}

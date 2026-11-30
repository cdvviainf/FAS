import { NotFoundError, ValidationError, ConflictError } from '../../shared/errors.js'
import * as repo from './config.repository.js'
import type { MantenedorModelo, MantenedorListFilters, MantenedorCreateInput } from './config.types.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>

const SISTEMA_USER = 'sistema' // temporal hasta tener auth real

// Mantenedores que tienen la columna codigoAduana (bloque Aduana del DTE 110).
// El resto NO la tiene; si llegara el campo (schema base lo acepta), se descarta
// antes de persistir para no romper Prisma con un argumento desconocido
// (COD-ADU-SII-001, defensa server-side además del filtro en el form).
const MODELOS_CODIGO_ADUANA = new Set<MantenedorModelo>(['clausulaVenta', 'tipoEmbarque', 'puerto', 'pais', 'parametro'])

function descartarCodigoAduanaSiNoAplica(modelo: MantenedorModelo, data: AnyRecord) {
  if (!MODELOS_CODIGO_ADUANA.has(modelo) && 'codigoAduana' in data) {
    delete data.codigoAduana
  }
}

// Models with child relations for R8 (softdelete parent check)
type ChildDef = { childModelo: MantenedorModelo; parentField: string; label: string }
const childrenMap: Partial<Record<MantenedorModelo, ChildDef[]>> = {
  region: [{ childModelo: 'provincia', parentField: 'regionId', label: 'provincias' }],
  provincia: [{ childModelo: 'comuna', parentField: 'provinciaId', label: 'comunas' }],
  especie: [
    { childModelo: 'grupoVariedad', parentField: 'especieId', label: 'grupos de variedad' },
    { childModelo: 'variedad', parentField: 'especieId', label: 'variedades' },
    { childModelo: 'categoria', parentField: 'especieId', label: 'categorías' },
    { childModelo: 'calibre', parentField: 'especieId', label: 'calibres' },
  ],
  grupoVariedad: [{ childModelo: 'variedad', parentField: 'grupoVariedadId', label: 'variedades' }],
  grupoDefecto: [{ childModelo: 'defecto', parentField: 'grupoDefectoId', label: 'defectos' }],
  tipoParametro: [{ childModelo: 'parametro', parentField: 'tipoParametroId', label: 'parámetros' }],
  grupoMercado: [{ childModelo: 'mercado', parentField: 'grupoMercadoId', label: 'mercados' }],
  // mercado -> pais: manejo dedicado en eliminarMantenedor (ya no es un FK
  // directo, ver MercadoPais/Fase 2b — no encaja en countChildren genérico).
  pais: [
    { childModelo: 'puerto', parentField: 'paisId', label: 'puertos' },
  ],
  tipoEmbarque: [{ childModelo: 'puerto', parentField: 'tipoEmbarqueId', label: 'puertos' }],
  comuna: [{ childModelo: 'bodega', parentField: 'comunaId', label: 'bodegas' }],
  unidadMedida: [{ childModelo: 'especie', parentField: 'unidadMedidaCalidadId', label: 'especies' }],
}

type ExternalReferenceDef = {
  delegateName:
    | 'entidad'
    | 'entidadDireccion'
    | 'bodegaContacto'
    | 'solicitudInspeccion'
    | 'solicitudInspeccionPais'
    | 'solicitudInspeccionLinea'
    | 'solicitudInspeccionLineaCategoria'
    | 'solicitudInspeccionLineaCalibre'
    | 'solicitudInspeccionDefecto'
    | 'solicitudInspeccionMadurez'
    | 'articulo'
    | 'articuloEtiqueta'
    | 'notaVenta'
    | 'ordenCompra'
  parentField: string
  label: string
  usesSoftDelete?: boolean
  viaSolicitud?: boolean
  viaLinea?: boolean
}
const externalReferencesMap: Partial<Record<MantenedorModelo, ExternalReferenceDef[]>> = {
  pais: [
    { delegateName: 'entidad', parentField: 'paisId', label: 'entidades' },
    { delegateName: 'entidadDireccion', parentField: 'paisId', label: 'direcciones de entidad' },
    { delegateName: 'solicitudInspeccionPais', parentField: 'paisId', label: 'solicitudes de inspección', viaSolicitud: true },
  ],
  comuna: [
    { delegateName: 'entidadDireccion', parentField: 'comunaId', label: 'direcciones de entidad' },
  ],
  bodega: [
    {
      delegateName: 'bodegaContacto',
      parentField: 'bodegaId',
      label: 'contactos de bodega',
      usesSoftDelete: false,
    },
  ],
  // QAS-SI-001/QAS-SI-014: maestros usados por solicitudes de inspección vigentes.
  // Desde 2026-10-27 especie/variedad/categoría/calibre viven en la LÍNEA
  // (SolicitudInspeccionLinea y sus hijas), no en la cabecera.
  especie: [
    { delegateName: 'solicitudInspeccionLinea', parentField: 'especieId', label: 'solicitudes de inspección', viaSolicitud: true },
  ],
  temporada: [
    { delegateName: 'solicitudInspeccion', parentField: 'temporadaId', label: 'solicitudes de inspección' },
  ],
  mercado: [
    { delegateName: 'solicitudInspeccion', parentField: 'mercadoId', label: 'solicitudes de inspección' },
  ],
  variedad: [
    { delegateName: 'solicitudInspeccionLinea', parentField: 'variedadId', label: 'solicitudes de inspección', viaSolicitud: true },
  ],
  calibre: [
    { delegateName: 'solicitudInspeccionLineaCalibre', parentField: 'calibreId', label: 'solicitudes de inspección', viaLinea: true },
  ],
  categoria: [
    { delegateName: 'solicitudInspeccionLineaCategoria', parentField: 'categoriaId', label: 'solicitudes de inspección', viaLinea: true },
  ],
  etiqueta: [
    { delegateName: 'articulo', parentField: 'etiquetaId', label: 'artículos', usesSoftDelete: false },
    // Etiquetas adicionales permitidas de un Artículo (2026-10-12): bloquea
    // borrar/bloquear una etiqueta que algún artículo admite como adicional.
    { delegateName: 'articuloEtiqueta', parentField: 'etiquetaId', label: 'artículos (etiqueta adicional)', usesSoftDelete: false },
  ],
  // CVD-QA-004: NotaVenta/OrdenCompra no son mantenedores genéricos, no
  // encajan en childrenMap — se referencian vía Prisma delegate directo.
  clausulaVenta: [
    { delegateName: 'notaVenta', parentField: 'clausulaVentaId', label: 'notas de venta' },
    { delegateName: 'ordenCompra', parentField: 'incotermId', label: 'órdenes de compra' },
  ],
  // Defectos del cierre de Inspección (2026-10-13): bloquea borrar/bloquear un
  // Grupo/Defecto referenciado por el cierre de una solicitud vigente.
  grupoDefecto: [
    { delegateName: 'solicitudInspeccionDefecto', parentField: 'grupoDefectoId', label: 'defectos de inspección', viaSolicitud: true },
  ],
  defecto: [
    { delegateName: 'solicitudInspeccionDefecto', parentField: 'defectoId', label: 'defectos de inspección', viaSolicitud: true },
  ],
  caracteristicaMadurez: [
    { delegateName: 'solicitudInspeccionMadurez', parentField: 'caracteristicaId', label: 'características de inspección', viaSolicitud: true },
  ],
}

// Característica de inspección (2026-11-30): coherencia de modoValor con
// tipoDato y cantidadValores, sobre los valores efectivos (body o persistidos).
// TEXTO solo admite UNICO; MULTIPLE exige cantidadValores; los demás modos lo limpian.
function normalizarModoValorCaracteristica(
  data: { tipoDato?: string; modoValor?: string; cantidadValores?: number | null },
  current: { tipoDato?: string; modoValor?: string; cantidadValores?: number | null },
) {
  const tipoDato = data.tipoDato ?? current.tipoDato ?? 'DECIMAL'
  let modo = data.modoValor ?? current.modoValor ?? 'UNICO'
  if (tipoDato === 'TEXTO') {
    if (data.modoValor !== undefined && data.modoValor !== 'UNICO') {
      throw new ValidationError('Una característica de tipo Texto solo admite valor único')
    }
    modo = 'UNICO'
    if (data.tipoDato !== undefined || data.modoValor !== undefined) data.modoValor = 'UNICO'
  }
  if (modo === 'MULTIPLE') {
    const cantidad = data.cantidadValores !== undefined ? data.cantidadValores : current.cantidadValores
    if (cantidad == null) throw new ValidationError('Indica la cantidad de valores a capturar')
  } else if (data.modoValor !== undefined || data.tipoDato !== undefined || data.cantidadValores !== undefined) {
    data.cantidadValores = null
  }
}

export async function obtenerTemporadaPredeterminada() {
  return repo.getTemporadaPredeterminada()
}

export async function listarMantenedor(modelo: MantenedorModelo, filters: MantenedorListFilters) {
  const { data, total } = await repo.listMantenedor(modelo, filters)
  const { page = 1, limit = 20 } = filters
  return {
    data,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  }
}

export async function obtenerMantenedor(modelo: MantenedorModelo, id: number) {
  const item = await repo.getMantenedorById(modelo, id)
  if (!item) throw new NotFoundError(modelo, String(id))
  return item
}

export async function crearMantenedor(
  modelo: MantenedorModelo,
  data: MantenedorCreateInput,
  userId = SISTEMA_USER,
) {
  const existente = await repo.findMantenedorByCodigo(modelo, data.codigo)
  if (existente) throw new ValidationError(`Ya existe un registro con código "${data.codigo}"`)

  // R6/R7: unique (especieId, orden) for Categoria and Calibre
  if ((modelo === 'categoria' || modelo === 'calibre') && data.especieId && data.orden !== undefined) {
    const existeOrden = await repo.findMantenedorByOrden(modelo, data.especieId, data.orden)
    if (existeOrden) {
      throw new ValidationError(`Ya existe un registro con orden ${data.orden} para esta especie`)
    }
  }

  // L2-09: Variedad — grupoVariedadId must belong to same especieId
  if (modelo === 'variedad' && data.grupoVariedadId && data.especieId) {
    const grupo = await repo.getMantenedorById('grupoVariedad', data.grupoVariedadId) as { especieId?: number } | null
    if (!grupo) throw new ValidationError(`El grupo de variedad no existe`)
    if (grupo.especieId !== data.especieId) {
      throw new ValidationError(`El grupo de variedad no pertenece a la especie seleccionada`)
    }
  }

  // Fase 3: GrupoVariedad/Categoria/Calibre — especieId debe pertenecer al
  // tenant activo (mismo patrón que Mercado→GrupoMercado en Fase 2a).
  if ((modelo === 'grupoVariedad' || modelo === 'categoria' || modelo === 'calibre') && data.especieId) {
    const especie = await repo.getMantenedorById('especie', data.especieId)
    if (!especie) throw new ValidationError('La especie seleccionada no existe o no pertenece a esta empresa')
  }

  // Fase 3: Parametro — tipoParametroId debe pertenecer al tenant activo.
  if (modelo === 'parametro' && data.tipoParametroId) {
    const tipoParametro = await repo.getMantenedorById('tipoParametro', data.tipoParametroId)
    if (!tipoParametro) throw new ValidationError('El tipo de parámetro seleccionado no existe o no pertenece a esta empresa')
  }

  // QAS-MG-L3-006: Puerto — validate active FKs
  if (modelo === 'puerto') {
    if (data.paisId) {
      const pais = await repo.getMantenedorById('pais', data.paisId)
      if (!pais) throw new ValidationError('El país seleccionado no existe o fue eliminado')
    }
    if (data.tipoEmbarqueId) {
      const embarque = await repo.getMantenedorById('tipoEmbarque', data.tipoEmbarqueId)
      if (!embarque) throw new ValidationError('El tipo de embarque seleccionado no existe o fue eliminado')
    }
  }

  // FAS-EMP-F2-R1-001: Mercado — grupoMercadoId debe pertenecer al tenant
  // activo. getMantenedorById('grupoMercado', ...) ya queda tenant-scoped por
  // la extensión de Prisma (prisma-tenancy.ts); si el grupo es de otra
  // empresa, esta consulta simplemente no lo encuentra.
  if (modelo === 'mercado' && data.grupoMercadoId) {
    const grupo = await repo.getMantenedorById('grupoMercado', data.grupoMercadoId)
    if (!grupo) throw new ValidationError('El grupo de mercado seleccionado no existe o no pertenece a esta empresa')
  }

  // Fase 2b: Pais — cada mercado debe pertenecer al tenant activo (mismo patrón
  // que Mercado/GrupoMercado arriba; Pais ya no tiene mercadoId propio, se
  // valida contra Mercado antes de sincronizar MercadoPais más abajo). N:M.
  if (modelo === 'pais' && Array.isArray(data.mercadoIds)) {
    for (const mercadoId of new Set(data.mercadoIds)) {
      const mercado = await repo.getMantenedorById('mercado', mercadoId)
      if (!mercado) throw new ValidationError('Uno o más mercados seleccionados no existen o no pertenecen a esta empresa')
    }
  }

  // Catálogo de defectos (2026-10-06): Defecto.grupoDefectoId y Defecto.
  // especieIds deben pertenecer al tenant activo (getMantenedorById ya queda
  // tenant-scoped por la extensión de Prisma). GrupoDefecto es plano (sin FK).
  if (modelo === 'defecto') {
    if (data.grupoDefectoId) {
      const grupo = await repo.getMantenedorById('grupoDefecto', data.grupoDefectoId)
      if (!grupo) throw new ValidationError('El grupo de defecto seleccionado no existe o no pertenece a esta empresa')
    }
    if (Array.isArray(data.especieIds)) {
      for (const especieId of new Set(data.especieIds)) {
        const especie = await repo.getMantenedorById('especie', especieId)
        if (!especie) throw new ValidationError('Una o más especies seleccionadas no existen o no pertenecen a esta empresa')
      }
    }
  }

  // Característica de Madurez (2026-10-26): unidadId (si viene) y especieIds deben
  // pertenecer al tenant activo.
  if (modelo === 'caracteristicaMadurez') {
    // CM-010: la unidad no aplica a TEXTO — se descarta aunque venga en el body.
    if (data.tipoDato === 'TEXTO') data.unidadId = null
    normalizarModoValorCaracteristica(data, {})
    if (data.unidadId) {
      const unidad = await repo.getMantenedorById('unidadMedida', data.unidadId)
      if (!unidad) throw new ValidationError('La unidad de medida seleccionada no existe o no pertenece a esta empresa')
    }
    if (Array.isArray(data.especieIds)) {
      for (const especieId of new Set(data.especieIds)) {
        const especie = await repo.getMantenedorById('especie', especieId)
        if (!especie) throw new ValidationError('Una o más especies seleccionadas no existen o no pertenecen a esta empresa')
      }
    }
  }

  // QAS-MG-L4-004: Bodega — validate active FK comunaId
  if (modelo === 'bodega' && data.comunaId) {
    const comuna = await repo.getMantenedorById('comuna', data.comunaId)
    if (!comuna) throw new ValidationError('La comuna seleccionada no existe o fue eliminada')
  }

  // Especie — validate active FK unidadMedidaCalidadId
  if (modelo === 'especie' && data.unidadMedidaCalidadId != null) {
    const um = await repo.getMantenedorById('unidadMedida', data.unidadMedidaCalidadId)
    if (!um) throw new ValidationError('La unidad de medida de calidad no existe o fue eliminada')
  }

  // R4: Temporada — rangos no se solapan
  if (modelo === 'temporada' && data.fechaInicio && data.fechaTermino) {
    const overlap = await repo.findTemporadaOverlap(
      new Date(data.fechaInicio),
      new Date(data.fechaTermino),
    )
    if (overlap) {
      const inicio = (overlap as AnyRecord).fechaInicio.toISOString().slice(0, 10)
      const termino = (overlap as AnyRecord).fechaTermino.toISOString().slice(0, 10)
      throw new ValidationError(
        `El rango se solapa con la temporada "${(overlap as AnyRecord).descripcion}" (${inicio} – ${termino})`,
      )
    }
  }

  // R5: Moneda base única — al crear con esMonedaBase=true, se desmarcan las demás
  if (modelo === 'moneda' && data.esMonedaBase) {
    await repo.clearMonedaBase()
  }

  // Temporada predeterminada — siempre debe existir una: si no hay ninguna activa,
  // esta se marca como predeterminada sin importar lo enviado por el cliente.
  if (modelo === 'temporada') {
    const existePredeterminada = await repo.countTemporadaPredeterminada()
    if (existePredeterminada === 0) {
      ;(data as AnyRecord).predeterminada = true
    }
    if (data.predeterminada) {
      await repo.clearTemporadaPredeterminada()
    }
  }

  // Calibre equivalente: debe ser un calibre de la MISMA especie (y del tenant
  // activo — getMantenedorById ya queda tenant-scoped por la extensión Prisma).
  if (modelo === 'calibre' && data.calibreEquivalenteId != null) {
    const equiv = (await repo.getMantenedorById('calibre', data.calibreEquivalenteId)) as { especieId?: number } | null
    if (!equiv) throw new ValidationError('El calibre equivalente no existe o no pertenece a esta empresa')
    if (equiv.especieId !== data.especieId) {
      throw new ValidationError('El calibre equivalente debe ser de la misma especie')
    }
  }

  // Columnas no propias que se resuelven aparte tras crear: los mercados de Pais
  // (MercadoPais, N:M) y las especies de Defecto (DefectoEspecie, N:M).
  const { contactos, mercadoIds, especieIds, codigosEquivalentes, ...coreData } = data as MantenedorCreateInput & {
    contactos?: import('./config.types.js').BodegaContactoInput[]
    codigosEquivalentes?: Array<{ codigo: string; descripcion?: string | null }>
  }
  descartarCodigoAduanaSiNoAplica(modelo, coreData as AnyRecord)

  // Temporada: convertir strings YYYY-MM-DD a Date para Prisma DateTime
  if (modelo === 'temporada') {
    if ((coreData as AnyRecord).fechaInicio) (coreData as AnyRecord).fechaInicio = new Date((coreData as AnyRecord).fechaInicio)
    if ((coreData as AnyRecord).fechaTermino) (coreData as AnyRecord).fechaTermino = new Date((coreData as AnyRecord).fechaTermino)
  }

  // Códigos alternativos (especie/variedad/categoría/calibre) — nested write
  // ATÓMICO junto al maestro (QAS-CAMS-002): se crea el padre y sus códigos en
  // la misma operación. Solo los 4 schemas lo traen, así que es seguro inyectarlo.
  if (Array.isArray(codigosEquivalentes)) {
    ;(coreData as AnyRecord).codigosEquivalentes = {
      create: codigosEquivalentes.map((c) => ({ codigo: c.codigo, descripcion: c.descripcion ?? null })),
    }
  }

  const created = await repo.createMantenedor(modelo, coreData, userId)

  if (modelo === 'bodega' && contactos && contactos.length > 0) {
    await repo.createBodegaContactos(created.id, contactos)
    return repo.getMantenedorById(modelo, created.id)
  }

  if (modelo === 'pais' && Array.isArray(mercadoIds)) {
    await repo.sincronizarMercadosPais(created.id, mercadoIds, userId)
    return repo.getMantenedorById(modelo, created.id)
  }

  if (modelo === 'defecto' && Array.isArray(especieIds)) {
    await repo.sincronizarDefectoEspecies(created.id, especieIds)
    return repo.getMantenedorById(modelo, created.id)
  }

  if (modelo === 'caracteristicaMadurez' && Array.isArray(especieIds)) {
    await repo.sincronizarCaracteristicaMadurezEspecies(created.id, especieIds)
    return repo.getMantenedorById(modelo, created.id)
  }

  // Calibre: por defecto es su propio equivalente (si no se indicó otro).
  if (modelo === 'calibre' && data.calibreEquivalenteId == null) {
    await repo.updateMantenedor('calibre', created.id, { calibreEquivalenteId: created.id }, userId)
    return repo.getMantenedorById(modelo, created.id)
  }

  // Si se sincronizaron códigos alternativos, devolver el registro ya con ellos.
  if (Array.isArray(codigosEquivalentes)) return repo.getMantenedorById(modelo, created.id)
  return created
}

export async function actualizarMantenedor(
  modelo: MantenedorModelo,
  id: number,
  data: Partial<MantenedorCreateInput>,
  userId = SISTEMA_USER,
) {
  await obtenerMantenedor(modelo, id)

  // R6/R7: unique (especieId, orden) for Categoria and Calibre on update
  if ((modelo === 'categoria' || modelo === 'calibre') && data.orden !== undefined) {
    const current = await repo.getMantenedorById(modelo, id)
    const especieId = data.especieId ?? current?.especieId
    if (especieId) {
      const existeOrden = await repo.findMantenedorByOrden(modelo, especieId, data.orden, id)
      if (existeOrden) {
        throw new ValidationError(`Ya existe un registro con orden ${data.orden} para esta especie`)
      }
    }
  }

  // Calibre equivalente — debe ser de la misma especie (on update)
  if (modelo === 'calibre' && data.calibreEquivalenteId != null) {
    const current = (await repo.getMantenedorById('calibre', id)) as { especieId?: number } | null
    const targetEspecieId = data.especieId ?? current?.especieId
    const equiv = (await repo.getMantenedorById('calibre', data.calibreEquivalenteId)) as { especieId?: number } | null
    if (!equiv) throw new ValidationError('El calibre equivalente no existe o no pertenece a esta empresa')
    if (equiv.especieId !== targetEspecieId) {
      throw new ValidationError('El calibre equivalente debe ser de la misma especie')
    }
  }

  // L2-09: Variedad — grupoVariedadId must belong to same especieId (on update)
  if (modelo === 'variedad' && data.grupoVariedadId !== undefined) {
    const current = await repo.getMantenedorById(modelo, id) as { especieId?: number } | null
    const targetEspecieId = data.especieId ?? current?.especieId
    if (targetEspecieId) {
      const grupo = await repo.getMantenedorById('grupoVariedad', data.grupoVariedadId) as { especieId?: number } | null
      if (!grupo) throw new ValidationError(`El grupo de variedad no existe`)
      if (grupo.especieId !== targetEspecieId) {
        throw new ValidationError(`El grupo de variedad no pertenece a la especie seleccionada`)
      }
    }
  }

  // Fase 3: GrupoVariedad/Categoria/Calibre — especieId debe pertenecer al
  // tenant activo (on update).
  if ((modelo === 'grupoVariedad' || modelo === 'categoria' || modelo === 'calibre') && data.especieId !== undefined && data.especieId !== null) {
    const especie = await repo.getMantenedorById('especie', data.especieId)
    if (!especie) throw new ValidationError('La especie seleccionada no existe o no pertenece a esta empresa')
  }

  // Fase 3: Parametro — tipoParametroId debe pertenecer al tenant activo (on update).
  if (modelo === 'parametro' && data.tipoParametroId !== undefined && data.tipoParametroId !== null) {
    const tipoParametro = await repo.getMantenedorById('tipoParametro', data.tipoParametroId)
    if (!tipoParametro) throw new ValidationError('El tipo de parámetro seleccionado no existe o no pertenece a esta empresa')
  }

  // QAS-MG-L3-006: Puerto — validate active FKs on update
  if (modelo === 'puerto') {
    if (data.paisId !== undefined) {
      const pais = await repo.getMantenedorById('pais', data.paisId)
      if (!pais) throw new ValidationError('El país seleccionado no existe o fue eliminado')
    }
    if (data.tipoEmbarqueId !== undefined) {
      const embarque = await repo.getMantenedorById('tipoEmbarque', data.tipoEmbarqueId)
      if (!embarque) throw new ValidationError('El tipo de embarque seleccionado no existe o fue eliminado')
    }
  }

  // FAS-EMP-F2-R1-001: Mercado — grupoMercadoId debe pertenecer al tenant activo (on update)
  if (modelo === 'mercado' && data.grupoMercadoId !== undefined) {
    const grupo = await repo.getMantenedorById('grupoMercado', data.grupoMercadoId)
    if (!grupo) throw new ValidationError('El grupo de mercado seleccionado no existe o no pertenece a esta empresa')
  }

  // Fase 2b: Pais — cada mercado debe pertenecer al tenant activo (on update, N:M)
  if (modelo === 'pais' && data.mercadoIds !== undefined) {
    for (const mercadoId of new Set(data.mercadoIds)) {
      const mercado = await repo.getMantenedorById('mercado', mercadoId)
      if (!mercado) throw new ValidationError('Uno o más mercados seleccionados no existen o no pertenecen a esta empresa')
    }
  }

  // Catálogo de defectos (2026-10-06): FK/especies de Defecto deben pertenecer
  // al tenant (on update). GrupoDefecto es plano (sin FK a validar).
  if (modelo === 'defecto') {
    if (data.grupoDefectoId !== undefined) {
      const grupo = await repo.getMantenedorById('grupoDefecto', data.grupoDefectoId)
      if (!grupo) throw new ValidationError('El grupo de defecto seleccionado no existe o no pertenece a esta empresa')
    }
    if (data.especieIds !== undefined) {
      for (const especieId of new Set(data.especieIds)) {
        const especie = await repo.getMantenedorById('especie', especieId)
        if (!especie) throw new ValidationError('Una o más especies seleccionadas no existen o no pertenecen a esta empresa')
      }
    }
  }

  // Característica de Madurez (2026-10-26): unidadId/especieIds del tenant (on update).
  if (modelo === 'caracteristicaMadurez') {
    // CM-010: si el tipoDato efectivo (body o el ya persistido) es TEXTO, la
    // unidad se limpia aunque el PATCH no la toque.
    const current = await repo.getMantenedorById(modelo, id) as { tipoDato?: string; modoValor?: string; cantidadValores?: number | null } | null
    const tipoDatoEfectivo = (data.tipoDato as string | undefined) ?? current?.tipoDato
    if (tipoDatoEfectivo === 'TEXTO') data.unidadId = null
    normalizarModoValorCaracteristica(data, current ?? {})
    if (data.unidadId !== undefined && data.unidadId !== null) {
      const unidad = await repo.getMantenedorById('unidadMedida', data.unidadId)
      if (!unidad) throw new ValidationError('La unidad de medida seleccionada no existe o no pertenece a esta empresa')
    }
    if (data.especieIds !== undefined) {
      for (const especieId of new Set(data.especieIds)) {
        const especie = await repo.getMantenedorById('especie', especieId)
        if (!especie) throw new ValidationError('Una o más especies seleccionadas no existen o no pertenecen a esta empresa')
      }
    }
  }

  // QAS-MG-L4-004: Bodega — validate active FK comunaId on update
  if (modelo === 'bodega' && data.comunaId !== undefined) {
    const comuna = await repo.getMantenedorById('comuna', data.comunaId)
    if (!comuna) throw new ValidationError('La comuna seleccionada no existe o fue eliminada')
  }

  // Especie — validate active FK unidadMedidaCalidadId on update
  if (modelo === 'especie' && data.unidadMedidaCalidadId !== undefined && data.unidadMedidaCalidadId !== null) {
    const um = await repo.getMantenedorById('unidadMedida', data.unidadMedidaCalidadId)
    if (!um) throw new ValidationError('La unidad de medida de calidad no existe o fue eliminada')
  }

  // R4: Temporada — rangos no se solapan (on update)
  if (modelo === 'temporada') {
    const current = await repo.getMantenedorById(modelo, id) as AnyRecord | null
    const fechaInicio = data.fechaInicio ?? current?.fechaInicio
    const fechaTermino = data.fechaTermino ?? current?.fechaTermino
    if (fechaInicio && fechaTermino) {
      const overlap = await repo.findTemporadaOverlap(
        new Date(fechaInicio),
        new Date(fechaTermino),
        id,
      )
      if (overlap) {
        const inicio = (overlap as AnyRecord).fechaInicio.toISOString().slice(0, 10)
        const termino = (overlap as AnyRecord).fechaTermino.toISOString().slice(0, 10)
        throw new ValidationError(
          `El rango se solapa con la temporada "${(overlap as AnyRecord).descripcion}" (${inicio} – ${termino})`,
        )
      }
    }
  }

  // R5: Moneda base — enforce "exactly one"
  if (modelo === 'moneda') {
    if (data.esMonedaBase) {
      // Marking as base: clear others
      await repo.clearMonedaBase(id)
    } else if (data.esMonedaBase === false) {
      // Un-marking: ensure another base will remain
      const current = await repo.getMantenedorById(modelo, id) as AnyRecord | null
      if (current?.esMonedaBase) {
        const otherBaseCount = await repo.countMonedaBase(id)
        if (otherBaseCount === 0) {
          throw new ValidationError('No se puede desmarcar la moneda base: designa otra moneda como base primero')
        }
      }
    }
  }

  // Temporada predeterminada — solo una
  if (modelo === 'temporada') {
    if (data.predeterminada) {
      await repo.clearTemporadaPredeterminada(id)
    } else if (data.predeterminada === false) {
      const current = await repo.getMantenedorById(modelo, id) as AnyRecord | null
      if (current?.predeterminada) {
        const otherCount = await repo.countTemporadaPredeterminada(id)
        if (otherCount === 0) {
          throw new ValidationError('No se puede desmarcar la temporada predeterminada: designa otra como predeterminada primero')
        }
      }
    }
  }

  const { contactos, mercadoIds, especieIds, codigosEquivalentes, ...coreData } = data as Partial<MantenedorCreateInput> & {
    contactos?: import('./config.types.js').BodegaContactoInput[]
    codigosEquivalentes?: Array<{ codigo: string; descripcion?: string | null }>
  }
  descartarCodigoAduanaSiNoAplica(modelo, coreData as AnyRecord)

  // Temporada: convertir strings YYYY-MM-DD a Date para Prisma DateTime
  if (modelo === 'temporada') {
    if ((coreData as AnyRecord).fechaInicio) (coreData as AnyRecord).fechaInicio = new Date((coreData as AnyRecord).fechaInicio)
    if ((coreData as AnyRecord).fechaTermino) (coreData as AnyRecord).fechaTermino = new Date((coreData as AnyRecord).fechaTermino)
  }

  if (modelo === 'bodega' && contactos !== undefined) {
    // Transacción atómica: update bodega + replace contactos
    return repo.updateBodegaConContactos(id, coreData, contactos, userId)
  }

  // Códigos alternativos: reemplazo ATÓMICO junto al update (deleteMany + create
  // en la misma operación, QAS-CAMS-002). undefined = no tocar la lista.
  if (codigosEquivalentes !== undefined) {
    ;(coreData as AnyRecord).codigosEquivalentes = {
      deleteMany: {},
      create: codigosEquivalentes.map((c) => ({ codigo: c.codigo, descripcion: c.descripcion ?? null })),
    }
  }

  // R6 (FAS-PP-QA-002): editar un ConceptoCtaCte es ATÓMICO y serializado con la
  // firma de facturas. En una sola tx se toma SELECT … FOR UPDATE de la fila
  // (mismo lock y orden que `marcarFirmada`), se cuentan los movimientos de
  // naturaleza opuesta y recién entonces se aplica el UPDATE. Así, si la firma ya
  // insertó el DEBE, esta edición lo ve y se rechaza; y si la edición llega
  // primero, la firma espera el lock y revalida — nunca queda un movimiento
  // incompatible con su concepto.
  const updated =
    modelo === 'conceptoCtaCte'
      ? await repo.updateConceptoCtaCteSeguro(id, coreData, userId)
      : await repo.updateMantenedor(modelo, id, coreData, userId)

  if (modelo === 'pais') {
    if (mercadoIds !== undefined) {
      await repo.sincronizarMercadosPais(id, mercadoIds, userId)
    }
    // Siempre re-consultar (aunque este PATCH no haya tocado los mercados): el
    // contrato de respuesta de Pais incluye mercadoIds/mercados reconstruidos
    // vía MercadoPais (aplanarMercados), que `updated` (registro Prisma crudo)
    // no tiene.
    return repo.getMantenedorById(modelo, id)
  }

  if (modelo === 'defecto') {
    if (especieIds !== undefined) {
      await repo.sincronizarDefectoEspecies(id, especieIds)
    }
    // Re-consultar para devolver `especies` reconstruidas vía DefectoEspecie.
    return repo.getMantenedorById(modelo, id)
  }

  if (modelo === 'caracteristicaMadurez') {
    if (especieIds !== undefined) {
      await repo.sincronizarCaracteristicaMadurezEspecies(id, especieIds)
    }
    return repo.getMantenedorById(modelo, id)
  }

  // Si se sincronizaron códigos alternativos, devolver el registro ya con ellos.
  if (codigosEquivalentes !== undefined) return repo.getMantenedorById(modelo, id)
  return updated
}

export async function eliminarMantenedor(
  modelo: MantenedorModelo,
  id: number,
  userId = SISTEMA_USER,
) {
  const item = await obtenerMantenedor(modelo, id)

  // R5: Cannot delete the base moneda
  if (modelo === 'moneda' && (item as AnyRecord).esMonedaBase) {
    throw new ConflictError('No se puede eliminar la moneda base: designa otra moneda como base primero')
  }

  // Cannot delete the predeterminada temporada
  if (modelo === 'temporada' && (item as AnyRecord).predeterminada) {
    throw new ConflictError('No se puede eliminar la temporada predeterminada: designa otra como predeterminada primero')
  }

  // Fase 2b: Mercado -> Pais ya no es un FK directo (ver MercadoPais) — no
  // encaja en el countChildren genérico de abajo (que asume [parentField]:
  // parentId sobre el propio modelo hijo).
  if (modelo === 'mercado') {
    const count = await repo.countPaisesPorMercado(id)
    if (count > 0) {
      throw new ConflictError(
        `No se puede eliminar: tiene ${count} país${count === 1 ? '' : 'es'} vigente${count === 1 ? '' : 's'} asociado${count === 1 ? '' : 's'}. Para dar de baja este registro, inactívalo (bloquéalo) en lugar de eliminarlo.`,
      )
    }
  }

  // R8: check children before softdelete
  const childDefs = childrenMap[modelo] ?? []
  for (const child of childDefs) {
    const count = await repo.countChildren(child.childModelo, id, child.parentField)
    if (count > 0) {
      throw new ConflictError(
        `No se puede eliminar: tiene ${count} ${child.label} vigente${count === 1 ? '' : 's'} asociado${count === 1 ? '' : 's'}. Para dar de baja este registro, inactívalo (bloquéalo) en lugar de eliminarlo.`,
      )
    }
  }

  const externalReferences = externalReferencesMap[modelo] ?? []
  for (const reference of externalReferences) {
    const count = await repo.countActiveReferences(
      reference.delegateName,
      id,
      reference.parentField,
      reference.usesSoftDelete,
      reference.viaSolicitud,
      reference.viaLinea,
    )
    if (count > 0) {
      throw new ConflictError(
        `No se puede eliminar: tiene ${count} ${reference.label} vigente${count === 1 ? '' : 's'} asociado${count === 1 ? '' : 's'}. Para dar de baja este registro, inactívalo (bloquéalo) en lugar de eliminarlo.`,
      )
    }
  }

  await repo.softDeleteMantenedor(modelo, id, userId)
}

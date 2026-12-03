export type MantenedorModelo =
  | 'pais'
  | 'zona'
  | 'grupoMercado'
  | 'tipoEmbarque'
  | 'tipoContenedor'
  | 'formaPago'
  | 'unidadMedida'
  | 'tipoPallet'
  | 'etiqueta'
  | 'altura'
  | 'tipoProduccion'
  | 'tipoParametro'
  // Catálogo de defectos (2026-10-06): 2 niveles GrupoDefecto -> Defecto
  | 'grupoDefecto'
  // Con FK
  | 'region'
  | 'defecto'
  // Características de calidad/madurez (2026-10-26): FK a UnidadMedida + especies N:M
  | 'caracteristicaMadurez'
  | 'provincia'
  | 'comuna'
  | 'especie'
  | 'grupoVariedad'
  | 'variedad'
  | 'categoria'
  | 'calibre'
  | 'parametro'
  // Extraído de Parametro (2026-09-30): Cláusula de Venta / Incoterm, con
  // requiereFlete/requiereSeguro propios.
  | 'clausulaVenta'
  | 'tipoReclamo'
  | 'mercado'
  // Lote 3
  | 'puerto'
  | 'moneda'
  | 'conceptoCtaCte'
  // Lote 4
  | 'temporada'
  | 'bodega'

export interface MantenedorListFilters {
  q?: string
  // Ver MantenedorConfig.filtroFijo (lo pone el controller, no viene del query).
  filtroFijo?: Record<string, string>
  page?: number
  limit?: number
  // FK filters
  regionId?: number
  provinciaId?: number
  especieId?: number
  grupoVariedadId?: number
  tipoParametroId?: number
  grupoMercadoId?: number
  paisId?: number
  mercadoId?: number
  tipoEmbarqueId?: number
  // Catálogo de defectos (2026-10-06)
  grupoDefectoId?: number
  // Puerto R9
  contexto?: 'origen' | 'destino'
  // Bodega
  comunaId?: number
  // Mostrar solo no bloqueados (para selects FK)
  soloActivos?: boolean
  // Orden server-side: JSON [{ id, desc }] (TanStack/getSortingStateParser)
  sort?: string
}

export interface BodegaContactoInput {
  id?: number
  nombre: string
  email?: string
  telefono?: string
  orden?: number
}

export interface MantenedorCreateInput {
  codigo: string
  descripcion: string
  descripcionExtranjera?: string
  esPaisNacional?: boolean   // solo Pais
  puedeSerOrigen?: boolean   // solo Pais
  // FK fields
  regionId?: number
  provinciaId?: number
  especieId?: number
  unidadMedidaCalidadId?: number | null  // Especie
  grupoVariedadId?: number
  tipoParametroId?: number
  grupoMercadoId?: number
  paisId?: number
  mercadoIds?: number[]  // Pais (N:M, 2026-10-05)
  tipoEmbarqueId?: number
  // Catálogo de defectos (2026-10-06)
  grupoDefectoId?: number  // Defecto
  especieIds?: number[]    // Defecto / CaracteristicaMadurez (N:M, validez por especie)
  // Característica de Madurez (2026-10-26)
  tipoDato?: 'DECIMAL' | 'PORCENTAJE' | 'ENTERO' | 'TEXTO'  // CaracteristicaMadurez
  unidadId?: number | null  // CaracteristicaMadurez (FK UnidadMedida)
  grupo?: 'MADUREZ' | 'OTRAS'  // CaracteristicaMadurez (2026-11-30)
  modoValor?: 'UNICO' | 'RANGO' | 'MULTIPLE'  // CaracteristicaMadurez (2026-11-30)
  cantidadValores?: number | null  // CaracteristicaMadurez, solo MULTIPLE
  orden?: number             // Categoria, Calibre
  control?: string[]         // Categoria, Calibre
  calibreEquivalenteId?: number | null  // Calibre (auto-referencial, misma especie)
  // ClausulaVenta
  requiereFlete?: boolean
  requiereSeguro?: boolean
  // TipoReclamo
  generaAnalisisCalidad?: boolean
  // TipoEmbarque (2026-10-08): si genera Solicitud de Reserva (Aéreo/Marítimo)
  requiereReserva?: boolean
  // Código de Aduana del SII (ClausulaVenta, TipoEmbarque, Puerto, Pais, Modalidad).
  codigoAduana?: string | null
  // Moneda
  esMonedaBase?: boolean
  decimales?: number
  // Puerto
  latitud?: number
  longitud?: number
  // ConceptoCtaCte
  naturaleza?: string
  // Temporada
  fechaInicio?: string
  fechaTermino?: string
  predeterminada?: boolean   // Temporada
  // Bodega
  direccion?: string
  comunaId?: number
  tipos?: string[]
  contactos?: BodegaContactoInput[]
  // Estado
  bloqueado?: boolean
}

export interface MantenedorConfig {
  modelo: MantenedorModelo
  prefixRuta: string     // e.g. 'paises'
  label: string          // e.g. 'País'
  // Código de ItemMenu que protege este mantenedor (2026-10-07: un permiso por
  // mantenedor, en vez del genérico CONFIG_MANTENEDORES).
  itemCodigo: string     // e.g. 'CONFIG_PAISES'
  // Ítems adicionales que habilitan SOLO LECTURA de este mantenedor (además de
  // itemCodigo), para pantallas de otros módulos que necesitan el maestro como
  // combo pero no administrarlo (p. ej. Generador DTE lee monedas). Mismo
  // criterio de "lectura por cualquiera de los ítems involucrados" de cobranza.md.
  lecturaItemsAdicionales?: string[]
  // Lectura (list/getById) para CUALQUIER usuario autenticado, sin ítem de menú.
  // Solo para maestros transversales a todas las transacciones (Temporada,
  // 2026-11-08: el selector global de temporada lo usan todos los perfiles).
  // Escritura sigue exigiendo TOTAL en itemCodigo.
  lecturaAutenticados?: boolean
  // Subconjunto fijo del modelo (2026-12-03): dos pantallas con permisos
  // propios sobre la MISMA tabla (Indicadores de Madurez / Otros Indicadores,
  // por `grupo`). El listado filtra por estos campos, el alta y la edición los
  // fuerzan, y ver/editar/eliminar un registro de otro subconjunto da 404.
  filtroFijo?: Record<string, string>
  tienePaisOrigen?: boolean
  schemaKey?: string     // para selección de schema en controller
}

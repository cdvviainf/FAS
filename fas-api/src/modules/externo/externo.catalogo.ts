// Catálogo de permisos de la API Externa (Docs/api-externa.md §3.4). Cada
// cliente API tiene habilitados un subconjunto de ENDPOINTS y, para
// MAESTROS_GET, un subconjunto de MAESTROS. Quien administra clientes solo puede
// otorgar lo que él mismo tiene (itemMenu + nivel) — sin escalamiento.

export const ENDPOINTS_EXTERNOS = [
  {
    codigo: 'MAESTROS_GET',
    etiqueta: 'Maestros',
    metodo: 'GET',
    ruta: '/api/externo/maestros/{maestro}',
    descripcion: 'Leer maestros (solo los mantenedores habilitados)',
    itemMenu: null,
    nivel: null,
  },
  {
    codigo: 'CIERRES_PUT',
    etiqueta: 'Cierres',
    metodo: 'PUT',
    ruta: '/api/externo/cierres/{codigoExterno}',
    descripcion: 'Crear o reemplazar Cierres Comerciales',
    itemMenu: 'VENTAS_NV',
    nivel: 'TOTAL',
  },
] as const

export type EndpointExterno = (typeof ENDPOINTS_EXTERNOS)[number]['codigo']
export const CODIGOS_ENDPOINT = ENDPOINTS_EXTERNOS.map((e) => e.codigo) as [EndpointExterno, ...EndpointExterno[]]

// Maestros expuestos por GET /api/externo/maestros/{maestro}. `itemMenu`: el
// mantenedor que los respalda (para otorgarlo hay que tener LECTURA en él).
export const MAESTROS_CATALOGO = [
  { codigo: 'especies', descripcion: 'Especies', grupo: 'Fruta', itemMenu: 'CONFIG_ESPECIES' },
  { codigo: 'grupos-variedad', descripcion: 'Grupos de Variedad', grupo: 'Fruta', itemMenu: 'CONFIG_GRUPOS_VARIEDAD' },
  { codigo: 'variedades', descripcion: 'Variedades', grupo: 'Fruta', itemMenu: 'CONFIG_VARIEDADES' },
  { codigo: 'categorias', descripcion: 'Categorías', grupo: 'Fruta', itemMenu: 'CONFIG_CATEGORIAS' },
  { codigo: 'calibres', descripcion: 'Calibres', grupo: 'Fruta', itemMenu: 'CONFIG_CALIBRES' },
  { codigo: 'alturas', descripcion: 'Alturas', grupo: 'Fruta', itemMenu: 'CONFIG_ALTURAS' },
  { codigo: 'tipos-produccion', descripcion: 'Tipos de Producción', grupo: 'Fruta', itemMenu: 'CONFIG_TIPOS_PRODUCCION' },
  { codigo: 'etiquetas', descripcion: 'Etiquetas', grupo: 'Fruta', itemMenu: 'CONFIG_ETIQUETAS' },
  { codigo: 'tipos-pallet', descripcion: 'Tipos de Pallet', grupo: 'Fruta', itemMenu: 'CONFIG_TIPOS_PALLET' },
  { codigo: 'embalajes', descripcion: 'Embalajes (Artículos)', grupo: 'Fruta', itemMenu: 'MATERIALES_ARTICULOS' },
  { codigo: 'notas-calidad', descripcion: 'Notas de Calidad', grupo: 'Fruta', itemMenu: 'CONFIG_NOTAS_CALIDAD' },
  { codigo: 'notas-condicion', descripcion: 'Notas de Condición', grupo: 'Fruta', itemMenu: 'CONFIG_NOTAS_CONDICION' },
  // Carga asistida (DataNorm, 2026-12-08): fuente de maestros de productores y packings.
  { codigo: 'productores', descripcion: 'Productores', grupo: 'Fruta', itemMenu: 'CONFIG_ENTIDADES' },
  { codigo: 'packings', descripcion: 'Packings', grupo: 'Fruta', itemMenu: 'CONFIG_ENTIDADES' },
  { codigo: 'clientes', descripcion: 'Clientes', grupo: 'Comercial', itemMenu: 'CONFIG_ENTIDADES' },
  { codigo: 'consignatarios', descripcion: 'Consignatarios', grupo: 'Comercial', itemMenu: 'CONFIG_ENTIDADES' },
  { codigo: 'notifies', descripcion: 'Notifies', grupo: 'Comercial', itemMenu: 'CONFIG_ENTIDADES' },
  { codigo: 'exportadores', descripcion: 'Exportadores', grupo: 'Comercial', itemMenu: 'CONFIG_ENTIDADES' },
  { codigo: 'tipos-embarque', descripcion: 'Tipos de Embarque', grupo: 'Comercial', itemMenu: 'CONFIG_TIPOS_EMBARQUE' },
  { codigo: 'mercados', descripcion: 'Mercados', grupo: 'Comercial', itemMenu: 'CONFIG_MERCADOS' },
  { codigo: 'paises', descripcion: 'Países', grupo: 'Comercial', itemMenu: 'CONFIG_PAISES' },
  { codigo: 'puertos', descripcion: 'Puertos', grupo: 'Comercial', itemMenu: 'CONFIG_PUERTOS' },
  { codigo: 'monedas', descripcion: 'Monedas', grupo: 'Comercial', itemMenu: 'CONFIG_MONEDAS' },
  { codigo: 'clausulas-venta', descripcion: 'Cláusulas de Venta', grupo: 'Comercial', itemMenu: 'CONFIG_CLAUSULAS_VENTA' },
  { codigo: 'condiciones-pago', descripcion: 'Condiciones de Pago', grupo: 'Comercial', itemMenu: 'CONFIG_CONDICIONES_PAGO' },
  { codigo: 'formas-pago', descripcion: 'Formas de Pago', grupo: 'Comercial', itemMenu: 'CONFIG_FORMAS_PAGO' },
  { codigo: 'temporadas', descripcion: 'Temporadas', grupo: 'Comercial', itemMenu: 'CONFIG_TEMPORADAS' },
] as const

export type MaestroExterno = (typeof MAESTROS_CATALOGO)[number]['codigo']
export const MAESTROS_EXTERNOS = MAESTROS_CATALOGO.map((m) => m.codigo) as [MaestroExterno, ...MaestroExterno[]]

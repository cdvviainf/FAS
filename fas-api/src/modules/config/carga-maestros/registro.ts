import type { HojaSpec } from '../../../lib/carga-maestros/tipos.js'

// ─── Registro de maestros para Carga Masiva (FAS) ────────────────────────────
//
// Única fuente de verdad de la Carga Masiva: describe cada hoja, sus columnas,
// tipos, obligatoriedad, FKs y qué códigos se autogeneran. Alimenta el
// generador del template y el cargador. Los encabezados replican EXACTAMENTE el
// archivo `Carga_Masiva_Maestros_FAS.xlsx` que ya usa el cliente, para que su
// libro ya llenado se cargue sin retrabajo.
//
// Convención de autogeneración (decisión 2026-09-14): las columnas "Código"
// propias del registro son OPCIONALES; si vienen vacías, el cargador genera el
// código vía PrefijoCodigo. Excepción: `Paises.codigo` es ISO alfa-3 (estándar
// externo, lo provee el cliente) y `Predios.codigo` es único por productor.

// Listas cerradas (enums de Prisma) — también alimentan los dropdowns.
export const ENUM_TIPO_ARTICULO = ['EMBALAJE', 'ENVASE', 'MATERIAL_EMBALAJE', 'SERVICIO', 'GRANEL']
export const ENUM_TIPO_COSTEO = ['PROMEDIO_PONDERADO', 'ESTANDAR']
export const ENUM_TIPO_ENTIDAD = [
  'CLIENTE_NACIONAL',
  'CLIENTE_EXTRANJERO',
  'NOTIFY',
  'CONSIGNATARIO',
  'NAVIERA',
  'AGENTE_ADUANA',
  'COMPANIA_EMBARQUE',
  'PROVEEDOR',
  'EMPRESA_TRANSPORTE',
  'PRODUCTOR',
  'EXPORTADORA',
  'PLANTA',
  'GESTOR_LOGISTICO',
  'PACKING',
]
export const ENUM_TIPO_BODEGA = ['MATERIALES', 'EMBARQUE', 'DESPACHO', 'TERCEROS']
export const ENUM_MODELO_PREFIJO = [
  'pais', 'zona', 'grupoMercado', 'tipoEmbarque', 'tipoContenedor', 'formaPago', 'unidadMedida',
  'tipoPallet', 'etiqueta', 'altura', 'tipoProduccion',
  'tipoParametro', 'especie', 'grupoVariedad', 'variedad', 'categoria',
  'calibre', 'parametro', 'mercado', 'puerto', 'moneda', 'temporada', 'bodega',
  'entidad', 'entidadDireccion', 'entidadContacto', 'articulo', 'receta', 'embarque',
]

// Columnas comunes reutilizadas.
const COL_DESCRIPCION = { encabezado: 'Descripción', campo: 'descripcion', tipo: 'texto' as const, requerido: true }
const COL_DESCRIPCION_EXT = { encabezado: 'Descripción Extranjera', campo: 'descripcionExtranjera', tipo: 'texto' as const }

export const REGISTRO_MAESTROS: HojaSpec[] = [
  // ─── Geografía global (sin empresa) ────────────────────────────────────────
  {
    hoja: 'Paises',
    modelo: 'pais',
    // Idempotencia por DESCRIPCIÓN (nombre del país), no por código: el Excel suele
    // traer el nombre como "código" (ej. 'ARGENTINA') mientras en BD el país ya
    // existe con código ISO ('ARG'). Sin esto, cada carga creaba un país duplicado.
    // Al saltarlo, la equivalencia código->id deja que las entidades que referencian
    // el país por nombre resuelvan al país existente.
    claveNatural: ['descripcion'],
    titulo: 'Países',
    descripcion: 'Maestro global (no pertenece a una empresa).',
    dependeDe: [],
    columnas: [
      { encabezado: 'Código (ISO alfa-3)', campo: 'codigo', tipo: 'texto', requerido: true, ayuda: 'Código ISO 3166-1 alfa-3 (ej. CHL, USA, CHN). NO se autogenera.' },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Es País Nacional (SI/NO)', campo: 'esPaisNacional', tipo: 'booleanSiNo', ayuda: 'Marca el país base (Chile). Debe haber exactamente uno.' },
      { encabezado: 'Puede Ser Origen (SI/NO)', campo: 'puedeSerOrigen', tipo: 'booleanSiNo' },
    ],
  },

  // ─── Maestros de fruta (por empresa) ───────────────────────────────────────
  {
    hoja: 'Especies',
    modelo: 'especie',
    claveNatural: ['descripcion'],
    titulo: 'Especies',
    descripcion: 'Especies de fruta. El código se usa como referencia en Grupos de Variedad, Variedades, Categorías y Calibres.',
    dependeDe: [],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true, ayuda: 'Recomendado llenarlo: otras hojas referencian este código.' },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Unidad de Medida Calidad (código, ya existente, opcional)', campo: 'unidadMedidaCalidadId', tipo: 'fk', fk: { externo: true, modelo: 'unidadMedida' }, ayuda: 'Unidad de Medida ya existente en el sistema. Opcional.' },
    ],
  },
  {
    hoja: 'Etiquetas',
    modelo: 'etiqueta',
    claveNatural: ['descripcion'],
    titulo: 'Etiquetas',
    descripcion: 'Etiquetas de embalaje. Referenciadas por Artículos de tipo EMBALAJE.',
    dependeDe: [],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true, ayuda: 'Recomendado llenarlo: los Artículos referencian este código.' },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
    ],
  },
  {
    hoja: 'GruposVariedad',
    modelo: 'grupoVariedad',
    claveNatural: ['descripcion', 'especieId'],
    titulo: 'Grupos de Variedad',
    descripcion: 'Agrupaciones de variedades por especie. OJO: el código debe ser único por empresa (no por especie).',
    dependeDe: ['Especies'],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true, ayuda: 'Único por empresa. Ej. UVA-VERDE, UVA-ROJA (no repetir "TODAS").' },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Especie (código)', campo: 'especieId', tipo: 'fk', requerido: true, fk: { hoja: 'Especies' } },
    ],
  },
  {
    hoja: 'Variedades',
    modelo: 'variedad',
    claveNatural: ['descripcion', 'especieId'],
    titulo: 'Variedades',
    descripcion: 'Variedades de cada especie.',
    dependeDe: ['Especies', 'GruposVariedad'],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Especie (código)', campo: 'especieId', tipo: 'fk', requerido: true, fk: { hoja: 'Especies' } },
      { encabezado: 'Grupo de Variedad (código)', campo: 'grupoVariedadId', tipo: 'fk', requerido: true, fk: { hoja: 'GruposVariedad' } },
    ],
  },
  {
    hoja: 'Categorias',
    modelo: 'categoria',
    claveNatural: ['descripcion', 'especieId'],
    titulo: 'Categorías',
    descripcion: 'Categorías comerciales por especie. El "Orden" debe ser único por especie.',
    dependeDe: ['Especies'],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Especie (código)', campo: 'especieId', tipo: 'fk', requerido: true, fk: { hoja: 'Especies' } },
      { encabezado: 'Orden', campo: 'orden', tipo: 'entero', requerido: true },
      { encabezado: 'Control (lista separada por coma)', campo: 'control', tipo: 'listaControl' },
    ],
  },
  {
    hoja: 'Calibres',
    modelo: 'calibre',
    claveNatural: ['descripcion', 'especieId'],
    titulo: 'Calibres',
    descripcion: 'Calibres por especie. El "Orden" debe ser único por especie. El calibre equivalente (opcional) debe ser de la misma especie; si se deja vacío, el calibre queda como su propio equivalente.',
    dependeDe: ['Especies'],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Especie (código)', campo: 'especieId', tipo: 'fk', requerido: true, fk: { hoja: 'Especies' } },
      { encabezado: 'Orden', campo: 'orden', tipo: 'entero', requerido: true },
      { encabezado: 'Control (lista separada por coma)', campo: 'control', tipo: 'listaControl' },
      { encabezado: 'Calibre Equivalente (código, misma especie, opcional)', campo: 'calibreEquivalenteId', tipo: 'fk', fk: { hoja: 'Calibres', modelo: 'calibre' }, ayuda: 'Otro calibre de la misma especie. Vacío = el mismo calibre. Debe referenciar un calibre de una fila anterior.' },
    ],
  },
  {
    hoja: 'Mercados',
    modelo: 'mercado',
    claveNatural: ['descripcion'],
    titulo: 'Mercados',
    descripcion: 'Mercados comerciales. El Grupo de Mercado YA DEBE EXISTIR en el sistema.',
    dependeDe: [],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Grupo de Mercado (código, ya existente)', campo: 'grupoMercadoId', tipo: 'fk', requerido: true, fk: { externo: true, modelo: 'grupoMercado' } },
    ],
  },
  {
    hoja: 'Puertos',
    modelo: 'puerto',
    claveNatural: ['descripcion'],
    titulo: 'Puertos',
    descripcion: 'Puertos de embarque/destino. El Tipo de Embarque YA DEBE EXISTIR.',
    dependeDe: ['Paises'],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'País (código)', campo: 'paisId', tipo: 'fk', requerido: true, fk: { hoja: 'Paises' } },
      { encabezado: 'Tipo de Embarque (código, ya existente)', campo: 'tipoEmbarqueId', tipo: 'fk', requerido: true, fk: { externo: true, modelo: 'tipoEmbarque' } },
      { encabezado: 'Latitud', campo: 'latitud', tipo: 'decimal' },
      { encabezado: 'Longitud', campo: 'longitud', tipo: 'decimal' },
    ],
  },

  // ─── País ↔ Mercado (mapeo por empresa) ─────────────────────────────────────
  {
    hoja: 'PaisMercado',
    modelo: 'mercadoPais',
    titulo: 'Países por Mercado',
    descripcion: 'Asigna países a mercados (mapeo por empresa, N:M — un país puede estar en varios mercados). El País y el Mercado YA DEBEN EXISTIR; se puede recargar sin problema (agrega la arista de forma idempotente, no duplica).',
    dependeDe: ['Paises', 'Mercados'],
    columnas: [
      { encabezado: 'País (código)', campo: 'paisId', tipo: 'fk', requerido: true, fk: { hoja: 'Paises', externo: true, modelo: 'pais' } },
      { encabezado: 'Mercado (código)', campo: 'mercadoId', tipo: 'fk', requerido: true, fk: { hoja: 'Mercados', externo: true, modelo: 'mercado' } },
    ],
  },

  // ─── Entidades y predios ───────────────────────────────────────────────────
  {
    hoja: 'Entidades',
    modelo: 'entidad',
    claveNatural: ['razonSocial'],
    titulo: 'Entidades',
    descripcion: 'Clientes, productores, proveedores, navieras, etc. Direcciones y contactos se cargan aparte.',
    dependeDe: ['Paises'],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Razón Social', campo: 'razonSocial', tipo: 'texto', requerido: true },
      { encabezado: 'Giro', campo: 'giro', tipo: 'texto' },
      { encabezado: 'Identificador (RUT)', campo: 'identificador', tipo: 'texto' },
      { encabezado: 'País (código)', campo: 'paisId', tipo: 'fk', requerido: true, fk: { hoja: 'Paises' } },
      { encabezado: 'Email', campo: 'email', tipo: 'texto' },
      { encabezado: 'Teléfono', campo: 'telefono', tipo: 'texto' },
      { encabezado: 'Código Externo', campo: 'codigoExterno', tipo: 'texto' },
      { encabezado: 'Tipos (separados por coma)', campo: 'tipos', tipo: 'enumMulti', requerido: true, enumValores: ENUM_TIPO_ENTIDAD },
      { encabezado: 'TAXID', campo: 'taxId', tipo: 'texto', ayuda: 'Identificador tributario del Cliente Extranjero (Notify/Consignatario). En la carga masiva puede quedar vacío y completarse después.' },
      // Packing (2026-12-17): CSP y Nombre SAG obligatorios si el tipo es PACKING.
      { encabezado: 'CSP (Packing)', campo: 'csp', tipo: 'texto', ayuda: 'Obligatorio si la entidad es Packing. Solo aplica a Packing.' },
      { encabezado: 'Nombre SAG (Packing)', campo: 'nombreSag', tipo: 'texto', ayuda: 'Obligatorio si la entidad es Packing. Solo aplica a Packing.' },
    ],
  },
  {
    hoja: 'Predios',
    modelo: 'predio',
    titulo: 'Predios',
    descripcion: 'Predios de cada productor. El código es único por productor.',
    dependeDe: ['Entidades'],
    codigoUnicoGlobal: false, // Predio.codigo es único por productor, no por hoja
    columnas: [
      { encabezado: 'Entidad Productor (código)', campo: 'entidadId', tipo: 'fk', requerido: true, fk: { hoja: 'Entidades' } },
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', requerido: true, ayuda: 'Único por productor. NO se autogenera.' },
      COL_DESCRIPCION,
      { encabezado: 'Código CSG', campo: 'codigoCsg', tipo: 'texto' },
      { encabezado: 'Nombre CSG', campo: 'nombreCsg', tipo: 'texto' },
      { encabezado: 'Código SDP', campo: 'codigoSdp', tipo: 'texto' },
      { encabezado: 'Código GGN', campo: 'codigoGgn', tipo: 'texto' },
      { encabezado: 'Dirección*', campo: 'direccion', tipo: 'textoLargo' },
      { encabezado: 'Comuna (código, opcional)', campo: 'comunaId', tipo: 'fk', fk: { externo: true, modelo: 'comuna' } },
      { encabezado: 'Tipo de Producción (código, ya existente, opcional)', campo: 'tipoProduccionId', tipo: 'fk', fk: { externo: true, modelo: 'tipoProduccion' } },
      { encabezado: 'Zona (código, ya existente, opcional)', campo: 'zonaId', tipo: 'fk', fk: { externo: true, modelo: 'zona' } },
      { encabezado: 'Latitud', campo: 'latitud', tipo: 'decimal' },
      { encabezado: 'Longitud', campo: 'longitud', tipo: 'decimal' },
    ],
  },

  // ─── Direcciones y Contactos por entidad (pestañas del mismo archivo) ─────────
  // Enlazan a la entidad por su CÓDIGO: la entidad debe estar en la hoja
  // Entidades de este archivo (con código) — sea nueva (se crea) o ya existente
  // (idempotencia la salta y la equivalencia resuelve el enlace). Mismo patrón
  // que Predios.entidadId.
  {
    hoja: 'Direcciones',
    modelo: 'entidadDireccion',
    titulo: 'Direcciones',
    descripcion: 'Direcciones por entidad. La Entidad debe estar en la hoja Entidades (de este archivo) con su código. Si dejas el País vacío, se usa el de la entidad; la Comuna solo aplica a Chile.',
    dependeDe: ['Entidades'],
    codigoUnicoGlobal: false, // el código de dirección es único por entidad
    columnas: [
      { encabezado: 'Entidad (código)', campo: 'entidadId', tipo: 'fk', requerido: true, fk: { hoja: 'Entidades' }, ayuda: 'Código de la entidad (hoja Entidades de este archivo).' },
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true, ayuda: 'Vacío = se autogenera (prefijo entidadDireccion). Único por entidad.' },
      { encabezado: 'Descripción', campo: 'descripcion', tipo: 'texto', requerido: true, ayuda: 'Etiqueta legible. Ej. Casa matriz, Bodega Norte.' },
      { encabezado: 'Dirección', campo: 'direccion', tipo: 'textoLargo', requerido: true },
      { encabezado: 'País (código, opcional)', campo: 'paisId', tipo: 'fk', fk: { hoja: 'Paises', externo: true, modelo: 'pais' }, ayuda: 'Vacío = país de la entidad. La comuna solo aplica a Chile.' },
      { encabezado: 'Comuna (código, solo Chile, opcional)', campo: 'comunaId', tipo: 'fk', fk: { externo: true, modelo: 'comuna' } },
      { encabezado: 'Por Defecto (SI/NO)', campo: 'esPorDefecto', tipo: 'booleanSiNo', ayuda: 'Marca la dirección principal de la entidad.' },
      { encabezado: 'Latitud', campo: 'latitud', tipo: 'decimal' },
      { encabezado: 'Longitud', campo: 'longitud', tipo: 'decimal' },
    ],
  },
  {
    hoja: 'Contactos',
    modelo: 'entidadContacto',
    titulo: 'Contactos',
    descripcion: 'Contactos por entidad. La Entidad debe estar en la hoja Entidades (de este archivo) con su código.',
    dependeDe: ['Entidades'],
    codigoUnicoGlobal: false, // el código de contacto es único por entidad
    columnas: [
      { encabezado: 'Entidad (código)', campo: 'entidadId', tipo: 'fk', requerido: true, fk: { hoja: 'Entidades' }, ayuda: 'Código de la entidad (hoja Entidades de este archivo).' },
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true, ayuda: 'Vacío = se autogenera (prefijo entidadContacto). Único por entidad.' },
      { encabezado: 'Nombre', campo: 'nombre', tipo: 'texto', requerido: true },
      { encabezado: 'RUT', campo: 'rut', tipo: 'texto', ayuda: 'Obligatorio si es Representante Legal (RUT chileno válido).' },
      { encabezado: 'WhatsApp', campo: 'whatsapp', tipo: 'texto' },
      { encabezado: 'Email', campo: 'email', tipo: 'texto' },
      { encabezado: 'Teléfono', campo: 'telefono', tipo: 'texto' },
      { encabezado: 'Tipo', campo: 'tipo', tipo: 'texto', ayuda: 'Ej. Ventas, Finanzas, Operaciones.' },
      { encabezado: 'Es Representante Legal (SI/NO)', campo: 'esRepresentanteLegal', tipo: 'booleanSiNo', ayuda: 'Si SI: requiere RUT válido y solo uno por entidad.' },
    ],
  },

  // ─── Prefijos de código ────────────────────────────────────────────────────
  {
    hoja: 'PrefijosCodigo',
    modelo: 'prefijoCodigo',
    titulo: 'Prefijos de Código',
    descripcion: 'Configura el prefijo + dígitos del correlativo de cada maestro (necesario para autogenerar códigos).',
    dependeDe: [],
    columnas: [
      { encabezado: 'Modelo', campo: 'modelo', tipo: 'enum', requerido: true, enumValores: ENUM_MODELO_PREFIJO },
      { encabezado: 'Tipo de Embarque (código, solo si Modelo = embarque)', campo: 'tipoEmbarqueId', tipo: 'fk', fk: { externo: true, modelo: 'tipoEmbarque' } },
      { encabezado: 'Prefijo', campo: 'prefijo', tipo: 'texto', requerido: true },
      { encabezado: 'Dígitos', campo: 'digitos', tipo: 'entero', requerido: true },
    ],
  },

  // ─── Materiales ────────────────────────────────────────────────────────────
  {
    hoja: 'Articulos',
    modelo: 'articulo',
    claveNatural: ['codigo'],
    titulo: 'Artículos',
    descripcion: 'Artículos de materiales (embalaje, envases, servicios). La Unidad de Medida YA DEBE EXISTIR.',
    dependeDe: ['Etiquetas'],
    columnas: [
      { encabezado: 'Tipo', campo: 'tipo', tipo: 'enum', requerido: true, enumValores: ENUM_TIPO_ARTICULO },
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      { encabezado: 'Descripción Comercial', campo: 'descripcionComercial', tipo: 'texto', ayuda: 'Descripción que se muestra fuera de Materiales (Cierre, OC, Instructivos, Proforma...). Vacío = usa la Descripción.' },
      COL_DESCRIPCION_EXT,
      { encabezado: 'Unidad (código, ya existente)', campo: 'unidadId', tipo: 'fk', requerido: true, fk: { externo: true, modelo: 'unidadMedida' } },
      { encabezado: 'Tipo de Costeo', campo: 'tipoCosteo', tipo: 'enum', requerido: true, enumValores: ENUM_TIPO_COSTEO },
      { encabezado: 'Valor Estándar (requerido si Tipo de Costeo = ESTANDAR)', campo: 'valorEstandar', tipo: 'decimal', ayuda: 'Obligatorio si Tipo de Costeo = ESTANDAR.' },
      { encabezado: 'Controla Stock (SI/NO)', campo: 'controlaStock', tipo: 'booleanSiNo', ayuda: 'Se deriva del Tipo de Costeo; opcional.' },
      { encabezado: 'Stock Crítico', campo: 'stockCritico', tipo: 'decimal' },
      { encabezado: 'Etiqueta (código, requerido si Tipo = EMBALAJE)', campo: 'etiquetaId', tipo: 'fk', fk: { hoja: 'Etiquetas' }, ayuda: 'Obligatorio si Tipo = EMBALAJE.' },
      { encabezado: 'Kg Neto Envase', campo: 'kgNetoEnvase', tipo: 'decimal' },
      { encabezado: 'Kg Bruto Envase', campo: 'kgBrutoEnvase', tipo: 'decimal' },
      { encabezado: 'Especie', campo: 'especieId', tipo: 'fk', fk: { hoja: 'Especies' }, ayuda: 'Especie del embalaje (opcional). Agrupa los embalajes en el editor de Cajas por Pallet.' },
    ],
  },
  {
    hoja: 'Bodegas',
    modelo: 'bodega',
    claveNatural: ['descripcion'],
    titulo: 'Bodegas',
    descripcion: 'Bodegas físicas. La Comuna YA DEBE EXISTIR.',
    dependeDe: [],
    columnas: [
      { encabezado: 'Código', campo: 'codigo', tipo: 'texto', autogenerar: true },
      COL_DESCRIPCION,
      COL_DESCRIPCION_EXT,
      { encabezado: 'Dirección', campo: 'direccion', tipo: 'textoLargo', requerido: true },
      { encabezado: 'Comuna (código)', campo: 'comunaId', tipo: 'fk', requerido: true, fk: { externo: true, modelo: 'comuna' } },
      { encabezado: 'Tipos (MATERIALES/EMBARQUE/DESPACHO, separados por coma)', campo: 'tipos', tipo: 'enumMulti', requerido: true, enumValores: ENUM_TIPO_BODEGA },
      { encabezado: 'Latitud', campo: 'latitud', tipo: 'decimal' },
      { encabezado: 'Longitud', campo: 'longitud', tipo: 'decimal' },
    ],
  },
  // Recetas y su detalle se cargan con la herramienta dedicada "Carga de
  // Recetas" (formato propio de una sola hoja, ver REGISTRO_RECETAS); por eso
  // ya NO forman parte del template general de maestros (2026-10-26).
  {
    hoja: 'CajasPorPallet',
    modelo: 'cajasPorPallet',
    titulo: 'Cajas por Pallet',
    descripcion: 'Cajas teóricas por embalaje + tipo de pallet (upsert). El Embalaje y el Tipo de Pallet YA DEBEN EXISTIR.',
    dependeDe: ['Articulos'],
    columnas: [
      { encabezado: 'Embalaje (código de Artículo tipo EMBALAJE)', campo: 'articuloId', tipo: 'fk', requerido: true, fk: { hoja: 'Articulos', externo: true, modelo: 'articulo' } },
      { encabezado: 'Tipo de Pallet (código, ya existente)', campo: 'tipoPalletId', tipo: 'fk', requerido: true, fk: { externo: true, modelo: 'tipoPallet' } },
      { encabezado: 'Cajas por Pallet', campo: 'cajasPorPallet', tipo: 'entero', requerido: true },
    ],
  },
]

// ─── Registro: Carga de SOLO Recetas (formato de una sola hoja) ──────────────
//
// Cargador dedicado de recetas (feature "Carga de Recetas"). Formato NUEVO
// (2026-10-26): UNA sola hoja "Recetas", una fila por componente. Las columnas
// de cabecera (Embalaje, Descripción, Cantidad a Producir) se repiten en cada
// fila de la misma receta; el cargador agrupa por "Receta (código)". El
// Embalaje (tipo EMBALAJE) y los Componentes YA DEBEN EXISTIR como Artículos y
// se resuelven contra la BD. No se reutiliza el motor genérico: la validación y
// la agrupación viven en `carga-recetas.service.ts`.
//
// Campos SIN `fk` a propósito (se resuelven en el service, no por el motor) y
// `codigoUnicoGlobal: false` porque el código de receta se repite por diseño.
export const REGISTRO_RECETAS: HojaSpec[] = [
  {
    hoja: 'Recetas',
    modelo: 'receta',
    titulo: 'Recetas',
    descripcion:
      'Una fila por componente. Repite el código de receta y los datos de cabecera (Embalaje, Descripción, Cantidad a Producir) en cada fila de la misma receta. El Embalaje (tipo EMBALAJE) y los Componentes YA DEBEN EXISTIR como Artículos.',
    dependeDe: [],
    codigoUnicoGlobal: false,
    columnas: [
      { encabezado: 'Receta (código)', campo: 'recetaCod', tipo: 'texto', requerido: true, ayuda: 'Identifica la receta. Se repite en todas sus filas de componentes.' },
      // Cabecera: debe repetirse (y ser consistente) en CADA fila de la receta
      // → requerida a nivel de fila (CRF-002).
      { encabezado: 'Embalaje (código de Artículo tipo EMBALAJE)', campo: 'embalajeCod', tipo: 'texto', requerido: true, ayuda: 'Artículo tipo EMBALAJE ya existente. Repetir igual en todas las filas de la receta.' },
      { encabezado: 'Descripción', campo: 'descripcion', tipo: 'texto', requerido: true, ayuda: 'Repetir igual en todas las filas de la receta.' },
      { encabezado: 'Cantidad a Producir', campo: 'cantidadAProducir', tipo: 'decimal', requerido: true, ayuda: 'Repetir igual en todas las filas de la receta.' },
      { encabezado: 'Componente (código de Artículo)', campo: 'componenteCod', tipo: 'texto', requerido: true, ayuda: 'Material de Embalaje o Servicio ya existente.' },
      { encabezado: 'Cantidad a Consumir', campo: 'cantidadAConsumir', tipo: 'decimal', requerido: true },
    ],
  },
]

// ─── Registro SOLO para GENERAR el template de Recetas (con dropdown) ────────
//
// Agrega una hoja de SOLO REFERENCIA "Embalajes" (la llena el generador con los
// artículos tipo EMBALAJE de la empresa) y convierte la columna Embalaje de la
// hoja Recetas en un dropdown (`fk` externo que apunta a esa hoja). NO se usa
// para parsear: el parseo sigue con `REGISTRO_RECETAS` (solo hoja Recetas), de
// modo que la hoja de referencia NO es obligatoria al subir el archivo (si el
// usuario la borra o reutiliza un template viejo, la carga no falla). El parser
// trata `fk` igual que `texto` y las FK `externo` no se validan contra el
// archivo, así que el cargador resuelve el embalaje contra la BD igual que antes.
export const HOJA_REF_EMBALAJES: HojaSpec = {
  hoja: 'Embalajes',
  titulo: 'Embalajes (referencia)',
  descripcion: 'Artículos tipo EMBALAJE existentes. Copia el "Código" en la columna Embalaje de la hoja Recetas. No la edites.',
  dependeDe: [],
  soloReferencia: true,
  codigoUnicoGlobal: false,
  columnas: [
    { encabezado: 'Código', campo: 'codigo', tipo: 'texto' },
    { encabezado: 'Descripción', campo: 'descripcion', tipo: 'texto' },
  ],
}

export const REGISTRO_RECETAS_TEMPLATE: HojaSpec[] = [
  {
    ...REGISTRO_RECETAS[0],
    columnas: REGISTRO_RECETAS[0].columnas.map((c) =>
      c.campo === 'embalajeCod'
        ? { ...c, tipo: 'fk', fk: { hoja: 'Embalajes', externo: true, modelo: 'articulo' } }
        : c,
    ),
  },
  HOJA_REF_EMBALAJES,
]

// ─── Importación de líneas de un Movimiento (carga inicial de stock) ─────────
//
// Excel para llenar el DETALLE de un Movimiento (tipo ENTRADA, caso típico de
// carga inicial de stock) dejado en BORRADOR, para revisar y confirmar en la
// pantalla del Movimiento. UNA hoja `Lineas`, una fila por artículo:
// Artículo (código) · Cantidad · Precio Unitario. El artículo YA DEBE EXISTIR;
// el precio es obligatorio solo si el Tipo de Movimiento lo exige (se valida al
// importar, contra el movimiento real, no en el template).
export const REGISTRO_MOVIMIENTO_DETALLE: HojaSpec[] = [
  {
    hoja: 'Lineas',
    modelo: 'movimientoDetalle',
    titulo: 'Líneas',
    descripcion:
      'Una fila por artículo. El Artículo YA DEBE EXISTIR. El Precio Unitario es obligatorio solo si el Tipo de Movimiento lo exige.',
    dependeDe: [],
    codigoUnicoGlobal: false,
    columnas: [
      { encabezado: 'Artículo (código)', campo: 'articuloCod', tipo: 'texto', requerido: true, ayuda: 'Código de un Artículo ya existente.' },
      { encabezado: 'Cantidad', campo: 'cantidad', tipo: 'decimal', requerido: true, ayuda: 'Mayor a 0.' },
      { encabezado: 'Precio Unitario', campo: 'precioUnitario', tipo: 'decimal', ayuda: 'Obligatorio solo si el Tipo de Movimiento exige precio.' },
    ],
  },
]

// Registro SOLO para GENERAR el template (con dropdown + hoja de referencia
// Articulos). El parseo sigue usando `REGISTRO_MOVIMIENTO_DETALLE` (solo hoja
// Lineas), así la hoja de referencia NO es obligatoria al subir — mismo criterio
// que `REGISTRO_RECETAS_TEMPLATE`.
export const HOJA_REF_ARTICULOS: HojaSpec = {
  hoja: 'Articulos',
  titulo: 'Artículos (referencia)',
  descripcion: 'Artículos existentes. Copia el "Código" en la columna Artículo de la hoja Líneas. No la edites.',
  dependeDe: [],
  soloReferencia: true,
  codigoUnicoGlobal: false,
  columnas: [
    { encabezado: 'Código', campo: 'codigo', tipo: 'texto' },
    { encabezado: 'Descripción', campo: 'descripcion', tipo: 'texto' },
  ],
}

export const REGISTRO_MOVIMIENTO_DETALLE_TEMPLATE: HojaSpec[] = [
  {
    ...REGISTRO_MOVIMIENTO_DETALLE[0],
    columnas: REGISTRO_MOVIMIENTO_DETALLE[0].columnas.map((c) =>
      c.campo === 'articuloCod'
        ? { ...c, tipo: 'fk', fk: { hoja: 'Articulos', externo: true, modelo: 'articulo' } }
        : c,
    ),
  },
  HOJA_REF_ARTICULOS,
]

/** Orden topológico de carga (respeta `dependeDe`). */
export function ordenTopologico(hojas: HojaSpec[] = REGISTRO_MAESTROS): HojaSpec[] {
  const porNombre = new Map(hojas.map((h) => [h.hoja, h]))
  const visitado = new Set<string>()
  const orden: HojaSpec[] = []
  const visitar = (h: HojaSpec, cadena: string[]) => {
    if (visitado.has(h.hoja)) return
    if (cadena.includes(h.hoja)) throw new Error(`Dependencia circular: ${[...cadena, h.hoja].join(' -> ')}`)
    for (const dep of h.dependeDe) {
      const d = porNombre.get(dep)
      if (d) visitar(d, [...cadena, h.hoja])
    }
    visitado.add(h.hoja)
    orden.push(h)
  }
  for (const h of hojas) visitar(h, [])
  return orden
}

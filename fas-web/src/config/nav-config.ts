import { NavGroup } from '@/types';

// ─── Reglas de diseño del menú ────────────────────────────────────────────────
//
// 1. MANTENEDORES CENTRALIZADOS: los catálogos y maestros se acceden desde la
//    sección "Configuración", sin repetirlos en las secciones operativas.
//
// 2. MANTENEDORES GENERALES: los maestros transversales (geografía, fruta, parámetros,
//    operación general, configuración del sistema) viven en la sección "Gestión".
//
// 3. OPERACIONAL vs CATÁLOGO: los módulos de operación (Movimientos, Solicitudes, etc.)
//    son distintos de los catálogos que los parametrizan (Artículos, Tipos de Defecto…).
//
// ─────────────────────────────────────────────────────────────────────────────────

export const navGroups: NavGroup[] = [

  // ═══════════════════════════════════════════════════════════════════════════
  // INICIO
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Inicio',
    items: [
      {
        title: 'Dashboard',
        url: '/dashboard/overview',
        icon: 'dashboard',
        isActive: false,
        shortcut: ['d', 'd'],
        items: []
      }
    ]
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // GESTIÓN COMERCIAL
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Gestión Comercial',
    items: [
      {
        title: 'Ventas',
        url: '#',
        icon: 'ventas',
        isActive: false,
        items: [
          { title: 'Cierre Comercial',   url: '/dashboard/ventas/cierre',     icon: 'forms'   },
          { title: 'Embarques',         url: '/dashboard/ventas/embarques',  icon: 'post'    }
        ]
      },
      {
        title: 'Compras',
        url: '#',
        icon: 'compras',
        isActive: false,
        items: [
          { title: 'Solicitud de Inspección',    url: '/dashboard/compras/solicitudes',    icon: 'calidad' },
          { title: 'Órdenes de Compra',          url: '/dashboard/compras/ordenes',         icon: 'post'    },
          { title: 'Instructivo de Embalaje',    url: '/dashboard/compras/instructivo-embalaje', icon: 'forms' },
          { title: 'Recepción de Stock',         url: '/dashboard/compras/recepciones',    icon: 'bodega'  }
        ]
      },
      // Facturación y Cobranza pasa a ser submódulo de Gestión Comercial
      // (2026-10-07), ya no un grupo propio.
      {
        title: 'Facturación y Cobranza',
        url: '#',
        icon: 'billing',
        isActive: false,
        items: [
          { title: 'Facturación Exportación', url: '/dashboard/facturacion/exportacion',   icon: 'post'    },
          { title: 'Facturación Nacional',    url: '/dashboard/facturacion/nacional',      icon: 'post'    },
          { title: 'Generador DTE',           url: '/dashboard/facturacion/generador-dte', icon: 'post'    },
          { title: 'Monitor DTE',             url: '/dashboard/facturacion/monitor-dte',   icon: 'search'  },
          { title: 'Cobranza / CRM',          url: '/dashboard/facturacion/cobranza',      icon: 'billing' }
        ]
      }
    ]
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // OPERACIONES
  // Mantenedores propios: Artículo · Receta · TipoMovimiento
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Operaciones',
    items: [
      {
        title: 'Materiales',
        url: '#',
        icon: 'materiales',
        isActive: false,
        items: [
          { title: 'Orden de Compra de Materiales', url: '/dashboard/operaciones/materiales/ordenes-compra', icon: 'post'           },
          { title: 'Movimientos de Materiales',      url: '/dashboard/operaciones/movimientos',    icon: 'tiposMovimiento' },
          { title: 'Proforma de Venta', url: '/dashboard/operaciones/materiales/proformas', icon: 'billing' }
        ]
      }
    ]
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // GESTIÓN PRODUCTORES
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Gestión Productores',
    items: [
      { title: 'Productores',           url: '/dashboard/productores',           icon: 'teams'        },
      { title: 'Proforma de Servicio',  url: '/dashboard/productores/proformas', icon: 'billing'      },
      { title: 'Solicitud de Pago',     url: '/dashboard/productores/pagos',     icon: 'trendingDown' },
      {
        title: 'Liquidaciones',
        url: '#',
        icon: 'billing',
        isActive: false,
        items: [
          { title: 'Liquidación Clientes',  url: '/dashboard/liquidaciones/clientes',       icon: 'trendingUp', disabled: true },
          { title: 'Ajustes de Precios',    url: '/dashboard/liquidaciones/ajustes-precios', icon: 'adjustments', disabled: true },
          { title: 'Liquidación Productor', url: '/dashboard/liquidaciones/productores',    icon: 'post', disabled: true       }
        ]
      }
    ]
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CALIDAD — ítems operativos directos (sin grupo wrapper).
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Calidad',
    items: [
      {
        title: 'Inspección de Compra',
        url: '/dashboard/calidad/inspeccion-compra',
        icon: 'calidad',
        isActive: false,
        items: []
      },
      {
        title: 'Calificación de Pallets',
        url: '/dashboard/operaciones/pallets',
        icon: 'bodega',
        isActive: false,
        items: []
      },
      {
        title: 'Reclamos',
        url: '/dashboard/calidad/reclamos',
        icon: 'warning',
        isActive: false,
        items: []
      }
    ]
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // FINANZAS — ítems directos (sin repetir "Finanzas › Finanzas")
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Finanzas',
    items: [
      { title: 'Gestión de Costos', url: '/dashboard/finanzas/costos',      icon: 'trendingDown', isActive: false, items: [], disabled: true },
      { title: 'Gestión de Pagos',  url: '/dashboard/finanzas/pagos',       icon: 'billing',      isActive: false, items: [], disabled: true }
    ]
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // REPORTES
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Reportes',
    items: [
      { title: 'Stock Fruta',          url: '/dashboard/reportes/stock-fruta',       icon: 'bodega',     isActive: false, items: [] },
      { title: 'Kardex de Materiales', url: '/dashboard/reportes/kardex-materiales', icon: 'materiales', isActive: false, items: [] },
      { title: 'Stock por Receta',     url: '/dashboard/reportes/stock-materiales',  icon: 'recetas',    isActive: false, items: [] },
      { title: 'Stock de Materiales',  url: '/dashboard/reportes/saldos-materiales', icon: 'materiales', isActive: false, items: [] },
      { title: 'Gestión de Riesgo',    url: '/dashboard/reportes/gestion-riesgo',    icon: 'warning',    isActive: false, items: [] }
    ]
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CONFIGURACIÓN — hub central de todos los mantenedores, agrupados por área
  //
  // Cada subsección centraliza los maestros de su área para que el administrador
  // tenga acceso directo desde un único punto.
  // ═══════════════════════════════════════════════════════════════════════════
  {
    label: 'Configuración',
    items: [

      // ── Herramientas ─────────────────────────────────────────────────────
      {
        title: 'Herramientas',
        url: '#',
        icon: 'settings',
        isActive: false,
        items: [
          { title: 'Carga Masiva de Maestros', url: '/dashboard/configuracion/carga-masiva', icon: 'upload' },
          { title: 'Correos Enviados',         url: '/dashboard/configuracion/correos-enviados', icon: 'page' },
          { title: 'Auditoría',                url: '/dashboard/configuracion/auditoria',        icon: 'page' }
        ]
      },

      // ── Gestión Comercial ────────────────────────────────────────────────
      {
        title: 'Gestión Comercial',
        url: '#',
        icon: 'ventas',
        isActive: false,
        items: [
          { title: 'Entidades',         url: '/dashboard/configuracion/entidades',      icon: 'teams'   },
          { title: 'Grupos de Mercado', url: '/dashboard/configuracion/grupos-mercado', icon: 'page'    },
          { title: 'Mercados',          url: '/dashboard/configuracion/mercados',        icon: 'page'    },
          { title: 'Tipos de Embarque', url: '/dashboard/configuracion/tipos-embarque', icon: 'page'    },
          { title: 'Tipos de Contenedor', url: '/dashboard/configuracion/tipos-contenedor', icon: 'page'  },
          { title: 'Puertos',           url: '/dashboard/configuracion/puertos',         icon: 'page'    },
          { title: 'Formas de Pago',    url: '/dashboard/configuracion/formas-pago',    icon: 'billing' },
          { title: 'Condiciones de Pago', url: '/dashboard/configuracion/condiciones-pago', icon: 'billing' },
          { title: 'Cláusulas de Venta (Incoterm)', url: '/dashboard/configuracion/clausulas-venta', icon: 'adjustments' }
        ]
      },

      // ── Materiales ───────────────────────────────────────────────────────
      {
        title: 'Materiales',
        url: '#',
        icon: 'materiales',
        isActive: false,
        items: [
          { title: 'Entidades',  url: '/dashboard/configuracion/entidades', icon: 'teams'   },
          { title: 'Artículos',  url: '/dashboard/configuracion/articulos', icon: 'product' },
          { title: 'Recetas',    url: '/dashboard/configuracion/recetas',   icon: 'recetas' },
          { title: 'Cajas por Pallet', url: '/dashboard/configuracion/cajas-por-pallet', icon: 'product' },
          { title: 'Carga de Recetas', url: '/dashboard/configuracion/carga-recetas', icon: 'upload' }
        ]
      },

      // ── Operaciones ──────────────────────────────────────────────────────
      {
        title: 'Operaciones',
        url: '#',
        icon: 'adjustments',
        isActive: false,
        items: [
          { title: 'Entidades',           url: '/dashboard/configuracion/entidades',         icon: 'teams'           },
          { title: 'Artículos',           url: '/dashboard/configuracion/articulos',         icon: 'product'         },
          { title: 'Recetas',             url: '/dashboard/configuracion/recetas',           icon: 'recetas'         },
          { title: 'Tipos de Movimiento', url: '/dashboard/configuracion/tipos-movimiento',  icon: 'tiposMovimiento' }
        ]
      },

      // ── Gestión Productores ──────────────────────────────────────────────
      {
        title: 'Gestión Productores',
        url: '#',
        icon: 'teams',
        isActive: false,
        items: [
          { title: 'Entidades',                url: '/dashboard/configuracion/entidades',              icon: 'teams'   },
          { title: 'Conceptos de Liquidación', url: '/dashboard/configuracion/conceptos-liquidacion', icon: 'forms'   },
          { title: 'Conceptos Cta. Cte.',      url: '/dashboard/configuracion/conceptos-cta-cte',     icon: 'billing' },
          { title: 'Matriz de Costos',         url: '/dashboard/configuracion/matriz-costos',         icon: 'billing', disabled: true }
        ]
      },

      // ── Calidad ──────────────────────────────────────────────────────────
      {
        title: 'Calidad',
        url: '#',
        icon: 'calidad',
        isActive: false,
        items: [
          { title: 'Grupos de Defecto',      url: '/dashboard/configuracion/grupos-defecto',           icon: 'page'  },
          { title: 'Defectos',               url: '/dashboard/configuracion/defectos',                 icon: 'page'  },
          { title: 'Indicadores Madurez',url: '/dashboard/configuracion/caracteristicas-madurez',  icon: 'forms' },
          { title: 'Otros Indicadores',      url: '/dashboard/configuracion/otros-indicadores',        icon: 'forms' },
          { title: 'Notas de Calidad',       url: '/dashboard/configuracion/notas-calidad',            icon: 'page'  },
          { title: 'Notas de Condición',     url: '/dashboard/configuracion/notas-condicion',          icon: 'page'  },
          { title: 'Tipos de Reclamo',       url: '/dashboard/configuracion/tipos-reclamo',            icon: 'page'  }
        ]
      },

      // ── Gestión del Riesgo ──────────────────────────────────────────────
      {
        title: 'Gestión del Riesgo',
        url: '#',
        icon: 'warning',
        isActive: false,
        items: [
          { title: 'Escalas de Calificación', url: '/dashboard/configuracion/riesgo/escalas',      icon: 'page', disabled: true        },
          { title: 'Ponderadores',            url: '/dashboard/configuracion/riesgo/ponderadores', icon: 'adjustments', disabled: true },
          { title: 'Tasa Financiera Mensual', url: '/dashboard/configuracion/riesgo/tasa-mensual', icon: 'billing', disabled: true     },
          { title: 'Configuración del Score', url: '/dashboard/configuracion/riesgo/score',         icon: 'settings', disabled: true    }
        ]
      },

      // ── Geográfico ──────────────────────────────────────────────────────
      {
        title: 'Geográfico',
        url: '#',
        icon: 'page',
        isActive: false,
        items: [
          { title: 'Zonas',      url: '/dashboard/configuracion/zonas',      icon: 'page' },
          { title: 'Países',     url: '/dashboard/configuracion/paises',     icon: 'page' },
          { title: 'Regiones',   url: '/dashboard/configuracion/regiones',   icon: 'page' },
          { title: 'Provincias', url: '/dashboard/configuracion/provincias', icon: 'page' },
          { title: 'Comunas',    url: '/dashboard/configuracion/comunas',    icon: 'page' }
        ]
      },

      // ── Operación general ────────────────────────────────────────────────
      {
        title: 'Operación',
        url: '#',
        icon: 'operaciones',
        isActive: false,
        items: [
          { title: 'Tipos de Pallet',     url: '/dashboard/configuracion/tipos-pallet',     icon: 'page'        },
          { title: 'Etiquetas',           url: '/dashboard/configuracion/etiquetas',        icon: 'page'        },
          { title: 'Alturas',             url: '/dashboard/configuracion/alturas',           icon: 'page'        },
          { title: 'Tipos de Producción', url: '/dashboard/configuracion/tipos-produccion', icon: 'adjustments' }
        ]
      },

      // ── Fruta ────────────────────────────────────────────────────────────
      {
        title: 'Fruta',
        url: '#',
        icon: 'leaf',
        isActive: false,
        items: [
          { title: 'Especies',           url: '/dashboard/configuracion/especies',         icon: 'leaf' },
          { title: 'Grupos de Variedad', url: '/dashboard/configuracion/grupos-variedad',  icon: 'page' },
          { title: 'Variedades',         url: '/dashboard/configuracion/variedades',       icon: 'page' },
          { title: 'Categorías',         url: '/dashboard/configuracion/categorias',       icon: 'page' },
          { title: 'Calibres',           url: '/dashboard/configuracion/calibres',         icon: 'page' }
        ]
      },

      // ── Sistema ──────────────────────────────────────────────────────────
      {
        title: 'Sistema',
        url: '#',
        icon: 'settings',
        isActive: false,
        items: [
          { title: 'Empresas',              url: '/dashboard/configuracion/empresas',          icon: 'building'        },
          { title: 'Usuarios',              url: '/dashboard/configuracion/usuarios',          icon: 'user2'           },
          { title: 'Perfiles',              url: '/dashboard/configuracion/perfiles',          icon: 'lock'            },
          { title: 'Bodegas',               url: '/dashboard/configuracion/bodegas',           icon: 'bodega'          },
          { title: 'Unidades de Medida',    url: '/dashboard/configuracion/unidades-medida',   icon: 'page'            },
          { title: 'Tipos de Movimiento',   url: '/dashboard/configuracion/tipos-movimiento',  icon: 'tiposMovimiento' },
          { title: 'Temporadas',            url: '/dashboard/configuracion/temporadas',        icon: 'calendar'        },
          { title: 'Monedas',               url: '/dashboard/configuracion/monedas',           icon: 'billing'         },
          { title: 'Tipos de Parámetro',    url: '/dashboard/configuracion/tipos-parametro',   icon: 'page'            },
          { title: 'Parámetros',            url: '/dashboard/configuracion/parametros',        icon: 'adjustments'     },
          { title: 'Prefijos de Código',    url: '/dashboard/configuracion/prefijos-codigo',   icon: 'adjustments'     },
          { title: 'Templates de Carga',    url: '/dashboard/configuracion/templates-carga',   icon: 'forms'           },
          { title: 'Integraciones',         url: '/dashboard/configuracion/integraciones',     icon: 'externalLink'    },
          { title: 'Carga Asistida',        url: '/dashboard/configuracion/carga-asistida',    icon: 'sparkles'        }
        ]
      },

      // ── Mi Cuenta ────────────────────────────────────────────────────────
      {
        title: 'Mi Cuenta',
        url: '#',
        icon: 'account',
        isActive: false,
        items: [
          { title: 'Perfil',         url: '/dashboard/profile',       icon: 'profile',     shortcut: ['m', 'm'] },
          { title: 'Notificaciones', url: '/dashboard/notifications', icon: 'notification' }
        ]
      }
    ]
  }
];

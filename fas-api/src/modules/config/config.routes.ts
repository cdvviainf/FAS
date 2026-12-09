import type { FastifyInstance } from 'fastify'
import { makeControllers, getTemporadaPredeterminada, getMiMenu, getMisEmpresas } from './config.controller.js'
import type { MantenedorConfig } from './config.types.js'
import { requireAuth, requireLevel, requireAnyLevel } from '../../plugins/auth-guard.js'
import { perfilesRoutes } from './perfiles/perfiles.routes.js'
import { usuariosRoutes } from './usuarios/usuarios.routes.js'
import { entidadesRoutes } from './entidades/entidades.routes.js'
import { empresasRoutes } from './empresas/empresas.routes.js'
import { correoRoutes } from './correo/correo.routes.js'
import { conceptosLiquidacionRoutes } from './conceptos-liquidacion/conceptos-liquidacion.routes.js'
import { condicionesPagoRoutes } from './condiciones-pago/condiciones-pago.routes.js'
import { prefijosCodigoRoutes } from './prefijos-codigo/prefijos-codigo.routes.js'
import { templatesCargaRoutes } from './templates-carga/templates-carga.routes.js'
import { notasCalidadRoutes } from './notas-calidad/notas-calidad.routes.js'
import { notasCondicionRoutes } from './notas-condicion/notas-condicion.routes.js'
import { integracionesRoutes } from './integraciones/integraciones.routes.js'
import { cargaMaestrosRoutes } from './carga-maestros/carga-maestros.routes.js'
import { cargaEntidadesDetalleRoutes } from './carga-entidades-detalle/carga-entidades-detalle.routes.js'
import { cajasPorPalletRoutes } from './cajas-por-pallet/cajas-por-pallet.routes.js'
import { especiesImagenRoutes } from './especies-imagen/especies-imagen.routes.js'
import { clientesApiRoutes } from './clientes-api/clientes-api.routes.js'

// Un permiso (ItemMenu) por mantenedor (2026-10-07): `itemCodigo` reemplaza al
// genérico CONFIG_MANTENEDORES. Los códigos coinciden con el seed de ItemMenu.
const MANTENEDORES: MantenedorConfig[] = [
  // Lectura también para Ventas (2026-12-07): País de Destino en Cierre y Embarque.
  { modelo: 'pais', prefixRuta: 'paises', label: 'País', itemCodigo: 'CONFIG_PAISES', tienePaisOrigen: true, schemaKey: 'pais', lecturaItemsAdicionales: ['VENTAS_EMBARQUES', 'VENTAS_NV'] },
  { modelo: 'zona', prefixRuta: 'zonas', label: 'Zona', itemCodigo: 'CONFIG_ZONAS' },
  { modelo: 'grupoMercado', prefixRuta: 'grupos-mercado', label: 'Grupo de Mercado', itemCodigo: 'CONFIG_GRUPOS_MERCADO' },
  { modelo: 'tipoEmbarque', prefixRuta: 'tipos-embarque', label: 'Tipo de Embarque', itemCodigo: 'CONFIG_TIPOS_EMBARQUE', schemaKey: 'tipoEmbarque' },
  // Tipo de Contenedor (2026-11-26): catálogo global; lectura para Embarques (combo de la reserva).
  { modelo: 'tipoContenedor', prefixRuta: 'tipos-contenedor', label: 'Tipo de Contenedor', itemCodigo: 'CONFIG_TIPOS_CONTENEDOR', lecturaItemsAdicionales: ['VENTAS_EMBARQUES'] },
  // Lectura para Cierre (Forma de pago, 2026-11-06) y OC, que la usan como combo.
  { modelo: 'formaPago', prefixRuta: 'formas-pago', label: 'Forma de Pago', itemCodigo: 'CONFIG_FORMAS_PAGO', lecturaItemsAdicionales: ['VENTAS_NV', 'COMPRAS_OC'] },
  { modelo: 'unidadMedida', prefixRuta: 'unidades-medida', label: 'Unidad de Medida', itemCodigo: 'CONFIG_UNIDADES_MEDIDA' },
  { modelo: 'tipoPallet', prefixRuta: 'tipos-pallet', label: 'Tipo de Pallet', itemCodigo: 'CONFIG_TIPOS_PALLET' },
  { modelo: 'etiqueta', prefixRuta: 'etiquetas', label: 'Etiqueta', itemCodigo: 'CONFIG_ETIQUETAS' },
  { modelo: 'altura', prefixRuta: 'alturas', label: 'Altura', itemCodigo: 'CONFIG_ALTURAS' },
  { modelo: 'tipoProduccion', prefixRuta: 'tipos-produccion', label: 'Tipo de Producción', itemCodigo: 'CONFIG_TIPOS_PRODUCCION' },
  { modelo: 'tipoParametro', prefixRuta: 'tipos-parametro', label: 'Tipo de Parámetro', itemCodigo: 'CONFIG_TIPOS_PARAMETRO' },
  // Catálogo de defectos (2026-10-06): 2 niveles GrupoDefecto -> Defecto.
  // GrupoDefecto es mantenedor plano (sin FK); Defecto tiene FK + especies N:M.
  { modelo: 'grupoDefecto', prefixRuta: 'grupos-defecto', label: 'Grupo de Defecto', itemCodigo: 'CONFIG_GRUPOS_DEFECTO' },
  // Sin FK
  { modelo: 'region', prefixRuta: 'regiones', label: 'Región', itemCodigo: 'CONFIG_REGIONES' },
  // Lectura para el filtro por especie de los listados (2026-12-09).
  { modelo: 'especie', prefixRuta: 'especies', label: 'Especie', itemCodigo: 'CONFIG_ESPECIES', schemaKey: 'especie', lecturaItemsAdicionales: ['COMPRAS_OC', 'COMPRAS_INSTRUCTIVO', 'COMPRAS_RECEPCION', 'COMPRAS_SOLICITUDES', 'CAL_SOLICITUDES', 'VENTAS_NV', 'VENTAS_EMBARQUES'] },
  // Con FK
  { modelo: 'provincia', prefixRuta: 'provincias', label: 'Provincia', itemCodigo: 'CONFIG_PROVINCIAS', schemaKey: 'provincia' },
  { modelo: 'comuna', prefixRuta: 'comunas', label: 'Comuna', itemCodigo: 'CONFIG_COMUNAS', schemaKey: 'comuna' },
  { modelo: 'grupoVariedad', prefixRuta: 'grupos-variedad', label: 'Grupo de Variedad', itemCodigo: 'CONFIG_GRUPOS_VARIEDAD', schemaKey: 'grupoVariedad' },
  { modelo: 'variedad', prefixRuta: 'variedades', label: 'Variedad', itemCodigo: 'CONFIG_VARIEDADES', schemaKey: 'variedad' },
  { modelo: 'defecto', prefixRuta: 'defectos', label: 'Defecto', itemCodigo: 'CONFIG_DEFECTOS', schemaKey: 'defecto' },
  // Indicadores de Madurez (ex Características de calidad/madurez, 2026-10-26): FK UnidadMedida + especies N:M.
  // Separados por grupo (2026-12-03), cada uno con su permiso: Madurez (Firmeza,
  // Brix) y Otros Indicadores (Temperatura…). Misma tabla, filtroFijo por grupo.
  { modelo: 'caracteristicaMadurez', prefixRuta: 'caracteristicas-madurez', label: 'Indicadores de Madurez', itemCodigo: 'CONFIG_CARACTERISTICAS_MADUREZ', schemaKey: 'caracteristicaMadurez', filtroFijo: { grupo: 'MADUREZ' } },
  { modelo: 'caracteristicaMadurez', prefixRuta: 'otros-indicadores', label: 'Otros Indicadores', itemCodigo: 'CONFIG_OTROS_INDICADORES', schemaKey: 'caracteristicaMadurez', filtroFijo: { grupo: 'OTRAS' } },
  { modelo: 'categoria', prefixRuta: 'categorias', label: 'Categoría', itemCodigo: 'CONFIG_CATEGORIAS', schemaKey: 'categoria' },
  { modelo: 'calibre', prefixRuta: 'calibres', label: 'Calibre', itemCodigo: 'CONFIG_CALIBRES', schemaKey: 'calibre' },
  { modelo: 'parametro', prefixRuta: 'parametros', label: 'Parámetro', itemCodigo: 'CONFIG_PARAMETROS', schemaKey: 'parametro' },
  // Extraído de Parametro (2026-09-30): Cláusula de Venta / Incoterm.
  { modelo: 'clausulaVenta', prefixRuta: 'clausulas-venta', label: 'Cláusula de Venta', itemCodigo: 'CONFIG_CLAUSULAS_VENTA', schemaKey: 'clausulaVenta' },
  { modelo: 'tipoReclamo', prefixRuta: 'tipos-reclamo', label: 'Tipo de Reclamo', itemCodigo: 'CONFIG_TIPOS_RECLAMO', schemaKey: 'tipoReclamo' },
  { modelo: 'mercado', prefixRuta: 'mercados', label: 'Mercado', itemCodigo: 'CONFIG_MERCADOS', schemaKey: 'mercado' },
  // Lote 3
  // Lectura también para Ventas (2026-12-07): el Cierre (Puerto de Destino) y el
  // Embarque (Puerto de Destino oficial + Puerto de Embarque) eligen puertos.
  { modelo: 'puerto', prefixRuta: 'puertos', label: 'Puerto', itemCodigo: 'CONFIG_PUERTOS', schemaKey: 'puerto', lecturaItemsAdicionales: ['VENTAS_EMBARQUES', 'VENTAS_NV'] },
  { modelo: 'moneda', prefixRuta: 'monedas', label: 'Moneda', itemCodigo: 'CONFIG_MONEDAS', schemaKey: 'moneda', lecturaItemsAdicionales: ['GENERADOR_DTE'] },
  { modelo: 'conceptoCtaCte', prefixRuta: 'conceptos-cta-cte', label: 'Concepto Cta. Cte.', itemCodigo: 'CONFIG_CONCEPTOS_CTA_CTE', schemaKey: 'conceptoCtaCte', lecturaItemsAdicionales: ['PROD_SOLICITUD_PAGO_CONFIRMAR'] },
  // Lote 4
  // Temporada: concepto de temporalidad de todas las transacciones → la lee
  // cualquier usuario autenticado (selector global, filtros por temporada).
  // Administrarla sigue exigiendo CONFIG_TEMPORADAS TOTAL (2026-11-08).
  { modelo: 'temporada', prefixRuta: 'temporadas', label: 'Temporada', itemCodigo: 'CONFIG_TEMPORADAS', schemaKey: 'temporada', lecturaAutenticados: true },
  { modelo: 'bodega', prefixRuta: 'bodegas', label: 'Bodega', itemCodigo: 'CONFIG_BODEGAS', schemaKey: 'bodega' },
]

export async function configRoutes(app: FastifyInstance) {
  // Módulos de seguridad: perfiles, usuarios e ítems de menú
  await app.register(perfilesRoutes)
  await app.register(usuariosRoutes)
  await app.register(entidadesRoutes)
  await app.register(empresasRoutes)
  await app.register(correoRoutes)
  await app.register(conceptosLiquidacionRoutes)
  await app.register(condicionesPagoRoutes)
  await app.register(prefijosCodigoRoutes)
  await app.register(templatesCargaRoutes)
  await app.register(notasCalidadRoutes)
  await app.register(notasCondicionRoutes)
  await app.register(integracionesRoutes)
  await app.register(clientesApiRoutes)
  await app.register(cargaMaestrosRoutes)
  await app.register(cargaEntidadesDetalleRoutes)
  await app.register(cajasPorPalletRoutes)
  await app.register(especiesImagenRoutes)

  // Menú accesible del usuario autenticado
  app.get('/me/menu', { preHandler: [requireAuth] }, getMiMenu)

  // Empresas accesibles del usuario autenticado (multi-empresa, Fase 1)
  app.get('/me/empresas', { preHandler: [requireAuth] }, getMisEmpresas)

  // Ruta especial: temporada predeterminada (antes del loop para evitar que :id capture "predeterminada")
  // Cualquier usuario autenticado (temporada = concepto transversal, 2026-11-08).
  app.get('/temporadas/predeterminada', { preHandler: [requireAuth] }, getTemporadaPredeterminada)

  for (const cfg of MANTENEDORES) {
    const ctrl = makeControllers(cfg.modelo, cfg.schemaKey, cfg.filtroFijo)
    const item = cfg.itemCodigo
    // Guard de LECTURA: itemCodigo propio + eventuales ítems de otros módulos que
    // solo consumen el maestro como combo (lecturaItemsAdicionales).
    const guardLectura = cfg.lecturaItemsAdicionales?.length
      ? requireAnyLevel([item, ...cfg.lecturaItemsAdicionales], 'LECTURA')
      : requireLevel(item, 'LECTURA')
    // lecturaAutenticados: basta con estar autenticado para leer.
    const preLectura = cfg.lecturaAutenticados ? [requireAuth] : [requireAuth, guardLectura]

    app.get(`/${cfg.prefixRuta}`, { preHandler: preLectura }, ctrl.list)
    app.get(`/${cfg.prefixRuta}/:id`, { preHandler: preLectura }, ctrl.getById)
    app.post(`/${cfg.prefixRuta}`, { preHandler: [requireAuth, requireLevel(item, 'TOTAL')] }, ctrl.create)
    app.patch(`/${cfg.prefixRuta}/:id`, { preHandler: [requireAuth, requireLevel(item, 'TOTAL')] }, ctrl.update)
    app.delete(`/${cfg.prefixRuta}/:id`, { preHandler: [requireAuth, requireLevel(item, 'TOTAL')] }, ctrl.remove)
  }
}

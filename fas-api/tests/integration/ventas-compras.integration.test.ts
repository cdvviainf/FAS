import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../src/lib/prisma.js'
import { empresaContext } from '../../src/lib/empresa-context.js'
import {
  crearNotaVenta as crearNotaVentaSvc,
  agregarDetalle as agregarDetalleSvc,
  actualizarNotaVenta as actualizarNotaVentaSvc,
  eliminarNotaVenta as eliminarNotaVentaSvc,
  actualizarDetalle as actualizarDetalleSvc,
  eliminarDetalle as eliminarDetalleSvc,
  listarNotasVenta as listarNotasVentaSvc,
} from '../../src/modules/ventas/notas-venta/notas-venta.service.js'
import { crearInstructivo as crearInstructivoSvc } from '../../src/modules/compras/instructivo-embalaje/instructivo-embalaje.service.js'
import {
  crearOrdenCompra as crearOrdenCompraSvc,
  actualizarOrdenCompra as actualizarOrdenCompraSvc,
  eliminarOrdenCompra as eliminarOrdenCompraSvc,
  obtenerOrdenCompra as obtenerOrdenCompraSvc,
  agregarLinea as agregarLineaSvc,
  actualizarLinea as actualizarLineaSvc,
  eliminarLinea as eliminarLineaSvc,
  obtenerDisponibilidadCierre as obtenerDisponibilidadCierreSvc,
  elegibilidadCierres as elegibilidadCierresSvc,
  vincularLineaCierre as vincularLineaCierreSvc,
  actualizarPrecioLinea as actualizarPrecioLineaSvc,
  listarOpcionesSolicitudInspeccion as listarOpcionesSolicitudInspeccionSvc,
} from '../../src/modules/compras/ordenes-compra/ordenes-compra.service.js'
import {
  crearSolicitud as crearSolicitudSvc,
  notificarSolicitud as notificarSolicitudSvc,
  guardarCierreBorrador as guardarCierreBorradorSvc,
  cerrarSolicitud as cerrarSolicitudSvc,
} from '../../src/modules/calidad/solicitudes/solicitudes.service.js'
import type { NotaVentaCreateInput, NotaVentaUpdateInput, NotaVentaDetalleCreateInput } from '../../src/modules/ventas/notas-venta/notas-venta.types.js'
import type { InstructivoEmbalajeCreateInput } from '../../src/modules/compras/instructivo-embalaje/instructivo-embalaje.types.js'
import type {
  OrdenCompraCreateInput,
  OrdenCompraUpdateInput,
  OrdenCompraLineaCreateInput,
  OrdenCompraLineaUpdateInput,
} from '../../src/modules/compras/ordenes-compra/ordenes-compra.types.js'
import type { SolicitudCreateBody } from '../../src/modules/calidad/solicitudes/solicitudes.schema.js'

// NotaVenta/InstructivoEmbalaje son por-empresa desde Fase 3 (lote Ventas) —
// sus repos crean la fila DENTRO de un prisma.$transaction(), y
// getEmpresaIdActual() ahí devuelve null cuando el contexto ALS se estableció
// vía `entrarContextoEmpresa` (enterWith) en el beforeEach: Codex demostró
// que enterWith no se propaga de forma confiable a través del límite de una
// transacción de Prisma (FAS-EMP-F3-VEN, tests ronda 2). Se envuelve cada
// llamada individualmente en `.run()` en vez de depender del beforeEach
// compartido — mismo patrón ya usado en el lote Calidad/Materiales.
async function crearNotaVenta(empresaId: number, body: NotaVentaCreateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => crearNotaVentaSvc(body, userId))
}
async function actualizarNotaVenta(empresaId: number, id: number, body: NotaVentaUpdateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => actualizarNotaVentaSvc(id, body, userId))
}
async function eliminarNotaVenta(empresaId: number, id: number, userId: string) {
  return empresaContext.run({ empresaId }, () => eliminarNotaVentaSvc(id, userId))
}
async function agregarDetalle(empresaId: number, notaVentaId: number, body: NotaVentaDetalleCreateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => agregarDetalleSvc(notaVentaId, body, userId))
}
async function crearInstructivo(empresaId: number, body: InstructivoEmbalajeCreateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => crearInstructivoSvc(body, userId))
}
async function actualizarDetalleNV(empresaId: number, notaVentaId: number, detalleId: number, body: NotaVentaDetalleCreateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => actualizarDetalleSvc(notaVentaId, detalleId, body, userId))
}
async function eliminarDetalleNV(empresaId: number, notaVentaId: number, detalleId: number, userId: string) {
  return empresaContext.run({ empresaId }, () => eliminarDetalleSvc(notaVentaId, detalleId, userId))
}
async function listarNotasVenta(empresaId: number, userId: string) {
  return empresaContext.run({ empresaId }, () => listarNotasVentaSvc(1, 20, userId))
}

// OrdenCompra es por-empresa desde Fase 3 (lote Compras) — createOrdenCompra
// usa prisma.$transaction() internamente, mismo caso que NotaVenta arriba:
// se envuelve proactivamente en `.run()` en vez de depender del beforeEach
// compartido (enterWith), aplicando la lección del lote Ventas antes de que
// Codex tuviera que encontrarla de nuevo.
async function crearOrdenCompra(empresaId: number, body: OrdenCompraCreateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => crearOrdenCompraSvc(body, userId))
}
async function actualizarOrdenCompra(empresaId: number, id: number, body: OrdenCompraUpdateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => actualizarOrdenCompraSvc(id, body, userId))
}
async function eliminarOrdenCompra(empresaId: number, id: number, userId: string) {
  return empresaContext.run({ empresaId }, () => eliminarOrdenCompraSvc(id, userId))
}
async function obtenerOrdenCompra(empresaId: number, id: number) {
  return empresaContext.run({ empresaId }, () => obtenerOrdenCompraSvc(id))
}
async function agregarLinea(empresaId: number, ordenCompraId: number, body: OrdenCompraLineaCreateInput) {
  return empresaContext.run({ empresaId }, () => agregarLineaSvc(ordenCompraId, body))
}
async function actualizarLinea(empresaId: number, ordenCompraId: number, lineaId: number, body: OrdenCompraLineaUpdateInput) {
  return empresaContext.run({ empresaId }, () => actualizarLineaSvc(ordenCompraId, lineaId, body))
}
async function eliminarLineaOc(empresaId: number, ordenCompraId: number, lineaId: number) {
  return empresaContext.run({ empresaId }, () => eliminarLineaSvc(ordenCompraId, lineaId, 'test'))
}
async function actualizarPrecioLinea(empresaId: number, ordenCompraId: number, lineaId: number, precio: number) {
  return empresaContext.run({ empresaId }, () => actualizarPrecioLineaSvc(ordenCompraId, lineaId, precio))
}
async function vincularLineaCierre(empresaId: number, ordenCompraId: number, lineaId: number, notaVentaDetalleId: number | null) {
  return empresaContext.run({ empresaId }, () => vincularLineaCierreSvc(ordenCompraId, lineaId, notaVentaDetalleId))
}
async function obtenerDisponibilidadCierre(empresaId: number, notaVentaId: number) {
  return empresaContext.run({ empresaId }, () => obtenerDisponibilidadCierreSvc(notaVentaId))
}
async function elegibilidadCierres(empresaId: number, ordenCompraId: number, notaVentaIds: number[]) {
  return empresaContext.run({ empresaId }, () => elegibilidadCierresSvc(ordenCompraId, notaVentaIds))
}

// SolicitudInspeccion: la OC exige una Aprobada de tipo Compra (compras.md
// §4.2) — se crea/notifica/cierra una en `crearFixtures()` para que los
// tests de OC de este archivo puedan referenciarla.
async function crearSolicitudInspeccion(empresaId: number, body: SolicitudCreateBody, userId: string) {
  return empresaContext.run({ empresaId }, () => crearSolicitudSvc(body, userId))
}
async function notificarSolicitudInspeccion(empresaId: number, id: number, userId: string) {
  return empresaContext.run({ empresaId }, () => notificarSolicitudSvc(id, userId))
}
async function cerrarSolicitudInspeccion(
  empresaId: number,
  solicitud: Awaited<ReturnType<typeof crearSolicitudSvc>>,
  resultado: 'APROBADA' | 'RECHAZADA',
  userId: string,
  asignadoUserId: string,
) {
  await empresaContext.run({ empresaId }, () => guardarCierreBorradorSvc(solicitud.id, {
    comentarios: 'OK',
    fechaHora: new Date('2026-08-01T15:00:00Z').toISOString(),
    acudeIds: [asignadoUserId],
    lineas: solicitud.lineas.map((linea) => ({ solicitudLineaId: linea.id, veredicto: resultado })),
  }, userId, true))
  return empresaContext.run({ empresaId }, () => cerrarSolicitudSvc(solicitud.id, {}, userId, true))
}

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de Ventas/Compras requieren fas_test; recibido "${databaseName}"`)
}

async function limpiarDatos() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "orden_compra_linea",
      "orden_compra_cuota_pago",
      "ordenes_compra",
      "condicion_pago_cuota",
      "condiciones_pago",
      "instructivo_embalaje_detalle",
      "instructivos_embalaje",
      "notas_venta_detalle",
      "notas_venta",
      "articulos",
      "etiquetas",
      "tipos_pallet",
      "alturas",
      "calibres",
      "categorias",
      "variedades",
      "grupos_variedad",
      "especies",
      "mercados",
      "grupos_mercado",
      "monedas",
      "tipos_embarque",
      "temporadas",
      "entidades",
      "paises",
      "usuarios",
      "perfiles"
    RESTART IDENTITY CASCADE
  `)
}

async function crearUsuarioResponsable(esResponsableVenta: boolean, codigoSufijo: string, empresaId: number) {
  const perfil = await prisma.perfil.create({
    data: { codigo: `PERFIL-${codigoSufijo}`, descripcion: 'Perfil de prueba', creadoPor: 'test' },
  })
  return prisma.usuario.create({
    data: {
      id: `usuario-${codigoSufijo}`,
      nombre: `Usuario ${codigoSufijo}`,
      email: `usuario-${codigoSufijo}@example.invalid`,
      perfilId: perfil.id,
      esResponsableVenta,
      creadoPor: 'test',
      empresas: { create: { empresaId, creadoPor: 'test' } },
    },
  })
}

async function crearCondicionPago(empresaId: number, cuotas: { porcentaje: number; plazoDias: number }[]) {
  return prisma.condicionPago.create({
    data: {
      empresaId,
      codigo: 'CP-30-60',
      descripcion: '50/50 a 30 y 60 días',
      tipo: 'COMPRA',
      creadoPor: 'test',
      cuotas: { create: cuotas },
    },
    include: { cuotas: true },
  })
}

// Mercado/GrupoMercado son por-empresa desde Fase 2a — estas fixtures crean
// filas vía prisma crudo, fuera de cualquier request (sin contexto ALS), así
// que necesitan empresaId explícito. "empresas" no se trunca entre tests (no
// participa del aislamiento que este archivo ejercita).
async function obtenerEmpresaTest() {
  const existente = await prisma.empresa.findFirst({ where: { codigo: 'EMP-TEST' } })
  if (existente) return existente
  return prisma.empresa.create({ data: { codigo: 'EMP-TEST', razonSocial: 'Empresa de prueba', creadoPor: 'test' } })
}

// Muchos de los servicios probados en este archivo (crearNotaVenta,
// agregarDetalle, crearOrdenCompra, etc.) validan FKs contra modelos
// por-empresa desde Fase 3 (TipoEmbarque, Especie, Variedad, Categoria,
// Calibre...) — necesitan contexto ALS, que fuera de un request HTTP no
// existe por defecto. `enterWith` (a diferencia de `.run()`) no requiere
// envolver cada test individualmente: alcanza con llamarlo una vez por test
// desde `beforeEach`, y el contexto persiste para toda la ejecución async de
// ese test (Node propaga el store de ALS a través de la cadena causal).
async function entrarContextoEmpresa() {
  const empresa = await obtenerEmpresaTest()
  empresaContext.enterWith({ empresaId: empresa.id })
}

async function crearFixtures() {
  const empresa = await obtenerEmpresaTest()
  const responsableVenta = await crearUsuarioResponsable(true, 'fixture', empresa.id)
  const grupoMercado = await prisma.grupoMercado.create({ data: { empresaId: empresa.id, codigo: 'GM1', descripcion: 'Grupo 1', creadoPor: 'test' } })
  const mercado = await prisma.mercado.create({ data: { empresaId: empresa.id, codigo: 'MK1', descripcion: 'Mercado 1', grupoMercadoId: grupoMercado.id, creadoPor: 'test' } })
  const pais = await prisma.pais.create({ data: { codigo: 'CHL', descripcion: 'Chile', creadoPor: 'test' } })
  await prisma.mercadoPais.create({
    data: { empresaId: empresa.id, mercadoId: mercado.id, paisId: pais.id, creadoPor: 'test' },
  })
  const cliente = await prisma.entidad.create({
    data: { empresaId: empresa.id, codigo: 'CLI-01', descripcion: 'Cliente Uno', razonSocial: 'Cliente Uno SpA', paisId: pais.id, tipos: ['CLIENTE_NACIONAL'], creadoPor: 'test' },
  })
  const productor = await prisma.entidad.create({
    data: { empresaId: empresa.id, codigo: 'PROD-01', descripcion: 'Productor Uno', razonSocial: 'Productor Uno SpA', paisId: pais.id, tipos: ['PRODUCTOR'], creadoPor: 'test' },
  })
  // Exportador obligatorio en el Cierre (2026-11-30): la exportadora de la
  // empresa activa se resuelve por RUT o, de respaldo, por razón social.
  await prisma.entidad.create({
    data: { empresaId: empresa.id, codigo: 'EXP-01', descripcion: 'Exportadora', razonSocial: empresa.razonSocial, paisId: pais.id, tipos: ['EXPORTADORA'], creadoPor: 'test' },
  })
  // TipoEmbarque es GLOBAL (sin empresaId) y su código es único a nivel global;
  // reusar si ya existe para no chocar entre suites.
  const tipoEmbarque = (await prisma.tipoEmbarque.findFirst({ where: { codigo: 'MARIT', eliminadoEn: null } }))
    ?? (await prisma.tipoEmbarque.create({ data: { codigo: 'MARIT', descripcion: 'Marítimo', requiereReserva: true, creadoPor: 'test' } }))
  const moneda = await prisma.moneda.create({ data: { codigo: 'USD', descripcion: 'Dólar', creadoPor: 'test' } })
  const especie = await prisma.especie.create({ data: { empresaId: empresa.id, codigo: 'UV', descripcion: 'Uva', creadoPor: 'test' } })
  const grupoVariedad = await prisma.grupoVariedad.create({ data: { empresaId: empresa.id, codigo: 'GV-UV', descripcion: 'Uva de Mesa', especieId: especie.id, creadoPor: 'test' } })
  const variedad = await prisma.variedad.create({ data: { empresaId: empresa.id, codigo: 'RG', descripcion: 'Red Globe', especieId: especie.id, grupoVariedadId: grupoVariedad.id, creadoPor: 'test' } })
  const categoria = await prisma.categoria.create({ data: { empresaId: empresa.id, codigo: 'CAT1', descripcion: 'Categoría 1', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calibreChico = await prisma.calibre.create({ data: { empresaId: empresa.id, codigo: 'XL', descripcion: 'XL', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calibreGrande = await prisma.calibre.create({ data: { empresaId: empresa.id, codigo: 'XXL', descripcion: 'XXL', especieId: especie.id, orden: 2, control: [], creadoPor: 'test' } })
  const unidad = await prisma.unidadMedida.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1, empresaId: empresa.id, codigo: 'CAJA', descripcion: 'Caja', creadoPor: 'test' },
  })
  // Etiqueta (Marca) del embalaje: un artículo EMBALAJE debe tener etiqueta
  // configurada (regla del maestro). La OC y ahora el Cierre la exigen al usar
  // la línea, así que el fixture la provee como etiqueta FIJA (una sola).
  const etiqueta = await prisma.etiqueta.create({
    data: { empresaId: empresa.id, codigo: 'ETQ-1', descripcion: 'Etiqueta 1', creadoPor: 'test' },
  })
  const articulo = await prisma.articulo.create({
    data: { empresaId: empresa.id, tipo: 'EMBALAJE', codigo: 'ART-EMB', descripcion: 'Caja embalaje', unidadId: unidad.id, etiquetaId: etiqueta.id, tipoCosteo: 'PROMEDIO_PONDERADO' },
  })
  const altura = await prisma.altura.create({ data: { empresaId: empresa.id, codigo: 'ALT-1', descripcion: 'Altura 1', creadoPor: 'test' } })
  // Tipo de pallet (requerido en la línea del Instructivo desde 2026-10-13).
  const tipoPallet = await prisma.tipoPallet.create({ data: { empresaId: empresa.id, codigo: 'TP-1', descripcion: 'Tipo Pallet 1', creadoPor: 'test' } })

  // La OC exige una Inspección de Compra Aprobada del mismo productor
  // (compras.md §4.2) — se crea, notifica y cierra (APROBADA) una acá para
  // que los tests de OC de este archivo la referencien.
  const perfilInspector = await prisma.perfil.create({ data: { codigo: 'PERFIL-INSPECTOR', descripcion: 'Inspector', creadoPor: 'test' } })
  const usuarioInspector = await prisma.usuario.create({
    data: { id: 'usuario-inspector', nombre: 'Usuario Inspector', email: 'inspector@example.invalid', perfilId: perfilInspector.id, esInspectorCalidad: true, creadoPor: 'test' },
  })
  const usuarioNotificado = await prisma.usuario.create({
    data: { id: 'usuario-notificado', nombre: 'Usuario Notificado', email: 'notificado@example.invalid', perfilId: perfilInspector.id, creadoPor: 'test' },
  })
  const temporada = await prisma.temporada.create({
    data: { empresaId: empresa.id, codigo: 'TEMP-1', descripcion: 'Temporada 1', fechaInicio: new Date('2026-01-01'), fechaTermino: new Date('2026-12-31'), creadoPor: 'test' },
  })
  const direccionProductor = await prisma.entidadDireccion.create({
    data: { entidadId: productor.id, codigo: 'DIR-1', descripcion: 'Predio', paisId: pais.id, direccion: 'Camino Rural s/n', creadoPor: 'test' },
  })
  const solicitudCreada = await crearSolicitudInspeccion(empresa.id, {
    temporadaId: temporada.id,
    usuarioSolicitanteId: usuarioInspector.id,
    entidadProductorId: productor.id,
    direccionId: direccionProductor.id,
    fechaHora: new Date('2026-08-01T15:00:00Z').toISOString(),
    // Detalle de producto por línea (2026-10-27).
    lineas: [{ especieId: especie.id, articuloId: articulo.id, variedadId: variedad.id, categoriaIds: [categoria.id], calibreIds: [calibreChico.id], cantidadPallets: 10 }],
    asignados: [{ usuarioId: usuarioNotificado.id, funcion: 'NOTIFICAR' }],
  }, 'test')
  await notificarSolicitudInspeccion(empresa.id, solicitudCreada.id, 'test')
  const solicitudInspeccionCompraAprobada = await cerrarSolicitudInspeccion(empresa.id, solicitudCreada, 'APROBADA', 'test', usuarioInspector.id)

  return {
    empresa, pais, cliente, productor, tipoEmbarque, mercado, grupoMercado, moneda, especie, variedad, categoria,
    calibreChico, calibreGrande, articulo, altura, tipoPallet, responsableVenta, solicitudInspeccionCompraAprobada,
    // Expuestos para crearOtraSolicitudAprobada (Etapa 2, N:M OC↔Solicitud):
    // cada Solicitud solo puede vincularse a una OC, así que los tests que
    // crean más de una OC dentro del mismo `f` necesitan poder generar una
    // segunda Solicitud Aprobada reutilizando el mismo productor/temporada.
    temporada, direccionProductor, usuarioInspector, usuarioNotificado,
  }
}

async function crearOtraSolicitudAprobada(f: Awaited<ReturnType<typeof crearFixtures>>) {
  return crearOtraSolicitudCerrada(f, 'APROBADA')
}

async function crearOtraSolicitudCerrada(f: Awaited<ReturnType<typeof crearFixtures>>, resultado: 'APROBADA' | 'RECHAZADA') {
  const solicitud = await crearSolicitudInspeccion(f.empresa.id, {
    temporadaId: f.temporada.id,
    usuarioSolicitanteId: f.usuarioInspector.id,
    entidadProductorId: f.productor.id,
    direccionId: f.direccionProductor.id,
    fechaHora: new Date('2026-08-02T15:00:00Z').toISOString(),
    // Detalle de producto por línea (2026-10-27).
    lineas: [{ especieId: f.especie.id, articuloId: f.articulo.id, variedadId: f.variedad.id, categoriaIds: [f.categoria.id], calibreIds: [f.calibreChico.id], cantidadPallets: 10 }],
    asignados: [{ usuarioId: f.usuarioNotificado.id, funcion: 'NOTIFICAR' }],
  }, 'test')
  await notificarSolicitudInspeccion(f.empresa.id, solicitud.id, 'test')
  return cerrarSolicitudInspeccion(f.empresa.id, solicitud, resultado, 'test', f.usuarioInspector.id)
}

function nvBase(f: Awaited<ReturnType<typeof crearFixtures>>) {
  return {
    fecha: new Date(),
    clienteId: f.cliente.id,
    tipoEmbarqueId: f.tipoEmbarque.id,
    mercadoId: f.mercado.id,
    paisDestinoId: f.pais.id,
    monedaId: f.moneda.id,
    responsableVentaId: f.responsableVenta.id,
  }
}

describe('Nota de Venta e Instructivo de Embalaje contra PostgreSQL', () => {
  beforeEach(limpiarDatos)
  beforeEach(entrarContextoEmpresa)
  afterAll(async () => {
    await limpiarDatos()
    await prisma.$disconnect()
  })

  it('genera folios correlativos y rechaza cliente sin tipo Cliente', async () => {
    const f = await crearFixtures()
    const nv1 = await crearNotaVenta(f.empresa.id, nvBase(f), 'test')
    const nv2 = await crearNotaVenta(f.empresa.id, nvBase(f), 'test')
    expect(nv1.folio).toBe(1)
    expect(nv2.folio).toBe(2)

    await expect(
      crearNotaVenta(f.empresa.id, { ...nvBase(f), clienteId: f.productor.id }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('valida especie/variedad/categoría/calibre y tipo Embalaje del artículo en el detalle de NV', async () => {
    const f = await crearFixtures()
    const nv = await crearNotaVenta(f.empresa.id, nvBase(f), 'test')

    const otraEspecie = await prisma.especie.create({ data: { empresaId: f.empresa.id, codigo: 'CZ', descripcion: 'Cereza', creadoPor: 'test' } })
    const grupoVariedadOtraEspecie = await prisma.grupoVariedad.create({ data: { empresaId: f.empresa.id, codigo: 'GV-CZ', descripcion: 'Cereza', especieId: otraEspecie.id, creadoPor: 'test' } })
    const variedadOtraEspecie = await prisma.variedad.create({ data: { empresaId: f.empresa.id, codigo: 'BING', descripcion: 'Bing', especieId: otraEspecie.id, grupoVariedadId: grupoVariedadOtraEspecie.id, creadoPor: 'test' } })

    await expect(
      agregarDetalle(f.empresa.id, nv.id, {
        fechaCompromiso: new Date(),
        especieId: f.especie.id,
        variedadIds: [variedadOtraEspecie.id],
        variedadesTodas: false,
        articuloId: f.articulo.id,
        cantidadPallets: 1,
        cajasPorPallet: 1,
        cajas: 1,
        precio: 1,
        calibreIds: [f.calibreChico.id],
      }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    const noEmbalaje = await prisma.articulo.create({
      data: { empresaId: f.empresa.id, tipo: 'SERVICIO', codigo: 'ART-SRV', descripcion: 'Servicio', unidadId: (await prisma.unidadMedida.findFirstOrThrow()).id, tipoCosteo: 'PROMEDIO_PONDERADO' },
    })
    await expect(
      agregarDetalle(f.empresa.id, nv.id, {
        fechaCompromiso: new Date(),
        especieId: f.especie.id,
        variedadIds: [f.variedad.id],
        variedadesTodas: false,
        articuloId: noEmbalaje.id,
        cantidadPallets: 1,
        cajasPorPallet: 1,
        cajas: 1,
        precio: 1,
        calibreIds: [f.calibreChico.id],
      }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    const detalle = await agregarDetalle(f.empresa.id, nv.id, {
      fechaCompromiso: new Date(),
      especieId: f.especie.id,
      variedadIds: [f.variedad.id],
      variedadesTodas: false,
      articuloId: f.articulo.id,
      cantidadPallets: 1,
      cajasPorPallet: 1,
      cajas: 1,
      precio: 1,
      calibreIds: [f.calibreChico.id],
    }, 'test')
    expect(detalle.notaVentaId).toBe(nv.id)
  })

  it('crea un Instructivo de Embalaje con lista de calibres (compras.md §4.3/§6.5)', async () => {
    const f = await crearFixtures()
    const nv = await crearNotaVenta(f.empresa.id, nvBase(f), 'test')

    const instructivo = await crearInstructivo(f.empresa.id, {
      entidadProductorId: f.productor.id,
      fechaInicioPrograma: new Date('2026-08-01'),
      detalle: [{
        articuloId: f.articulo.id,
        mercadoId: f.mercado.id,
        especieId: f.especie.id,
        variedadId: f.variedad.id,
        categoriaId: f.categoria.id,
        calibreIds: [f.calibreChico.id, f.calibreGrande.id],
        tipoPalletId: f.tipoPallet.id,
        alturaId: f.altura.id,
        cantidadPallets: 1,
        cajasPorPallet: 1,
        cajas: 1,
      }],
    }, 'test')
    expect(instructivo.numero).toBe(1)
  })

  it('el Instructivo de Embalaje NO bloquea la edición ni el borrado de la Nota de Venta (decisión de negocio)', async () => {
    const f = await crearFixtures()
    const nv = await crearNotaVenta(f.empresa.id, nvBase(f), 'test')
    await crearInstructivo(f.empresa.id, {
      entidadProductorId: f.productor.id,
      fechaInicioPrograma: new Date('2026-08-01'),
      detalle: [{
        articuloId: f.articulo.id,
        mercadoId: f.mercado.id,
        especieId: f.especie.id,
        variedadId: f.variedad.id,
        categoriaId: f.categoria.id,
        calibreIds: [f.calibreChico.id, f.calibreGrande.id],
        tipoPalletId: f.tipoPallet.id,
        alturaId: f.altura.id,
        cantidadPallets: 1,
        cajasPorPallet: 1,
        cajas: 1,
      }],
    }, 'test')

    const editada = await actualizarNotaVenta(f.empresa.id, nv.id, { observaciones: 'edición permitida' }, 'test')
    expect(editada.observaciones).toBe('edición permitida')

    await expect(eliminarNotaVenta(f.empresa.id, nv.id, 'test')).resolves.toBeUndefined()
  })

  it('rechaza referencias bloqueadas o eliminadas en el encabezado de NV', async () => {
    const f = await crearFixtures()
    await prisma.mercado.update({ where: { id: f.mercado.id }, data: { bloqueado: true } })

    await expect(crearNotaVenta(f.empresa.id, nvBase(f), 'test')).rejects.toMatchObject({ statusCode: 422 })
  })

  it('NV-IE-009: rechaza un país destino que no pertenece al mercado seleccionado', async () => {
    const f = await crearFixtures()
    const otroMercado = await prisma.mercado.create({
      data: {
        empresaId: f.empresa.id,
        codigo: 'MK2',
        descripcion: 'Mercado 2',
        grupoMercadoId: f.mercado.grupoMercadoId,
        creadoPor: 'test',
      },
    })

    await expect(
      crearNotaVenta(f.empresa.id, { ...nvBase(f), mercadoId: otroMercado.id }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
  })
})

describe('Orden de Compra contra PostgreSQL', () => {
  beforeEach(limpiarDatos)
  beforeEach(entrarContextoEmpresa)
  afterAll(async () => {
    await limpiarDatos()
    await prisma.$disconnect()
  })

  function ocLinea(f: Awaited<ReturnType<typeof crearFixtures>>) {
    return {
      especieId: f.especie.id,
      variedadId: f.variedad.id,
      categoriaId: f.categoria.id,
      articuloId: f.articulo.id,
      calibreIds: [f.calibreChico.id, f.calibreGrande.id],
      tipoPalletId: f.tipoPallet.id,
      cantidadPallets: 40,
      cajasPorPallet: 114,
      cajas: 40 * 114,
      precioUsdCaja: 8.5,
    }
  }

  it('genera correlativo OC-{año}-{NNNN} y rechaza productor sin tipo Productor', async () => {
    const f = await crearFixtures()
    // N:M (Etapa 2): cada Solicitud solo puede vincularse a una OC, así que
    // oc2 necesita su propia Solicitud Aprobada distinta de la de oc1.
    const solicitud2 = await crearOtraSolicitudAprobada(f)
    const oc1 = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id }, 'test')
    const oc2 = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [solicitud2.id], monedaId: f.moneda.id }, 'test')
    const anio = new Date().getFullYear()
    expect(oc1.numero).toBe(`OC-${anio}-0001`)
    expect(oc2.numero).toBe(`OC-${anio}-0002`)

    // Rechazada por productor distinto — falla antes de llegar a revalidar
    // que la Solicitud ya esté vinculada a oc1, así que puede reutilizarla.
    await expect(
      crearOrdenCompra(f.empresa.id, { entidadProductorId: f.cliente.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('vincula Inspecciones de Compra opcionales en cualquier estado y el selector solo ofrece las del productor libres o de la misma OC', async () => {
    const f = await crearFixtures()
    const opciones = (productorId: number, ordenCompraId?: number) =>
      empresaContext.run({ empresaId: f.empresa.id }, () => listarOpcionesSolicitudInspeccionSvc(productorId, ordenCompraId))

    // 2026-11-16: una Rechazada se puede vincular (ya no se exige alguna Aprobada).
    const rechazada = await crearOtraSolicitudCerrada(f, 'RECHAZADA')
    expect(rechazada.estado).toBe('RECHAZADA')
    const oc = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [rechazada.id], monedaId: f.moneda.id }, 'test')
    expect((await obtenerOrdenCompra(f.empresa.id, oc.id)).solicitudes.map((s) => s.solicitudInspeccion.id)).toEqual([rechazada.id])

    // Sin OC: las del productor que no están en otra OC (la Rechazada ya no).
    const libres = (await opciones(f.productor.id)).map((s) => s.id)
    expect(libres).toContain(f.solicitudInspeccionCompraAprobada.id)
    expect(libres).not.toContain(rechazada.id)
    // En edición de esa OC: también las suyas, con su estado.
    const deLaOc = await opciones(f.productor.id, oc.id)
    expect(deLaOc.find((s) => s.id === rechazada.id)?.estado).toBe('RECHAZADA')
    // Otra entidad: no ve las inspecciones del productor.
    const deOtra = (await opciones(f.cliente.id)).map((s) => s.id)
    expect(deOtra).not.toContain(f.solicitudInspeccionCompraAprobada.id)
    expect(deOtra).not.toContain(rechazada.id)

    // Es opcional: en edición se puede vaciar el conjunto.
    await actualizarOrdenCompra(f.empresa.id, oc.id, { solicitudInspeccionIds: [] }, 'test')
    expect((await obtenerOrdenCompra(f.empresa.id, oc.id)).solicitudes).toHaveLength(0)
    expect((await opciones(f.productor.id)).map((s) => s.id)).toContain(rechazada.id)
  })

  it('deriva las cuotas de pago desde la Condición de Pago seleccionada (no se cargan manualmente) y valida la lista de calibres por especie al agregar una línea', async () => {
    const f = await crearFixtures()
    const condicionPago = await crearCondicionPago(f.empresa.id, [
      { porcentaje: 80, plazoDias: 30, descripcion: 'Anticipo' },
      { porcentaje: 20, plazoDias: 60, descripcion: 'Saldo' },
    ])

    const ocCreada = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
      condicionPagoId: condicionPago.id,
    }, 'test')
    await agregarLinea(f.empresa.id, ocCreada.id, ocLinea(f))
    const oc = await obtenerOrdenCompra(f.empresa.id, ocCreada.id)
    expect(oc.cuotasPago).toHaveLength(2)
    expect(oc.cuotasPago.map((c) => Number(c.porcentaje)).sort()).toEqual([20, 80])
    expect(oc.lineas).toHaveLength(1)

    // Sin condición de pago no hay cuotas (no quedan pendientes de carga
    // manual) — segunda OC, necesita su propia Solicitud (N:M, Etapa 2).
    const solicitud2 = await crearOtraSolicitudAprobada(f)
    const ocSinCuotas = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [solicitud2.id], monedaId: f.moneda.id }, 'test')
    expect(ocSinCuotas.cuotasPago).toHaveLength(0)
  })

  it('permite agregar y editar líneas de una OC en Borrador', async () => {
    const f = await crearFixtures()
    const oc = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id }, 'test')
    expect(oc.estado).toBe('BORRADOR')

    const linea = await agregarLinea(f.empresa.id, oc.id, ocLinea(f))
    await actualizarLinea(f.empresa.id, oc.id, linea.id, { ...ocLinea(f), cantidadPallets: 50 })
    const editada = await actualizarOrdenCompra(f.empresa.id, oc.id, { estado: 'EMITIDA' }, 'test')

    expect(editada.estado).toBe('EMITIDA')
    expect(editada.lineas).toHaveLength(1)
    expect(editada.lineas[0].cantidadPallets).toBe(50)
  })

  it('rechaza notaVentaId, destinoMercadoId, condicionPagoId y responsableId inexistentes o inválidos', async () => {
    const f = await crearFixtures()
    const usuarioSinFlag = await crearUsuarioResponsable(false, 'no-resp', f.empresa.id)

    await expect(
      crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id, notaVentaId: 999999 }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    await expect(
      crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id, destinoMercadoId: 999999 }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    await expect(
      crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id, condicionPagoId: 999999 }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    await expect(
      crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id, formaPagoId: 999999 }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    // Solo usuarios marcados como Responsable de Venta pueden asignarse
    await expect(
      crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id, responsableId: usuarioSinFlag.id }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    const usuarioResponsable = await crearUsuarioResponsable(true, 'si-resp', f.empresa.id)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
      destinoMercadoId: f.mercado.id,
      responsableId: usuarioResponsable.id,
    }, 'test')
    expect(oc.destinoMercado?.id).toBe(f.mercado.id)
    expect(oc.responsable?.id).toBe(usuarioResponsable.id)
  })

  it('permite eliminar (soft delete) una OC en Borrador/Emitida, pero bloquea edición de líneas, productor y eliminación tras Recepcionada', async () => {
    const f = await crearFixtures()
    const oc = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id }, 'test')

    await eliminarOrdenCompra(f.empresa.id, oc.id, 'test')
    await expect(obtenerOrdenCompra(f.empresa.id, oc.id)).rejects.toMatchObject({ statusCode: 404 })

    // Simula el estado que en el futuro solo asignará el flujo de Recepción
    // (compras.md §4.4/§8) — no seteable manualmente vía la API (OC-001).
    const oc2 = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id }, 'test')
    const linea2 = await agregarLinea(f.empresa.id, oc2.id, ocLinea(f))
    await prisma.ordenCompra.update({ where: { id: oc2.id }, data: { estado: 'RECEPCIONADA' } })

    await expect(
      actualizarOrdenCompra(f.empresa.id, oc2.id, { modalidad: 'GRANEL' }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
    await expect(
      actualizarOrdenCompra(f.empresa.id, oc2.id, { entidadProductorId: f.productor.id }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
    await expect(
      actualizarOrdenCompra(f.empresa.id, oc2.id, { estado: 'EMITIDA' }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
    await expect(eliminarOrdenCompra(f.empresa.id, oc2.id, 'test')).rejects.toMatchObject({ statusCode: 422 })
    await expect(agregarLinea(f.empresa.id, oc2.id, ocLinea(f))).rejects.toMatchObject({ statusCode: 422 })
    await expect(actualizarLinea(f.empresa.id, oc2.id, linea2.id, ocLinea(f))).rejects.toMatchObject({ statusCode: 422 })
  })

  it('OC Recepcionada: edita los datos de cabecera (fecha, responsable, mercado, documento, pago, moneda, incoterm, observaciones)', async () => {
    const f = await crearFixtures()
    const oc = await crearOrdenCompra(f.empresa.id, { entidadProductorId: f.productor.id, solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id }, 'test')
    const linea = await agregarLinea(f.empresa.id, oc.id, ocLinea(f))
    await prisma.ordenCompra.update({ where: { id: oc.id }, data: { estado: 'RECEPCIONADA' } })

    // El precio de la línea sigue editable (2026-12-29).
    const conPrecio = await actualizarPrecioLinea(f.empresa.id, oc.id, linea.id, 18)
    expect(Number(conPrecio.precioUsdCaja)).toBe(18)
    expect(conPrecio.cajas).toBe(linea.cajas)

    const responsable = await crearUsuarioResponsable(true, 'oc-recep', f.empresa.id)
    const condicion = await crearCondicionPago(f.empresa.id, [{ porcentaje: 80, plazoDias: 0 }, { porcentaje: 20, plazoDias: 45 }])
    const clp = await prisma.moneda.create({ data: { codigo: 'CLP', descripcion: 'Peso', creadoPor: 'test' } })

    const actualizada = await actualizarOrdenCompra(f.empresa.id, oc.id, {
      fecha: new Date('2026-12-20'),
      responsableId: responsable.id,
      destinoMercadoId: f.mercado.id,
      solicitudInspeccionIds: [],
      instructivoIds: [],
      condicionPagoId: condicion.id,
      monedaId: clp.id,
      observaciones: 'Corregida tras recepción',
    }, 'test')

    expect(actualizada.estado).toBe('RECEPCIONADA')
    expect(actualizada.responsable?.id).toBe(responsable.id)
    expect(actualizada.destinoMercado?.id).toBe(f.mercado.id)
    expect(actualizada.monedaId).toBe(clp.id)
    expect(actualizada.observaciones).toBe('Corregida tras recepción')
    expect(actualizada.solicitudes).toHaveLength(0)
    expect(actualizada.cuotasPago).toHaveLength(2)
    expect(actualizada.lineas).toHaveLength(1)
  })
})

describe('Orden de Compra ↔ Cierre Comercial: línea tomada de una línea del Cierre (2026-08-23)', () => {
  beforeEach(limpiarDatos)
  beforeEach(entrarContextoEmpresa)
  afterAll(async () => {
    await limpiarDatos()
    await prisma.$disconnect()
  })

  function ocLinea(f: Awaited<ReturnType<typeof crearFixtures>>) {
    return {
      especieId: f.especie.id,
      variedadId: f.variedad.id,
      categoriaId: f.categoria.id,
      articuloId: f.articulo.id,
      calibreIds: [f.calibreChico.id, f.calibreGrande.id],
      tipoPalletId: f.tipoPallet.id,
      cantidadPallets: 40,
      cajasPorPallet: 114,
      cajas: 40 * 114,
      precioUsdCaja: 8.5,
    }
  }

  // Cierre con una única línea de detalle (4 pallets x 114 = 456 cajas, ambos
  // calibres de fixtures) — base para los tests de esta sección.
  async function crearCierreConDetalle(f: Awaited<ReturnType<typeof crearFixtures>>, overrides: Partial<NotaVentaDetalleCreateInput> = {}) {
    const nv = await crearNotaVenta(f.empresa.id, nvBase(f), 'test')
    const detalle = await agregarDetalle(f.empresa.id, nv.id, {
      fechaCompromiso: new Date(),
      especieId: f.especie.id,
      variedadIds: [f.variedad.id],
      variedadesTodas: false,
      articuloId: f.articulo.id,
      categoriaId: f.categoria.id,
      cantidadPallets: 4,
      cajasPorPallet: 114,
      cajas: 456,
      precio: 12,
      calibreIds: [f.calibreChico.id, f.calibreGrande.id],
      tipoPalletId: f.tipoPallet.id,
      ...overrides,
    }, 'test')
    return { nv, detalle }
  }

  it('toma una línea completa del Cierre: copia especie/categoría/artículo server-side e ignora lo que mande el cliente', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')

    // especieId/variedadId/categoriaId/articuloId son basura deliberada (ids
    // inexistentes) — la fuente de verdad es la línea del Cierre, no lo que
    // mande el cliente (FAS-OCNV-001/004); si el server los usara en vez de
    // sobreescribirlos, validarLinea los rechazaría igual por no existir.
    const linea = await agregarLinea(f.empresa.id, oc.id, {
      ...ocLinea(f),
      especieId: 999999,
      // Varias variedades (2026-12-14): la variedad la elige la OC entre las
      // de la línea del Cierre (ya no se copia server-side).
      variedadId: f.variedad.id,
      categoriaId: 999999,
      articuloId: 999999,
      calibreIds: [f.calibreChico.id],
      cantidadPallets: 4,
      cajas: detalle.cajas,
      notaVentaDetalleId: detalle.id,
    })

    expect(linea.especieId).toBe(f.especie.id)
    expect(linea.variedadId).toBe(f.variedad.id)
    expect(linea.categoriaId).toBe(f.categoria.id)
    expect(linea.articuloId).toBe(f.articulo.id)
    expect(linea.notaVentaDetalleId).toBe(detalle.id)
    expect(linea.calibres.map((c) => c.calibre.id)).toEqual([f.calibreChico.id])
  })

  it('reparte una línea del Cierre entre dos OC sin superar el disponible, y refleja estadoOc/disponibilidad', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f) // 456 cajas

    const oc1 = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')
    const linea1 = await agregarLinea(f.empresa.id, oc1.id, {
      ...ocLinea(f), cantidadPallets: 2, cajas: 228, notaVentaDetalleId: detalle.id,
    })
    expect(linea1.cajas).toBe(228)

    const listado1 = await listarNotasVenta(f.empresa.id, 'test')
    expect(listado1.data.find((n) => n.id === nv.id)?.estadoOc).toBe('PENDIENTE')
    const disponibilidad1 = await obtenerDisponibilidadCierre(f.empresa.id, nv.id)
    expect(disponibilidad1.find((d) => d.id === detalle.id)?.cajasDisponibles).toBe(228)

    const solicitud2 = await crearOtraSolicitudAprobada(f)
    const oc2 = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [solicitud2.id],
      monedaId: f.moneda.id,
    }, 'test')
    const linea2 = await agregarLinea(f.empresa.id, oc2.id, {
      ...ocLinea(f), cantidadPallets: 2, cajas: 228, notaVentaDetalleId: detalle.id,
    })
    expect(linea2.cajas).toBe(228)

    const listado2 = await listarNotasVenta(f.empresa.id, 'test')
    expect(listado2.data.find((n) => n.id === nv.id)?.estadoOc).toBe('COMPLETA')
    const disponibilidad2 = await obtenerDisponibilidadCierre(f.empresa.id, nv.id)
    expect(disponibilidad2.find((d) => d.id === detalle.id)?.cajasDisponibles).toBe(0)

    // Sin disponible: una tercera OC no puede tomar ni una caja más de esta línea.
    const solicitud3 = await crearOtraSolicitudAprobada(f)
    const oc3 = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [solicitud3.id],
      monedaId: f.moneda.id,
    }, 'test')
    await expect(
      agregarLinea(f.empresa.id, oc3.id, { ...ocLinea(f), cantidadPallets: 1, cajas: 1, notaVentaDetalleId: detalle.id }),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('libera el disponible de la línea del Cierre al eliminar (soft delete) la OC que la comprometía', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f) // 456 cajas
    const oc1 = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')
    await agregarLinea(f.empresa.id, oc1.id, { ...ocLinea(f), cantidadPallets: 2, cajas: 228, notaVentaDetalleId: detalle.id })

    const antes = await obtenerDisponibilidadCierre(f.empresa.id, nv.id)
    expect(antes.find((d) => d.id === detalle.id)?.cajasDisponibles).toBe(228)

    await eliminarOrdenCompra(f.empresa.id, oc1.id, 'test')

    // La OC eliminada ya no cuenta como comprometido (ordenCompra.eliminadoEn
    // filtrado en getCajasComprometidas/groupBy) — el disponible vuelve a 456.
    const despues = await obtenerDisponibilidadCierre(f.empresa.id, nv.id)
    expect(despues.find((d) => d.id === detalle.id)?.cajasDisponibles).toBe(456)
    const listado = await listarNotasVenta(f.empresa.id, 'test')
    expect(listado.data.find((n) => n.id === nv.id)?.estadoOc).toBe('PENDIENTE')

    // Y ese cupo liberado es realmente usable por otra OC, no solo un número.
    const solicitud2 = await crearOtraSolicitudAprobada(f)
    const oc2 = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [solicitud2.id],
      monedaId: f.moneda.id,
    }, 'test')
    const linea2 = await agregarLinea(f.empresa.id, oc2.id, {
      ...ocLinea(f), cantidadPallets: 4, cajas: 456, notaVentaDetalleId: detalle.id,
    })
    expect(linea2.cajas).toBe(456)
  })

  it('rechaza calibres que no están en la lista de la línea del Cierre', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f, { calibreIds: [f.calibreChico.id] })
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')

    await expect(
      agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), calibreIds: [f.calibreGrande.id], cajas: 456, notaVentaDetalleId: detalle.id }),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('rechaza una línea de Cierre que no pertenece al Cierre Comercial de la OC', async () => {
    const f = await crearFixtures()
    const { nv: nvPropio } = await crearCierreConDetalle(f)
    const { detalle: detalleAjeno } = await crearCierreConDetalle(f)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nvPropio.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')

    await expect(
      agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), cajas: 100, notaVentaDetalleId: detalleAjeno.id }),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('rechaza tomar una línea del Cierre sin categoría definida', async () => {
    const f = await crearFixtures()
    const nv = await crearNotaVenta(f.empresa.id, nvBase(f), 'test')
    const detalleSinCategoria = await agregarDetalle(f.empresa.id, nv.id, {
      fechaCompromiso: new Date(),
      especieId: f.especie.id,
      variedadIds: [f.variedad.id],
      variedadesTodas: false,
      articuloId: f.articulo.id,
      cantidadPallets: 4,
      cajasPorPallet: 114,
      cajas: 456,
      precio: 12,
      calibreIds: [f.calibreChico.id, f.calibreGrande.id],
      tipoPalletId: f.tipoPallet.id,
    }, 'test')
    expect(detalleSinCategoria.categoriaId).toBeNull()

    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')

    await expect(
      agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), cajas: 456, notaVentaDetalleId: detalleSinCategoria.id }),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('bloquea eliminar y editar identidad de una línea del Cierre con cajas comprometidas; permite subir cajas pero no bajarlas del comprometido', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')
    await agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), cantidadPallets: 2, cajas: 228, notaVentaDetalleId: detalle.id })

    await expect(eliminarDetalleNV(f.empresa.id, nv.id, detalle.id, 'test')).rejects.toMatchObject({ statusCode: 422 })

    const detalleBase: NotaVentaDetalleCreateInput = {
      fechaCompromiso: new Date(),
      especieId: f.especie.id,
      variedadIds: [f.variedad.id],
      variedadesTodas: false,
      articuloId: f.articulo.id,
      categoriaId: f.categoria.id,
      tipoPalletId: f.tipoPallet.id,
      cantidadPallets: 4,
      cajasPorPallet: 114,
      cajas: 456,
      precio: 12,
      calibreIds: [f.calibreChico.id, f.calibreGrande.id],
    }

    const otraEspecie = await prisma.especie.create({ data: { empresaId: f.empresa.id, codigo: 'CZ2', descripcion: 'Cereza', creadoPor: 'test' } })
    await expect(
      actualizarDetalleNV(f.empresa.id, nv.id, detalle.id, { ...detalleBase, especieId: otraEspecie.id }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    await expect(
      actualizarDetalleNV(f.empresa.id, nv.id, detalle.id, { ...detalleBase, cajas: 100 }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })

    const actualizado = await actualizarDetalleNV(f.empresa.id, nv.id, detalle.id, { ...detalleBase, cajas: 500 }, 'test')
    expect(actualizado.cajas).toBe(500)
  })

  it('elimina con soft delete una línea del Cierre cuya OC fue eliminada (sin violar la FK) y la línea de OC conserva la referencia', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')
    const linea = await agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), cantidadPallets: 2, cajas: 228, notaVentaDetalleId: detalle.id })

    await eliminarOrdenCompra(f.empresa.id, oc.id, 'test')
    await eliminarDetalleNV(f.empresa.id, nv.id, detalle.id, 'test')

    const fila = await prisma.notaVentaDetalle.findUniqueOrThrow({ where: { id: detalle.id } })
    expect(fila.eliminadoEn).not.toBeNull()
    expect(fila.eliminadoPor).toBe('test')
    const lineaOc = await prisma.ordenCompraLinea.findUniqueOrThrow({ where: { id: linea.id } })
    expect(lineaOc.notaVentaDetalleId).toBe(detalle.id)

    // Ya no aparece en el Cierre, ni en la disponibilidad para OC, ni se puede volver a eliminar/editar.
    const cierre = await prisma.notaVenta.findUniqueOrThrow({ where: { id: nv.id }, include: { detalles: { where: { eliminadoEn: null } } } })
    expect(cierre.detalles.map((d) => d.id)).not.toContain(detalle.id)
    const disponibilidad = await obtenerDisponibilidadCierre(f.empresa.id, nv.id)
    expect(disponibilidad.map((d: { id: number }) => d.id)).not.toContain(detalle.id)
    await expect(eliminarDetalleNV(f.empresa.id, nv.id, detalle.id, 'test')).rejects.toMatchObject({ statusCode: 404 })
  })

  it('eliminar una línea de OC es soft delete: libera las cajas del Cierre y deja de verse en la OC', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')
    const linea = await agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), cantidadPallets: 2, cajas: 228, notaVentaDetalleId: detalle.id })
    await expect(eliminarDetalleNV(f.empresa.id, nv.id, detalle.id, 'test')).rejects.toMatchObject({ statusCode: 422 })

    await eliminarLineaOc(f.empresa.id, oc.id, linea.id)

    const fila = await prisma.ordenCompraLinea.findUniqueOrThrow({ where: { id: linea.id } })
    expect(fila.eliminadoEn).not.toBeNull()
    expect(fila.eliminadoPor).toBe('test')
    expect(fila.notaVentaDetalleId).toBe(detalle.id)
    const ocLeida = await obtenerOrdenCompra(f.empresa.id, oc.id)
    expect(ocLeida.lineas.map((l: { id: number }) => l.id)).not.toContain(linea.id)
    await expect(eliminarLineaOc(f.empresa.id, oc.id, linea.id)).rejects.toMatchObject({ statusCode: 404 })
    // Las cajas quedan libres: la línea del Cierre ya se puede eliminar.
    await eliminarDetalleNV(f.empresa.id, nv.id, detalle.id, 'test')
  })

  // OC armada a mano a la que se le asocia el Cierre después (2026-12-14).
  async function crearOcManualConLineas(f: Awaited<ReturnType<typeof crearFixtures>>, lineas: Partial<OrdenCompraLineaCreateInput>[]) {
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')
    const creadas = []
    for (const l of lineas) creadas.push(await agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), ...l }))
    return { oc, lineas: creadas }
  }

  it('al asociar el Cierre a una OC con líneas manuales, vincula sola la línea que calza exacto y el Cierre pasa a Completa', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f) // 456 cajas
    const { oc, lineas } = await crearOcManualConLineas(f, [
      { cantidadPallets: 1, cajas: 168 },
      { cantidadPallets: 3, cajas: 288 },
    ])
    expect(lineas.every((l) => l.notaVentaDetalleId == null)).toBe(true)

    const actualizada = await actualizarOrdenCompra(f.empresa.id, oc.id, { notaVentaId: nv.id }, 'test')
    expect(actualizada.lineas.map((l) => l.notaVentaDetalleId)).toEqual([detalle.id, detalle.id])

    const listado = await listarNotasVenta(f.empresa.id, 'test')
    expect(listado.data.find((n) => n.id === nv.id)?.estadoOc).toBe('COMPLETA')
    const disponibilidad = await obtenerDisponibilidadCierre(f.empresa.id, nv.id)
    expect(disponibilidad.find((d) => d.id === detalle.id)?.cajasDisponibles).toBe(0)
  })

  it('rechaza atómicamente asociar un Cierre que no cubre todas las líneas', async () => {
    const f = await crearFixtures()
    const { nv } = await crearCierreConDetalle(f) // 456 cajas
    const { oc } = await crearOcManualConLineas(f, [
      { cantidadPallets: 4, cajas: 456 },
      { cantidadPallets: 1, cajas: 10 }, // calza, pero ya no queda disponible
    ])
    await expect(actualizarOrdenCompra(f.empresa.id, oc.id, { notaVentaId: nv.id }, 'test')).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('sin disponible'),
    })
    const sinCambios = await obtenerOrdenCompra(f.empresa.id, oc.id)
    expect(sinCambios.notaVentaId).toBeNull()
    expect(sinCambios.lineas.every((l) => l.notaVentaDetalleId == null)).toBe(true)
  })

  it('con 2 candidatas vincula automáticamente todas las líneas usando la alternativa que alcanza', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f) // 456 cajas
    const detalle2 = await agregarDetalle(f.empresa.id, nv.id, {
      fechaCompromiso: new Date(),
      especieId: f.especie.id,
      variedadIds: [f.variedad.id],
      variedadesTodas: false,
      articuloId: f.articulo.id,
      categoriaId: f.categoria.id,
      cantidadPallets: 1,
      cajasPorPallet: 114,
      cajas: 114,
      precio: 12,
      calibreIds: [f.calibreChico.id, f.calibreGrande.id],
      tipoPalletId: f.tipoPallet.id,
    }, 'test')
    const { oc } = await crearOcManualConLineas(f, [
      { cantidadPallets: 2, cajas: 228 },
      { cantidadPallets: 1, cajas: 114 },
    ])
    const actualizada = await actualizarOrdenCompra(f.empresa.id, oc.id, { notaVentaId: nv.id }, 'test')
    expect(actualizada.lineas.map((l) => l.notaVentaDetalleId)).toEqual([detalle.id, detalle2.id])
  })

  it('calcula elegibilidad descontando otras OC y devuelve motivo correcto para cada Cierre', async () => {
    const f = await crearFixtures()
    const { nv: noCubre, detalle: detalleNoCubre } = await crearCierreConDetalle(f) // 456
    const { nv: cubre } = await crearCierreConDetalle(f, { cajas: 600, cantidadPallets: 6 })
    const solicitudOtra = await crearOtraSolicitudAprobada(f)
    const otraOc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id, notaVentaId: noCubre.id,
      solicitudInspeccionIds: [solicitudOtra.id], monedaId: f.moneda.id,
    }, 'test')
    await agregarLinea(f.empresa.id, otraOc.id, { ...ocLinea(f), cajas: 200, cantidadPallets: 2, notaVentaDetalleId: detalleNoCubre.id })
    const { oc } = await crearOcManualConLineas(f, [{ cajas: 300, cantidadPallets: 3 }])

    const resultado = await elegibilidadCierres(f.empresa.id, oc.id, [cubre.id, noCubre.id])
    expect(resultado).toEqual([
      { notaVentaId: cubre.id, utilizable: true, motivo: null },
      { notaVentaId: noCubre.id, utilizable: false, motivo: 'línea 1 sin disponible (necesita 300 cajas, quedan 256)' },
    ])
  })

  it('rechaza vincular una línea que difiere de la línea del Cierre, indicando en qué difiere', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f, { calibreIds: [f.calibreChico.id] })
    const { oc, lineas } = await crearOcManualConLineas(f, [{ cantidadPallets: 1, cajas: 114 }]) // ambos calibres
    // Simula una cabecera legada: la regla nueva impide crear hoy esta
    // asociación incompatible, pero el endpoint manual aún debe defenderse.
    await prisma.ordenCompra.update({ where: { id: oc.id }, data: { notaVentaId: nv.id } })
    await expect(vincularLineaCierre(f.empresa.id, oc.id, lineas[0].id, detalle.id)).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('calibres'),
    })
  })

  it('permite vincular y desvincular en una OC Recepcionada (solo declara la cobertura del Cierre)', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f)
    const { oc, lineas } = await crearOcManualConLineas(f, [{ cantidadPallets: 1, cajas: 114 }])
    // El Cierre quedó asociado sin vínculo en las líneas (datos previos a 2026-12-14).
    await prisma.ordenCompra.update({ where: { id: oc.id }, data: { notaVentaId: nv.id, estado: 'RECEPCIONADA' } })

    const vinculada = await vincularLineaCierre(f.empresa.id, oc.id, lineas[0].id, detalle.id)
    expect(vinculada.notaVentaDetalleId).toBe(detalle.id)
    const desvinculada = await vincularLineaCierre(f.empresa.id, oc.id, lineas[0].id, null)
    expect(desvinculada.notaVentaDetalleId).toBeNull()
    await expect(vincularLineaCierre(f.empresa.id, oc.id, lineas[0].id, null)).rejects.toMatchObject({ statusCode: 422 })
  })

  // Varias variedades por línea del Cierre (2026-12-14).
  async function crearOtraVariedad(f: Awaited<ReturnType<typeof crearFixtures>>, codigo: string) {
    return prisma.variedad.create({
      data: { empresaId: f.empresa.id, codigo, descripcion: `Var ${codigo}`, especieId: f.especie.id, grupoVariedadId: f.variedad.grupoVariedadId, creadoPor: 'test' },
    })
  }

  it('línea del Cierre con varias variedades o Todas; rechaza sin variedades', async () => {
    const f = await crearFixtures()
    const otra = await crearOtraVariedad(f, 'CR')
    const { nv, detalle } = await crearCierreConDetalle(f, { variedadIds: [f.variedad.id, otra.id] })
    expect(detalle.variedadesTodas).toBe(false)
    expect(detalle.variedades.map((v) => v.variedadId).sort()).toEqual([f.variedad.id, otra.id].sort())

    const todas = await agregarDetalle(f.empresa.id, nv.id, {
      fechaCompromiso: new Date(), especieId: f.especie.id, variedadIds: [f.variedad.id], variedadesTodas: true,
      articuloId: f.articulo.id, categoriaId: f.categoria.id, cantidadPallets: 1, cajasPorPallet: 114, cajas: 114,
      precio: 12, calibreIds: [f.calibreChico.id], tipoPalletId: f.tipoPallet.id,
    }, 'test')
    expect(todas.variedadesTodas).toBe(true)
    expect(todas.variedades).toHaveLength(0)

    await expect(agregarDetalle(f.empresa.id, nv.id, {
      fechaCompromiso: new Date(), especieId: f.especie.id, variedadIds: [], variedadesTodas: false,
      articuloId: f.articulo.id, categoriaId: f.categoria.id, cantidadPallets: 1, cajasPorPallet: 114, cajas: 114,
      precio: 12, calibreIds: [f.calibreChico.id], tipoPalletId: f.tipoPallet.id,
    }, 'test')).rejects.toMatchObject({ statusCode: 422 })
  })

  it('la OC elige una variedad de la línea del Cierre; con Todas acepta cualquiera de la especie', async () => {
    const f = await crearFixtures()
    const otra = await crearOtraVariedad(f, 'CR')
    const fuera = await crearOtraVariedad(f, 'TH')
    const { nv, detalle } = await crearCierreConDetalle(f, { variedadIds: [f.variedad.id, otra.id] })
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id, notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id,
    }, 'test')
    const linea = await agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), variedadId: otra.id, cantidadPallets: 1, cajas: 114, notaVentaDetalleId: detalle.id })
    expect(linea.variedadId).toBe(otra.id)
    await expect(
      agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), variedadId: fuera.id, cantidadPallets: 1, cajas: 114, notaVentaDetalleId: detalle.id }),
    ).rejects.toMatchObject({ statusCode: 422 })

    const { nv: nvTodas, detalle: detalleTodas } = await crearCierreConDetalle(f, { variedadIds: [], variedadesTodas: true })
    const oc2 = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id, notaVentaId: nvTodas.id,
      solicitudInspeccionIds: [(await crearOtraSolicitudAprobada(f)).id], monedaId: f.moneda.id,
    }, 'test')
    const lineaTodas = await agregarLinea(f.empresa.id, oc2.id, { ...ocLinea(f), variedadId: fuera.id, cantidadPallets: 1, cajas: 114, notaVentaDetalleId: detalleTodas.id })
    expect(lineaTodas.variedadId).toBe(fuera.id)
  })

  it('con cajas comprometidas se pueden agregar variedades o pasar a Todas, pero no quitar', async () => {
    const f = await crearFixtures()
    const otra = await crearOtraVariedad(f, 'CR')
    const { nv, detalle } = await crearCierreConDetalle(f)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id, notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id], monedaId: f.moneda.id,
    }, 'test')
    await agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), cantidadPallets: 1, cajas: 114, notaVentaDetalleId: detalle.id })
    const base: NotaVentaDetalleCreateInput = {
      fechaCompromiso: new Date(), especieId: f.especie.id, variedadIds: [f.variedad.id], variedadesTodas: false,
      articuloId: f.articulo.id, categoriaId: f.categoria.id, cantidadPallets: 4, cajasPorPallet: 114, cajas: 456,
      precio: 12, calibreIds: [f.calibreChico.id, f.calibreGrande.id], tipoPalletId: f.tipoPallet.id,
    }
    const ampliada = await actualizarDetalleNV(f.empresa.id, nv.id, detalle.id, { ...base, variedadIds: [f.variedad.id, otra.id] }, 'test')
    expect(ampliada.variedades).toHaveLength(2)
    await expect(
      actualizarDetalleNV(f.empresa.id, nv.id, detalle.id, { ...base, variedadIds: [otra.id] }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
    const aTodas = await actualizarDetalleNV(f.empresa.id, nv.id, detalle.id, { ...base, variedadesTodas: true }, 'test')
    expect(aTodas.variedadesTodas).toBe(true)
    expect(aTodas.variedades).toHaveLength(0)
    // La N:M se anula con soft delete, nunca se borra.
    const filas = await prisma.notaVentaDetalleVariedad.findMany({ where: { notaVentaDetalleId: detalle.id } })
    expect(filas).toHaveLength(2)
    expect(filas.every((v) => v.eliminadoEn != null)).toBe(true)
  })

  it('el vínculo automático acepta una línea de OC cuya variedad está entre las de la línea del Cierre', async () => {
    const f = await crearFixtures()
    const otra = await crearOtraVariedad(f, 'CR')
    const { nv, detalle } = await crearCierreConDetalle(f, { variedadIds: [f.variedad.id, otra.id] })
    const { oc } = await crearOcManualConLineas(f, [{ variedadId: otra.id, cantidadPallets: 1, cajas: 114 }])
    const actualizada = await actualizarOrdenCompra(f.empresa.id, oc.id, { notaVentaId: nv.id }, 'test')
    expect(actualizada.lineas[0].notaVentaDetalleId).toBe(detalle.id)
  })

  it('bloquea cambiar o quitar el Cierre Comercial de una OC que ya tiene líneas tomadas de él', async () => {
    const f = await crearFixtures()
    const { nv, detalle } = await crearCierreConDetalle(f)
    const { nv: otroNv } = await crearCierreConDetalle(f)
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      notaVentaId: nv.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: f.moneda.id,
    }, 'test')
    await agregarLinea(f.empresa.id, oc.id, { ...ocLinea(f), cantidadPallets: 1, cajas: 114, notaVentaDetalleId: detalle.id })

    await expect(
      actualizarOrdenCompra(f.empresa.id, oc.id, { notaVentaId: otroNv.id }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
    await expect(
      actualizarOrdenCompra(f.empresa.id, oc.id, { notaVentaId: null }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
  })
})

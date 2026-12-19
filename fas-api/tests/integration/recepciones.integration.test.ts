import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { prisma } from '../../src/lib/prisma.js'
import { empresaContext } from '../../src/lib/empresa-context.js'
import { crearRecepcion as crearRecepcionSvc, subirAdjunto as subirAdjuntoSvc, obtenerRecepcion as obtenerRecepcionSvc, confirmarAdvertencias as confirmarAdvertenciasSvc } from '../../src/modules/compras/recepciones/recepciones.service.js'
import {
  crearOrdenCompra as crearOrdenCompraSvc,
  actualizarOrdenCompra as actualizarOrdenCompraSvc,
  agregarLinea as agregarLineaSvc,
} from '../../src/modules/compras/ordenes-compra/ordenes-compra.service.js'
import { crearSolicitud as crearSolicitudSvc, notificarSolicitud as notificarSolicitudSvc, guardarCierreBorrador as guardarCierreBorradorSvc, cerrarSolicitud as cerrarSolicitudSvc } from '../../src/modules/calidad/solicitudes/solicitudes.service.js'
import type { RecepcionCreateInput } from '../../src/modules/compras/recepciones/recepciones.types.js'
import { backfillPredioPalletLineas } from '../../src/scripts/backfill-predio-pallet-lineas.js'
import type { OrdenCompraCreateInput, OrdenCompraLineaCreateInput } from '../../src/modules/compras/ordenes-compra/ordenes-compra.types.js'
import { asignarNotasMasivo as asignarNotasMasivoSvc, editarLote as editarLoteSvc } from '../../src/modules/operaciones/stock/stock.service.js'
import type { SolicitudCreateBody } from '../../src/modules/calidad/solicitudes/solicitudes.schema.js'
import { resolverPackingPorTexto } from '../../src/modules/compras/recepciones/recepciones.repository.js'

// Mismo patrón que ventas-compras.integration.test.ts: los servicios que usan
// prisma.$transaction() internamente pierden el contexto ALS si solo se
// establece con enterWith en beforeEach — se envuelve cada llamada en `.run()`.
async function crearRecepcion(empresaId: number, body: RecepcionCreateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => crearRecepcionSvc(body, userId))
}
async function subirAdjunto(empresaId: number, recepcionId: number, archivo: { nombre: string; mime: string; datos: Buffer }, userId: string) {
  return empresaContext.run({ empresaId }, () => subirAdjuntoSvc(recepcionId, archivo, userId))
}
async function confirmarAdvertencias(empresaId: number, recepcionId: number, adjuntoId: number, userId: string) {
  return empresaContext.run({ empresaId }, () => confirmarAdvertenciasSvc(recepcionId, adjuntoId, userId))
}
async function obtenerRecepcion(empresaId: number, id: number) {
  return empresaContext.run({ empresaId }, () => obtenerRecepcionSvc(id))
}
async function crearOrdenCompra(empresaId: number, body: OrdenCompraCreateInput, userId: string) {
  return empresaContext.run({ empresaId }, () => crearOrdenCompraSvc(body, userId))
}
async function actualizarOrdenCompra(empresaId: number, id: number, body: { estado: string }, userId: string) {
  return empresaContext.run({ empresaId }, () => actualizarOrdenCompraSvc(id, body, userId))
}
async function agregarLinea(empresaId: number, ordenCompraId: number, body: OrdenCompraLineaCreateInput) {
  return empresaContext.run({ empresaId }, () => agregarLineaSvc(ordenCompraId, body))
}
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
  throw new Error(`Seguridad: las pruebas de Recepción requieren fas_test; recibido "${databaseName}"`)
}

async function limpiarDatos() {
  const empresa = await prisma.empresa.findFirst({ where: { codigo: 'EMP-TEST', eliminadoEn: null }, select: { id: true } })
  if (empresa) {
    await prisma.empresa.update({
      where: { id: empresa.id },
      data: { codigo: `EMP-TEST-ELIMINADA-${empresa.id}`, eliminadoEn: new Date(), eliminadoPor: 'test' },
    })
  }
}

async function obtenerEmpresaTest() {
  const existente = await prisma.empresa.findFirst({ where: { codigo: 'EMP-TEST' } })
  if (existente) return existente
  return prisma.empresa.create({ data: { codigo: 'EMP-TEST', razonSocial: 'Empresa de prueba', creadoPor: 'test' } })
}

async function entrarContextoEmpresa() {
  const empresa = await obtenerEmpresaTest()
  empresaContext.enterWith({ empresaId: empresa.id })
}

async function crearFixtures() {
  const empresa = await obtenerEmpresaTest()
  const pais = await prisma.pais.findFirst({ where: { codigo: 'CHL', eliminadoEn: null } })
    ?? await prisma.pais.create({ data: { codigo: 'CHL', descripcion: 'Chile', creadoPor: 'test' } })
  const productor = await prisma.entidad.create({
    data: { empresaId: empresa.id, codigo: 'PROD-01', descripcion: 'Productor Uno', razonSocial: 'Productor Uno SpA', paisId: pais.id, tipos: ['PRODUCTOR'], creadoPor: 'test' },
  })
  // El Packing List real trae el código CSG del Predio en la columna
  // "Productor", no el código de la Entidad — ver findProductorByTexto().
  const predioProductor = await prisma.predio.create({
    data: { empresaId: empresa.id, entidadId: productor.id, codigo: 'PRE-01', descripcion: 'Predio Uno', codigoCsg: '114802', creadoPor: 'test' },
  })
  const planta = await prisma.entidad.create({
    data: { empresaId: empresa.id, codigo: 'PLANTA-01', descripcion: 'Planta Uno', razonSocial: 'Planta Uno SpA', paisId: pais.id, tipos: ['PLANTA'], creadoPor: 'test' },
  })
  const direccionPlanta = await prisma.entidadDireccion.create({
    data: { entidadId: planta.id, codigo: 'DIR-1', descripcion: 'Bodega Central', paisId: pais.id, direccion: 'Camino a la Planta 123', creadoPor: 'test' },
  })
  // La Solicitud de Inspección exige una dirección del PRODUCTOR (no de la
  // planta) — distinta de direccionPlanta, que es la que usa la Recepción.
  const direccionProductor = await prisma.entidadDireccion.create({
    data: { entidadId: productor.id, codigo: 'DIR-PROD', descripcion: 'Predio', paisId: pais.id, direccion: 'Camino Rural s/n', creadoPor: 'test' },
  })
  const especie = await prisma.especie.create({ data: { empresaId: empresa.id, codigo: 'UV', descripcion: 'Uva', creadoPor: 'test' } })
  const grupoVariedad = await prisma.grupoVariedad.create({ data: { empresaId: empresa.id, codigo: 'GV-UV', descripcion: 'Uva de Mesa', especieId: especie.id, creadoPor: 'test' } })
  const variedad = await prisma.variedad.create({ data: { empresaId: empresa.id, codigo: 'RG', descripcion: 'Red Globe', especieId: especie.id, grupoVariedadId: grupoVariedad.id, creadoPor: 'test' } })
  const categoria = await prisma.categoria.create({ data: { empresaId: empresa.id, codigo: 'CAT1', descripcion: 'Categoría 1', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calibreChico = await prisma.calibre.create({ data: { empresaId: empresa.id, codigo: 'XL', descripcion: 'XL', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calibreGrande = await prisma.calibre.create({ data: { empresaId: empresa.id, codigo: 'XXL', descripcion: 'XXL', especieId: especie.id, orden: 2, control: [], creadoPor: 'test' } })
  const tipoPallet = await prisma.tipoPallet.create({ data: { empresaId: empresa.id, codigo: 'TP-1', descripcion: 'Tipo Pallet 1', creadoPor: 'test' } })
  const unidad = await prisma.unidadMedida.create({
    data: { id: 1_000_000 + empresa.id, empresaId: empresa.id, codigo: 'CAJA', descripcion: 'Caja', creadoPor: 'test' },
  })
  // Fecha de Embalaje/Etiqueta/Packing (compras.md §4.10) — maestros que
  // resuelven las 3 columnas nuevas y obligatorias del Excel de Recepción.
  // La etiqueta se crea antes del artículo para fijarla como etiqueta principal
  // (modelo etiqueta N:M): la carga valida que la etiqueta del Excel pertenezca
  // al conjunto permitido del artículo (etiquetaId principal ∪ adicionales).
  const etiqueta = await prisma.etiqueta.create({
    data: { empresaId: empresa.id, codigo: 'ETQ-01', descripcion: 'Etiqueta Uno', creadoPor: 'test' },
  })
  const articulo = await prisma.articulo.create({
    data: { empresaId: empresa.id, tipo: 'EMBALAJE', codigo: 'ART-EMB', descripcion: 'Caja embalaje', unidadId: unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId: etiqueta.id },
  })
  const packing = await prisma.entidad.create({
    data: { empresaId: empresa.id, codigo: 'PACK-01', descripcion: 'Packing Uno', razonSocial: 'Packing Uno SpA', paisId: pais.id, tipos: ['PACKING'], creadoPor: 'test' },
  })

  const perfilInspector = await prisma.perfil.create({ data: { codigo: `PERFIL-INSPECTOR-${empresa.id}`, descripcion: 'Inspector', creadoPor: 'test' } })
  const usuarioInspector = await prisma.usuario.create({
    data: { id: `usuario-inspector-${empresa.id}`, nombre: 'Usuario Inspector', email: `inspector-${empresa.id}@example.invalid`, perfilId: perfilInspector.id, esInspectorCalidad: true, creadoPor: 'test' },
  })
  const usuarioNotificado = await prisma.usuario.create({
    data: { id: `usuario-notificado-${empresa.id}`, nombre: 'Usuario Notificado', email: `notificado-${empresa.id}@example.invalid`, perfilId: perfilInspector.id, creadoPor: 'test' },
  })
  const temporada = await prisma.temporada.create({
    data: { empresaId: empresa.id, codigo: 'TEMP-1', descripcion: 'Temporada 1', fechaInicio: new Date('2026-01-01'), fechaTermino: new Date('2026-12-31'), creadoPor: 'test' },
  })
  const solicitudCreada = await crearSolicitudInspeccion(empresa.id, {
    temporadaId: temporada.id,
    usuarioSolicitanteId: usuarioInspector.id,
    entidadProductorId: productor.id,
    direccionId: direccionProductor.id,
    fechaHora: new Date('2026-08-01T15:00:00Z').toISOString(),
    // Detalle de producto por línea (2026-10-27): especie + embalaje + variedad.
    lineas: [{ especieId: especie.id, articuloId: articulo.id, variedadId: variedad.id, categoriaIds: [categoria.id], calibreIds: [calibreChico.id], cantidadPallets: 10 }],
    asignados: [{ usuarioId: usuarioNotificado.id, funcion: 'NOTIFICAR' }],
  }, 'test')
  await notificarSolicitudInspeccion(empresa.id, solicitudCreada.id, 'test')
  const solicitudInspeccionCompraAprobada = await cerrarSolicitudInspeccion(empresa.id, solicitudCreada, 'APROBADA', 'test', usuarioInspector.id)

  return { empresa, pais, productor, predioProductor, planta, direccionPlanta, especie, variedad, categoria, calibreChico, calibreGrande, tipoPallet, articulo, etiqueta, packing, solicitudInspeccionCompraAprobada }
}

// TemplateCarga con cabecera (título de columna = nombre del campo, simple
// de armar en el Excel del test) — mismo shape que arma el mantenedor real.
async function crearTemplateCarga(empresaId: number) {
  return prisma.templateCarga.create({
    data: {
      empresaId,
      codigo: 'TPL-REC-01',
      tipo: 'RECEPCION',
      descripcion: 'Template de prueba',
      tieneCabecera: true,
      filaCabecera: 1,
      filaPrimerRegistro: 2,
      creadoPor: 'test',
      campos: {
        create: [
          { campo: 'NUMERO_PALLET', columna: 'Pallet' },
          { campo: 'ESPECIE', columna: 'Especie' },
          { campo: 'VARIEDAD', columna: 'Variedad' },
          { campo: 'CATEGORIA', columna: 'Categoria' },
          { campo: 'ARTICULO', columna: 'Articulo' },
          { campo: 'CALIBRE', columna: 'Calibre' },
          { campo: 'CAJAS', columna: 'Cajas' },
          { campo: 'PRODUCTOR', columna: 'Productor' },
          // Fecha de Embalaje/Etiqueta/Packing (compras.md §4.10) — obligatorias.
          { campo: 'FECHA_EMBALAJE', columna: 'FechaEmbalaje' },
          { campo: 'ETIQUETA', columna: 'Etiqueta' },
          { campo: 'PACKING', columna: 'Packing' },
        ],
      },
    },
  })
}

interface FilaTestExcel {
  pallet: string
  especie: string
  variedad: string
  categoria: string
  articulo: string
  calibre: string
  cajas: number | string // string para forzar un valor no numérico en los tests de Etapa 2
  productor: string
  // Opcionales acá (no en el motor real): los tests de filas de cierre
  // (Total, Firma...) arman objetos literales sin estos campos — ver "ignora
  // las filas de cierre..." más abajo.
  fechaEmbalaje?: string
  etiqueta?: string
  packing?: string
}

async function armarExcel(filas: FilaTestExcel[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const hoja = wb.addWorksheet('Recepcion')
  hoja.addRow(['Pallet', 'Especie', 'Variedad', 'Categoria', 'Articulo', 'Calibre', 'Cajas', 'Productor', 'FechaEmbalaje', 'Etiqueta', 'Packing'])
  for (const f of filas) {
    hoja.addRow([f.pallet, f.especie, f.variedad, f.categoria, f.articulo, f.calibre, f.cajas, f.productor, f.fechaEmbalaje ?? '', f.etiqueta ?? '', f.packing ?? ''])
  }
  const arrayBuffer = await wb.xlsx.writeBuffer()
  return Buffer.from(arrayBuffer)
}

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function filaBase(f: Awaited<ReturnType<typeof crearFixtures>>, overrides: Partial<FilaTestExcel> = {}): FilaTestExcel {
  return {
    pallet: 'P-001',
    especie: 'uva', // minúscula a propósito: matching debe ser case-insensitive
    variedad: 'RED GLOBE', // mayúscula a propósito
    categoria: 'CAT1',
    articulo: 'ART-EMB',
    calibre: 'XL',
    cajas: 100,
    productor: 'PROD-01',
    fechaEmbalaje: '21-09-2026',
    etiqueta: f.etiqueta.codigo,
    packing: f.packing.codigo,
    ...overrides,
  }
}

describe('Motor de validación de Recepción contra PostgreSQL (compras.md §7)', () => {
  beforeEach(limpiarDatos)
  beforeEach(entrarContextoEmpresa)
  afterAll(async () => {
    await limpiarDatos()
    await prisma.$disconnect()
  })

  async function crearOcEmitida(f: Awaited<ReturnType<typeof crearFixtures>>, cajas: number, cantidadPallets: number) {
    const oc = await crearOrdenCompra(f.empresa.id, {
      entidadProductorId: f.productor.id,
      solicitudInspeccionIds: [f.solicitudInspeccionCompraAprobada.id],
      monedaId: (await prisma.moneda.findFirst({ where: { codigo: 'USD', eliminadoEn: null } })
        ?? await prisma.moneda.create({ data: { codigo: 'USD', descripcion: 'Dólar', creadoPor: 'test' } })).id,
    }, 'test')
    await agregarLinea(f.empresa.id, oc.id, {
      especieId: f.especie.id,
      variedadId: f.variedad.id,
      categoriaId: f.categoria.id,
      articuloId: f.articulo.id,
      calibreIds: [f.calibreChico.id],
      tipoPalletId: f.tipoPallet.id,
      cantidadPallets,
      cajasPorPallet: 100,
      cajas,
      precioUsdCaja: 8.5,
    })
    return actualizarOrdenCompra(f.empresa.id, oc.id, { estado: 'EMITIDA' }, 'test')
  }

  it('modo COMPRA: si el Excel cuadra con la OC, genera pallets/líneas y pasa a VALIDADA', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    const excel = await armarExcel([filaBase(f)])
    const resultado = await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test')

    expect(resultado.recepcion.estado).toBe('VALIDADA')
    expect(resultado.resumen).toEqual({ pallets: 1, cajas: 100 })

    const pallets = await prisma.pallet.findMany({ where: { recepcionId: recepcion.id }, include: { lineas: true } })
    expect(pallets).toHaveLength(1)
    expect(pallets[0].numeroPallet).toBe('P-001')
    expect(pallets[0].origen).toBe('COMPRA')
    expect(pallets[0].productorId).toBe(f.productor.id)
    expect(pallets[0].lineas).toHaveLength(1)
    expect(pallets[0].lineas[0].cajas).toBe(100)
    expect(pallets[0].lineas[0].calibreId).toBe(f.calibreChico.id)
  })

  it('resuelve especie/variedad en plural contra el maestro en singular ("Uvas" -> "Uva")', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    // f.especie.descripcion === 'Uva' (singular) — el Excel trae "Uvas".
    const excel = await armarExcel([filaBase(f, { especie: 'Uvas' })])
    const resultado = await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test')

    expect(resultado.recepcion.estado).toBe('VALIDADA')
    const pallets = await prisma.pallet.findMany({ where: { recepcionId: recepcion.id }, include: { lineas: true } })
    expect(pallets[0].lineas[0].especieId).toBe(f.especie.id)
  })

  it('resuelve el Productor por el código CSG del Predio (no por el código de la Entidad)', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    // f.predioProductor.codigoCsg === '114802' — el Excel real trae ese
    // código en la columna "Productor", no "PROD-01" (código de la Entidad).
    const excel = await armarExcel([filaBase(f, { productor: '114802' })])
    const resultado = await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test')

    expect(resultado.recepcion.estado).toBe('VALIDADA')
    const pallets = await prisma.pallet.findMany({ where: { recepcionId: recepcion.id }, include: { lineas: true } })
    expect(pallets[0].productorId).toBe(f.productor.id)
    // La línea guarda el Predio del CSG (2026-11-13) — el Packing List lo usa.
    expect(pallets[0].lineas[0].predioId).toBe(f.predioProductor.id)
  })

  it('backfill: completa el Predio de líneas antiguas releyendo el Excel adjunto', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')
    const excel = await armarExcel([filaBase(f, { productor: '114802' })])
    await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test')
    // Simula una carga previa a la migración: línea sin Predio.
    await prisma.palletLinea.updateMany({ where: { pallet: { recepcionId: recepcion.id } }, data: { predioId: null } })

    const simulacion = await backfillPredioPalletLineas({ aplicar: false, empresaIds: [f.empresa.id] })
    expect(simulacion[0]!.lineasAsignadas).toBe(1)
    const sinCambios = await prisma.palletLinea.findMany({ where: { pallet: { recepcionId: recepcion.id } } })
    expect(sinCambios.every((l) => l.predioId == null)).toBe(true)

    const res = await backfillPredioPalletLineas({ aplicar: true, empresaIds: [f.empresa.id] })
    expect(res[0]!.lineasAsignadas).toBe(1)
    expect(res[0]!.palletsOmitidos).toEqual([])
    const lineas = await prisma.palletLinea.findMany({ where: { pallet: { recepcionId: recepcion.id } } })
    expect(lineas.map((l) => l.predioId)).toEqual([f.predioProductor.id])
  })

  it('ignora las filas de cierre (Total, Firma...) después del último pallet en vez de rechazarlas como error', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    // Packing List real típico: después del último pallet vienen filas de
    // cierre (Total, Firma Despachador...) con texto suelto en alguna
    // columna pero SIN N° de Pallet propio — no deben tratarse como datos.
    const excel = await armarExcel([
      filaBase(f),
      { pallet: '', especie: 'TOTAL', variedad: '', categoria: '', articulo: '', calibre: '', cajas: 100, productor: '' },
      { pallet: '', especie: 'Firma Despachador', variedad: '', categoria: '', articulo: '', calibre: '', cajas: '', productor: '' },
    ])
    const resultado = await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test')

    expect(resultado.recepcion.estado).toBe('VALIDADA')
    expect(resultado.resumen).toEqual({ pallets: 1, cajas: 100 })
  })

  it('modo COMPRA: una diferencia de cantidad (cajas) es una advertencia aceptable — se recepciona con las cantidades del Excel al confirmar', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    // El Excel trae 80 cajas; la OC pide 100 → diferencia de CANTIDAD: advertencia
    // (no bloquea), devuelve `advertencias` + `adjuntoId` para confirmar.
    const excel = await armarExcel([filaBase(f, { cajas: 80 })])
    let adjuntoId: number | undefined
    try {
      await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test')
      throw new Error('subirAdjunto debió devolver advertencias de cantidad')
    } catch (e) {
      const err = e as { statusCode?: number; details?: { advertencias?: string[]; adjuntoId?: number } }
      expect(err.statusCode).toBe(422)
      expect(err.details?.advertencias).toEqual([expect.stringContaining('Cajas')])
      adjuntoId = err.details?.adjuntoId
      expect(typeof adjuntoId).toBe('number')
    }

    // Antes de confirmar: no se generan pallets y la Recepción queda RECHAZADA.
    expect(await prisma.pallet.count({ where: { recepcionId: recepcion.id } })).toBe(0)
    expect((await obtenerRecepcion(f.empresa.id, recepcion.id)).estado).toBe('RECHAZADA')

    // Confirmar la advertencia → se recepciona con las cantidades REALES del Excel
    // (80 cajas, no las 100 de la OC) y queda auditada la aceptación.
    const resultado = await confirmarAdvertencias(f.empresa.id, recepcion.id, adjuntoId!, 'test')
    expect(resultado.recepcion.estado).toBe('VALIDADA')
    expect(resultado.resumen).toEqual({ pallets: 1, cajas: 80 })
    const recepcionFinal = await obtenerRecepcion(f.empresa.id, recepcion.id)
    expect(recepcionFinal.advertenciasAceptadas).toBe(true)
    expect(recepcionFinal.advertenciasDetalle).toEqual([expect.stringContaining('Cajas')])
  })

  it('modo COMPRA: rechaza un calibre fuera de la lista permitida de la OC', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1) // solo permite calibreChico (XL)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    const excel = await armarExcel([filaBase(f, { calibre: 'XXL' })]) // no está en la lista de la OC
    await expect(
      subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test'),
    ).rejects.toMatchObject({
      statusCode: 422,
      details: { diferencias: [expect.stringContaining('Calibre')] },
    })
  })

  it('rechaza con el detalle de fila cuando un texto del Excel no existe en los maestros', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    const excel = await armarExcel([filaBase(f, { variedad: 'Variedad Inexistente' })])
    await expect(
      subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test'),
    ).rejects.toMatchObject({
      statusCode: 422,
      details: { diferencias: [expect.stringContaining('Variedad "Variedad Inexistente" no existe')] },
    })
  })

  it('Packings por Productor: rechaza uno activo no asociado e informa los permitidos', async () => {
    const f = await crearFixtures()
    const permitido = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PACK-PERMITIDO', descripcion: 'Packing Permitido', razonSocial: 'Packing Permitido SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'CSP-P', nombreSag: 'SAG P', creadoPor: 'test' },
    })
    await prisma.productorPacking.create({ data: { empresaId: f.empresa.id, productorId: f.productor.id, packingId: permitido.id, creadoPor: 'test' } })
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, { ordenCompraId: oc.id, plantaId: f.planta.id, direccionPlantaId: f.direccionPlanta.id, templateCargaId: template.id }, 'test')

    await expect(subirAdjunto(f.empresa.id, recepcion.id, {
      nombre: 'packing-no-asociado.xlsx', mime: MIME_XLSX, datos: await armarExcel([filaBase(f)]),
    }, 'test')).rejects.toMatchObject({
      statusCode: 422,
      details: { diferencias: [expect.stringContaining(`no está asociado al productor "${f.productor.descripcion}" — packings permitidos: CSP-P - Packing Permitido`)] },
    })
  })

  it('Packings por Productor: sin asociaciones acepta cualquier Packing activo', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, { ordenCompraId: oc.id, plantaId: f.planta.id, direccionPlantaId: f.direccionPlanta.id, templateCargaId: template.id }, 'test')

    const resultado = await subirAdjunto(f.empresa.id, recepcion.id, {
      nombre: 'packing-fallback.xlsx', mime: MIME_XLSX, datos: await armarExcel([filaBase(f)]),
    }, 'test')
    expect(resultado.recepcion.estado).toBe('VALIDADA')
    expect((await prisma.palletLinea.findFirstOrThrow({ where: { pallet: { recepcionId: recepcion.id } } })).packingId).toBe(f.packing.id)
  })

  it('Packings por Productor: dos asociados con el mismo CSP son ambiguos y no persisten pallets', async () => {
    const f = await crearFixtures()
    const packingA = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PACK-CSP-A', descripcion: 'Packing CSP A', razonSocial: 'Packing CSP A SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'CSP-DUP', nombreSag: 'SAG A', creadoPor: 'test' },
    })
    const packingB = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PACK-CSP-B', descripcion: 'Packing CSP B', razonSocial: 'Packing CSP B SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'CSP-DUP', nombreSag: 'SAG B', creadoPor: 'test' },
    })
    await prisma.productorPacking.createMany({
      data: [packingA, packingB].map((packing) => ({ empresaId: f.empresa.id, productorId: f.productor.id, packingId: packing.id, creadoPor: 'test' })),
    })
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, { ordenCompraId: oc.id, plantaId: f.planta.id, direccionPlantaId: f.direccionPlanta.id, templateCargaId: template.id }, 'test')

    await expect(subirAdjunto(f.empresa.id, recepcion.id, {
      nombre: 'packing-csp-ambiguo.xlsx', mime: MIME_XLSX, datos: await armarExcel([filaBase(f, { packing: 'CSP-DUP' })]),
    }, 'test')).rejects.toMatchObject({
      statusCode: 422,
      details: { diferencias: [expect.stringMatching(/corresponde a varios packings.*PACK-CSP-A - Packing CSP A.*PACK-CSP-B - Packing CSP B/)] },
    })
    expect(await prisma.pallet.count({ where: { recepcionId: recepcion.id } })).toBe(0)
    expect(await prisma.palletLinea.count({ where: { pallet: { recepcionId: recepcion.id } } })).toBe(0)
  })

  it('Packings por Productor: el código exacto desempata entre asociados con el mismo CSP', async () => {
    const f = await crearFixtures()
    const porCsp = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PACK-OTRO', descripcion: 'Packing por CSP', razonSocial: 'Packing por CSP SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'PACK-EXACTO', creadoPor: 'test' },
    })
    const porCodigo = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PACK-EXACTO', descripcion: 'Packing por Código', razonSocial: 'Packing por Código SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'PACK-EXACTO', creadoPor: 'test' },
    })
    await prisma.productorPacking.createMany({
      data: [porCsp, porCodigo].map((packing) => ({ empresaId: f.empresa.id, productorId: f.productor.id, packingId: packing.id, creadoPor: 'test' })),
    })
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, { ordenCompraId: oc.id, plantaId: f.planta.id, direccionPlantaId: f.direccionPlanta.id, templateCargaId: template.id }, 'test')

    await subirAdjunto(f.empresa.id, recepcion.id, {
      nombre: 'packing-codigo-exacto.xlsx', mime: MIME_XLSX, datos: await armarExcel([filaBase(f, { packing: 'PACK-EXACTO' })]),
    }, 'test')
    expect((await prisma.palletLinea.findFirstOrThrow({ where: { pallet: { recepcionId: recepcion.id } } })).packingId).toBe(porCodigo.id)
  })

  it('resolverPackingPorTexto prioriza el código exacto de id más alto aunque haya más de 10 candidatos', async () => {
    const f = await crearFixtures()
    const candidatos = await Promise.all(Array.from({ length: 11 }, (_, i) => prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: `PACK-LIM-${i + 1}`, descripcion: `Packing límite ${i + 1}`, razonSocial: `Packing límite ${i + 1} SpA`, paisId: f.pais.id, tipos: ['PACKING'], csp: 'CODIGO-MAS-ALTO', creadoPor: 'test' },
    })))
    const exacto = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'CODIGO-MAS-ALTO', descripcion: 'Packing exacto de id mayor', razonSocial: 'Packing exacto SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'CODIGO-MAS-ALTO', creadoPor: 'test' },
    })
    expect(exacto.id).toBeGreaterThan(Math.max(...candidatos.map((c) => c.id)))

    const resultado = await empresaContext.run({ empresaId: f.empresa.id }, () => resolverPackingPorTexto('CODIGO-MAS-ALTO'))

    expect(resultado).toEqual({ packing: { id: exacto.id, codigo: exacto.codigo, descripcion: exacto.descripcion }, ambiguos: [] })
  })

  it('Edición de Stock aplica asociaciones, conserva el Packing histórico y hace fallback sin asociaciones', async () => {
    const f = await crearFixtures()
    const packingAsociado = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PACK-ASOC', descripcion: 'Packing Asociado', razonSocial: 'Packing Asociado SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'CSP-A', nombreSag: 'SAG A', creadoPor: 'test' },
    })
    const packingOtro = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PACK-OTRO', descripcion: 'Packing Otro', razonSocial: 'Packing Otro SpA', paisId: f.pais.id, tipos: ['PACKING'], csp: 'CSP-O', nombreSag: 'SAG O', creadoPor: 'test' },
    })
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, { ordenCompraId: oc.id, plantaId: f.planta.id, direccionPlantaId: f.direccionPlanta.id, templateCargaId: template.id }, 'test')
    await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'historico.xlsx', mime: MIME_XLSX, datos: await armarExcel([filaBase(f)]) }, 'test')
    const pallet = await prisma.pallet.findFirstOrThrow({ where: { recepcionId: recepcion.id }, include: { lineas: true } })
    const linea = pallet.lineas[0]!
    await prisma.productorPacking.create({ data: { empresaId: f.empresa.id, productorId: f.productor.id, packingId: packingAsociado.id, creadoPor: 'test' } })
    const body = (packingId: number, productorId?: number) => ({
      ...(productorId ? { productorId } : {}),
      lineas: [{ id: linea.id, especieId: linea.especieId, variedadId: linea.variedadId, categoriaId: linea.categoriaId, articuloId: linea.articuloId, calibreId: linea.calibreId, cajas: linea.cajas, fechaEmbalaje: linea.fechaEmbalaje, etiquetaId: linea.etiquetaId, packingId, predioId: null }],
    })
    const editar = (data: ReturnType<typeof body>) => empresaContext.run({ empresaId: f.empresa.id }, () => editarLoteSvc(pallet.id, data, 'test'))

    await expect(editar(body(f.packing.id))).resolves.toMatchObject({ lineas: [{ packingId: f.packing.id }] })
    await expect(editar(body(packingOtro.id))).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining('no está asociado') })
    await expect(editar(body(packingAsociado.id))).resolves.toMatchObject({ lineas: [{ packingId: packingAsociado.id }] })

    const productorSinAsociaciones = await prisma.entidad.create({
      data: { empresaId: f.empresa.id, codigo: 'PROD-SIN-PACK', descripcion: 'Productor sin Packing', razonSocial: 'Productor sin Packing SpA', paisId: f.pais.id, tipos: ['PRODUCTOR'], creadoPor: 'test' },
    })
    await expect(editar(body(packingOtro.id, productorSinAsociaciones.id))).resolves.toMatchObject({
      productorId: productorSinAsociaciones.id,
      lineas: [{ packingId: packingOtro.id }],
    })
  })

  it('Etapa 1: junta TODAS las columnas del Template que no coinciden con el Excel, no solo la primera', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const templateMalMapeado = await prisma.templateCarga.create({
      data: {
        empresaId: f.empresa.id,
        codigo: 'TPL-MAL-01',
        tipo: 'RECEPCION',
        descripcion: 'Template con columnas mal mapeadas',
        tieneCabecera: true,
        filaCabecera: 1,
        filaPrimerRegistro: 2,
        creadoPor: 'test',
        campos: {
          create: [
            { campo: 'NUMERO_PALLET', columna: 'ColumnaQueNoExiste1' },
            { campo: 'ESPECIE', columna: 'ColumnaQueNoExiste2' },
            { campo: 'VARIEDAD', columna: 'Variedad' },
            { campo: 'CATEGORIA', columna: 'Categoria' },
            { campo: 'ARTICULO', columna: 'Articulo' },
            { campo: 'CALIBRE', columna: 'Calibre' },
            { campo: 'CAJAS', columna: 'Cajas' },
            { campo: 'PRODUCTOR', columna: 'Productor' },
          ],
        },
      },
    })
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: templateMalMapeado.id,
    }, 'test')

    const excel = await armarExcel([filaBase(f)])
    await expect(
      subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test'),
    ).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('Etapa 1'),
      details: {
        diferencias: expect.arrayContaining([
          expect.stringContaining('ColumnaQueNoExiste1'),
          expect.stringContaining('ColumnaQueNoExiste2'),
        ]),
      },
    })
  })

  it('Etapa 2: junta TODOS los errores de filas incompletas/inválidas, no solo el primero', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    const excel = await armarExcel([
      filaBase(f, { pallet: 'P-001', especie: '' }),
      filaBase(f, { pallet: 'P-002', productor: '' }),
      filaBase(f, { pallet: 'P-003', cajas: 'no-es-numero' }),
    ])
    await expect(
      subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test'),
    ).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('Etapa 2'),
      details: {
        diferencias: expect.arrayContaining([
          expect.stringContaining('falta la Especie'),
          expect.stringContaining('falta el Productor'),
          expect.stringContaining('no es un número entero válido'),
        ]),
      },
    })
  })

  it('Etapa 3: junta TODOS los errores de maestros no encontrados en distintas filas, no solo el primero', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    const excel = await armarExcel([
      filaBase(f, { pallet: 'P-001', variedad: 'Variedad Inexistente' }),
      filaBase(f, { pallet: 'P-002', articulo: 'Articulo Inexistente' }),
      filaBase(f, { pallet: 'P-003', productor: 'PROD-INEXISTENTE' }),
    ])
    await expect(
      subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test'),
    ).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('Etapa 3'),
      details: {
        diferencias: expect.arrayContaining([
          expect.stringContaining('Variedad "Variedad Inexistente" no existe'),
          expect.stringContaining('Artículo/Embalaje "Articulo Inexistente" no existe'),
          expect.stringContaining('Productor "PROD-INEXISTENTE" no existe'),
        ]),
      },
    })
  })

  it('rechaza una Recepción sin OC y sin Proceso (ya no existe Consignación, 2026-10-01)', async () => {
    const f = await crearFixtures()
    const template = await crearTemplateCarga(f.empresa.id)
    await expect(
      crearRecepcion(f.empresa.id, {
        ordenCompraId: null,
        plantaId: f.planta.id,
        direccionPlantaId: f.direccionPlanta.id,
        templateCargaId: template.id,
      }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('tras un rechazo, permite corregir y reintentar (RECHAZADA sigue siendo editable/re-cargable)', async () => {
    const f = await crearFixtures()
    const oc = await crearOcEmitida(f, 100, 1)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id,
      plantaId: f.planta.id,
      direccionPlantaId: f.direccionPlanta.id,
      templateCargaId: template.id,
    }, 'test')

    const excelMalo = await armarExcel([filaBase(f, { cajas: 50 })])
    await expect(
      subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'malo.xlsx', mime: MIME_XLSX, datos: excelMalo }, 'test'),
    ).rejects.toMatchObject({ statusCode: 422 })
    expect((await obtenerRecepcion(f.empresa.id, recepcion.id)).estado).toBe('RECHAZADA')

    const excelBueno = await armarExcel([filaBase(f, { cajas: 100 })])
    const resultado = await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'bueno.xlsx', mime: MIME_XLSX, datos: excelBueno }, 'test')
    expect(resultado.recepcion.estado).toBe('VALIDADA')

    const adjuntos = await prisma.recepcionAdjunto.count({ where: { recepcionId: recepcion.id } })
    expect(adjuntos).toBe(2) // se conserva el intento fallido como evidencia
  })

  // Asignación masiva de notas a los pallets filtrados (2026-12-14).
  async function crearDosPallets(f: Awaited<ReturnType<typeof crearFixtures>>) {
    const oc = await crearOcEmitida(f, 200, 2)
    const template = await crearTemplateCarga(f.empresa.id)
    const recepcion = await crearRecepcion(f.empresa.id, {
      ordenCompraId: oc.id, plantaId: f.planta.id, direccionPlantaId: f.direccionPlanta.id, templateCargaId: template.id,
    }, 'test')
    const excel = await armarExcel([filaBase(f), filaBase(f, { pallet: 'P-002' })])
    await subirAdjunto(f.empresa.id, recepcion.id, { nombre: 'recepcion.xlsx', mime: MIME_XLSX, datos: excel }, 'test')
    return prisma.pallet.findMany({ where: { recepcionId: recepcion.id }, orderBy: { id: 'asc' } })
  }
  function asignarNotasMasivo(empresaId: number, body: Parameters<typeof asignarNotasMasivoSvc>[0]) {
    return empresaContext.run({ empresaId }, () => asignarNotasMasivoSvc(body))
  }

  it('asigna una Nota de Calidad y de Condición a todos los pallets indicados, o la quita con null', async () => {
    const f = await crearFixtures()
    const pallets = await crearDosPallets(f)
    expect(pallets).toHaveLength(2)
    const calidad = await prisma.notaCalidad.create({ data: { empresaId: f.empresa.id, codigo: 'A', descripcion: 'Calidad A', creadoPor: 'test', especies: { create: [{ especieId: f.especie.id }] } } })
    const condicion = await prisma.notaCondicion.create({ data: { empresaId: f.empresa.id, codigo: 'B', descripcion: 'Condición B', creadoPor: 'test', especies: { create: [{ especieId: f.especie.id }] } } })
    const ids = pallets.map((p) => p.id)

    expect(await asignarNotasMasivo(f.empresa.id, { palletIds: ids, notaCalidadId: calidad.id, notaCondicionId: condicion.id })).toEqual({ actualizados: 2 })
    let despues = await prisma.pallet.findMany({ where: { id: { in: ids } } })
    expect(despues.every((p) => p.notaCalidadId === calidad.id && p.notaCondicionId === condicion.id)).toBe(true)

    // Solo la de calidad: la de condición no se toca; null la quita.
    await asignarNotasMasivo(f.empresa.id, { palletIds: ids, notaCalidadId: null })
    despues = await prisma.pallet.findMany({ where: { id: { in: ids } } })
    expect(despues.every((p) => p.notaCalidadId === null && p.notaCondicionId === condicion.id)).toBe(true)
  })

  it('rechaza todo si la nota no aplica a la especie, está bloqueada o algún pallet ya no está libre', async () => {
    const f = await crearFixtures()
    const pallets = await crearDosPallets(f)
    const ids = pallets.map((p) => p.id)
    const otraEspecie = await prisma.especie.create({ data: { empresaId: f.empresa.id, codigo: 'CE', descripcion: 'Cereza', creadoPor: 'test' } })
    const ajena = await prisma.notaCalidad.create({ data: { empresaId: f.empresa.id, codigo: 'X', descripcion: 'Solo cereza', creadoPor: 'test', especies: { create: [{ especieId: otraEspecie.id }] } } })
    await expect(asignarNotasMasivo(f.empresa.id, { palletIds: ids, notaCalidadId: ajena.id })).rejects.toMatchObject({ statusCode: 422 })

    const bloqueada = await prisma.notaCalidad.create({ data: { empresaId: f.empresa.id, codigo: 'Z', descripcion: 'Bloqueada', bloqueado: true, creadoPor: 'test', especies: { create: [{ especieId: f.especie.id }] } } })
    await expect(asignarNotasMasivo(f.empresa.id, { palletIds: ids, notaCalidadId: bloqueada.id })).rejects.toMatchObject({ statusCode: 422 })

    const valida = await prisma.notaCalidad.create({ data: { empresaId: f.empresa.id, codigo: 'V', descripcion: 'Válida', creadoPor: 'test', especies: { create: [{ especieId: f.especie.id }] } } })
    await prisma.pallet.update({ where: { id: ids[1] }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await expect(asignarNotasMasivo(f.empresa.id, { palletIds: ids, notaCalidadId: valida.id })).rejects.toMatchObject({ statusCode: 422 })
    // Todo o nada: el pallet libre tampoco se tocó.
    expect((await prisma.pallet.findUniqueOrThrow({ where: { id: ids[0] } })).notaCalidadId).toBeNull()
  })
})

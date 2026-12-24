import { randomBytes } from 'node:crypto'
import { hashPassword } from '@better-auth/utils/password'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { prisma } from '../../src/lib/prisma.js'
import { redis } from '../../src/lib/redis.js'

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de integración requieren fas_test; recibido "${databaseName}"`)
}

const marca = `prof-edit-${randomBytes(5).toString('hex')}`
const password = 'PruebaSegura123!'
let app: FastifyInstance
let empresaId: number
let temporadaId: number
let clienteId: number
let monedaId: number
let condicionPagoId: number
let tipoEmbarqueId: number
let mercadoId: number
let paisId: number
let clausulaVentaId: number
let recepcionId: number
let productorId: number
let especieId: number
let variedadUnoId: number
let variedadDosId: number
let categoriaId: number
let calibreId: number
let articuloId: number
let etiquetaId: number
let totalHeaders: Record<string, string>
let lecturaHeaders: Record<string, string>
const userIds: string[] = []
let correlativo = 0

async function crearSesion(nivel: 'LECTURA' | 'TOTAL') {
  const sufijo = randomBytes(4).toString('hex')
  const userId = `${marca}-${nivel.toLowerCase()}-${sufijo}`
  const email = `${userId}@example.invalid`
  const perfil = await prisma.perfil.create({
    data: { codigo: `PER-${userId}`, descripcion: marca, creadoPor: 'test' },
  })
  const item = await prisma.itemMenu.upsert({
    where: { codigo: 'FACT_EXPORTACION' },
    update: {},
    create: { codigo: 'FACT_EXPORTACION', nombre: 'Facturación Exportación', seccion: 'Ventas' },
  })
  await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel } })
  await prisma.user.create({
    data: { id: userId, email, name: `QA ${nivel}`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
  })
  await prisma.account.create({
    data: {
      id: `acc-${userId}`, userId, providerId: 'credential', accountId: email,
      password: await hashPassword(password), createdAt: new Date(), updatedAt: new Date(),
    },
  })
  await prisma.usuario.create({
    data: { id: userId, nombre: `QA ${nivel}`, email, perfilId: perfil.id, empresaPredeterminadaId: empresaId, creadoPor: 'test' },
  })
  await prisma.usuarioEmpresa.create({ data: { usuarioId: userId, empresaId, creadoPor: 'test' } })
  userIds.push(userId)

  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } })
  expect(login.statusCode, login.body).toBe(200)
  const setCookie = login.headers['set-cookie']
  return {
    cookie: (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0],
    'x-empresa-id': String(empresaId),
    'x-temporada-id': String(temporadaId),
  }
}

async function crearEscenario() {
  correlativo += 1
  const notaVenta = await prisma.notaVenta.create({
    data: {
      empresaId, temporadaId, folio: correlativo, fecha: new Date('2026-12-01T00:00:00Z'),
      clienteId, tipoEmbarqueId, mercadoId, paisDestinoId: paisId, monedaId,
      condicionPagoId, clausulaVentaId, tipoVenta: 'EXPORTACION', creadoPor: 'test',
      detalles: {
        create: {
          fechaCompromiso: new Date('2026-12-15T00:00:00Z'), especieId, articuloId, categoriaId,
          cantidadPallets: 1, cajasPorPallet: 30, cajas: 30, precio: 10,
          variedades: { create: [{ variedadId: variedadUnoId }, { variedadId: variedadDosId }] },
          calibres: { create: { calibreId } },
        },
      },
    },
  })
  const embarque = await prisma.embarque.create({
    data: {
      empresaId, temporadaId, notaVentaId: notaVenta.id,
      numeroInstructivo: `${marca}-${correlativo}`, despachadoEn: new Date(), despachadoPor: 'test',
      clausulaVentaId, paisDestinoId: paisId, creadoPor: 'test',
    },
  })
  await prisma.pallet.create({
    data: {
      empresaId, temporadaId, recepcionId, numeroPallet: `${marca}-P-${correlativo}`,
      origen: 'COMPRA', embarqueId: embarque.id, productorId, completo: true,
      lineas: {
        create: [
          { especieId, variedadId: variedadUnoId, categoriaId, articuloId, calibreId, etiquetaId, cajas: 10 },
          { especieId, variedadId: variedadDosId, categoriaId, articuloId, calibreId, etiquetaId, cajas: 20 },
        ],
      },
    },
  })
  const proforma = await prisma.proforma.create({
    data: {
      empresaId, temporadaId, embarqueId: embarque.id, codigo: `${marca}-PRO-${correlativo}`,
      clienteId, monedaId, condicionPagoId, dimensionesAgrupacion: [], idioma: 'ES',
      fechaDocumento: new Date('2026-12-20T00:00:00Z'), montoTotal: 300,
      montoFlete: 30,
      observaciones: 'Observación original', estado: 'EMITIDA', creadoPorId: userIds[0]!,
      lineas: {
        create: {
          descripcion: 'Cereza', especieId, cantidadCajas: 30, precioUnitario: 10, montoLinea: 300,
        },
      },
    },
    include: { lineas: true },
  })
  return { embarque, proforma }
}

function bodySinAgrupar(precioUnitario: number, observaciones: string) {
  return {
    dimensiones: [], idioma: 'ES', fechaDocumento: '2026-12-21', observaciones,
    montoFlete: 30,
    lineas: [{ descripcion: 'Cereza', especieId, cantidadCajas: 30, precioUnitario }],
  }
}

function bodyPorVariedad() {
  return {
    dimensiones: ['VARIEDAD'], idioma: 'ES', fechaDocumento: '2026-12-22', observaciones: 'Separada por variedad',
    montoFlete: 30,
    lineas: [
      { descripcion: 'Cereza - Variedad Uno', especieId, variedadId: variedadUnoId, cantidadCajas: 10, precioUnitario: 11 },
      { descripcion: 'Cereza - Variedad Dos', especieId, variedadId: variedadDosId, cantidadCajas: 20, precioUnitario: 12 },
    ],
  }
}

async function editar(id: number, payload: unknown, headers = totalHeaders) {
  return app.inject({ method: 'PUT', url: `/api/ventas/cobranza/proformas/${id}`, headers, payload })
}

describe('Editar Proforma de Exportación', () => {
  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
    const empresa = await prisma.empresa.create({
      data: { codigo: `EMP-${marca}`, razonSocial: 'Empresa QA edición Proforma', creadoPor: 'test' },
    })
    empresaId = empresa.id
    const temporada = await prisma.temporada.create({
      data: {
        empresaId, codigo: `TEMP-${marca}`, descripcion: 'Temporada QA',
        fechaInicio: new Date('2026-01-01T00:00:00Z'), fechaTermino: new Date('2026-12-31T00:00:00Z'),
        predeterminada: true, creadoPor: 'test',
      },
    })
    temporadaId = temporada.id
    const pais = await prisma.pais.create({ data: { codigo: `P-${marca}`, descripcion: 'País QA', creadoPor: 'test' } })
    paisId = pais.id
    const cliente = await prisma.entidad.create({
      data: {
        empresaId, paisId, codigo: `CLI-${marca}`, descripcion: 'Cliente exterior',
        razonSocial: 'Cliente exterior QA', tipos: ['CLIENTE_NACIONAL'], creadoPor: 'test',
      },
    })
    clienteId = cliente.id
    const productor = await prisma.entidad.create({
      data: {
        empresaId, paisId, codigo: `PROD-${marca}`, descripcion: 'Productor QA',
        razonSocial: 'Productor QA', tipos: ['PRODUCTOR'], creadoPor: 'test',
      },
    })
    productorId = productor.id
    const planta = await prisma.entidad.create({
      data: {
        empresaId, paisId, codigo: `PLA-${marca}`, descripcion: 'Planta QA',
        razonSocial: 'Planta QA', tipos: ['PLANTA'], creadoPor: 'test',
      },
    })
    const direccion = await prisma.entidadDireccion.create({
      data: { entidadId: planta.id, codigo: `DIR-${marca}`, descripcion: 'Dirección QA', paisId, direccion: 'Calle QA 1', creadoPor: 'test' },
    })
    const grupoMercado = await prisma.grupoMercado.create({
      data: { empresaId, codigo: `GM-${marca}`, descripcion: 'Grupo mercado QA', creadoPor: 'test' },
    })
    const mercado = await prisma.mercado.create({
      data: { empresaId, grupoMercadoId: grupoMercado.id, codigo: `MER-${marca}`, descripcion: 'Mercado QA', creadoPor: 'test' },
    })
    mercadoId = mercado.id
    const tipoEmbarque = await prisma.tipoEmbarque.create({
      data: { codigo: `TE-${marca}`, descripcion: 'Marítimo QA', creadoPor: 'test' },
    })
    tipoEmbarqueId = tipoEmbarque.id
    const moneda = await prisma.moneda.create({
      data: { codigo: `CLP-${marca}`, descripcion: 'Peso QA', esMonedaBase: true, creadoPor: 'test' },
    })
    monedaId = moneda.id
    const condicionPago = await prisma.condicionPago.create({
      data: { empresaId, codigo: `CP-${marca}`, descripcion: 'Contado QA', tipo: 'VENTA', creadoPor: 'test' },
    })
    condicionPagoId = condicionPago.id
    const clausula = await prisma.clausulaVenta.create({
      data: { empresaId, codigo: `CFR-${marca}`, descripcion: 'CFR QA', requiereFlete: true, creadoPor: 'test' },
    })
    clausulaVentaId = clausula.id
    const especie = await prisma.especie.create({
      data: { empresaId, codigo: `ESP-${marca}`, descripcion: 'Cereza', creadoPor: 'test' },
    })
    especieId = especie.id
    const grupoVariedad = await prisma.grupoVariedad.create({
      data: { empresaId, codigo: `GV-${marca}`, descripcion: 'Grupo QA', especieId, creadoPor: 'test' },
    })
    const [variedadUno, variedadDos] = await Promise.all([
      prisma.variedad.create({ data: { empresaId, codigo: `V1-${marca}`, descripcion: 'Variedad Uno', especieId, grupoVariedadId: grupoVariedad.id, creadoPor: 'test' } }),
      prisma.variedad.create({ data: { empresaId, codigo: `V2-${marca}`, descripcion: 'Variedad Dos', especieId, grupoVariedadId: grupoVariedad.id, creadoPor: 'test' } }),
    ])
    variedadUnoId = variedadUno.id
    variedadDosId = variedadDos.id
    const categoria = await prisma.categoria.create({
      data: { empresaId, codigo: `CAT-${marca}`, descripcion: 'Categoría QA', especieId, orden: 1, control: [], creadoPor: 'test' },
    })
    categoriaId = categoria.id
    const calibre = await prisma.calibre.create({
      data: { empresaId, codigo: `CAL-${marca}`, descripcion: 'Calibre QA', especieId, orden: 1, control: [], creadoPor: 'test' },
    })
    calibreId = calibre.id
    const unidad = await prisma.unidadMedida.create({
      data: { empresaId, codigo: `UNI-${marca}`, descripcion: 'Caja QA', creadoPor: 'test' },
    })
    const etiqueta = await prisma.etiqueta.create({
      data: { empresaId, codigo: `ET-${marca}`, descripcion: 'Etiqueta QA', creadoPor: 'test' },
    })
    etiquetaId = etiqueta.id
    const articulo = await prisma.articulo.create({
      data: {
        empresaId, tipo: 'EMBALAJE', codigo: `ART-${marca}`, descripcion: 'Caja QA',
        unidadId: unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId, especieId,
      },
    })
    articuloId = articulo.id
    const recepcion = await prisma.recepcion.create({
      data: {
        empresaId, temporadaId, numero: `REC-${marca}`, origen: 'COMPRA',
        plantaId: planta.id, direccionPlantaId: direccion.id, creadoPor: 'test',
      },
    })
    recepcionId = recepcion.id
    await prisma.prefijoCodigo.create({
      data: { empresaId, modelo: 'facturaExportacion', prefijo: `FE-${marca}-`, digitos: 3, creadoPor: 'test' },
    })
    totalHeaders = await crearSesion('TOTAL')
    lecturaHeaders = await crearSesion('LECTURA')
  })

  afterAll(async () => {
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuarioEmpresa.deleteMany({ where: { usuarioId: { in: userIds } } })
    await prisma.usuario.updateMany({ where: { id: { in: userIds } }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    for (const id of userIds) await prisma.$executeRaw`DELETE FROM "User" WHERE "id" = ${id}`
    await prisma.perfilAcceso.deleteMany({ where: { perfil: { descripcion: marca } } })
    await prisma.perfil.updateMany({ where: { descripcion: marca }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await prisma.empresa.update({ where: { id: empresaId }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await app.close()
    await prisma.$disconnect()
    await redis.quit()
  })

  it('edita precio unitario y observaciones, y recalcula el monto total', async () => {
    const { proforma } = await crearEscenario()
    const response = await editar(proforma.id, bodySinAgrupar(12.5, 'Observación editada'))

    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().data).toMatchObject({ observaciones: 'Observación editada' })
    expect(Number(response.json().data.montoTotal)).toBe(375)
    expect(Number(response.json().data.lineas[0].precioUnitario)).toBe(12.5)
    expect(Number(response.json().data.lineas[0].montoLinea)).toBe(375)
  })

  it('permite editar con Factura de Exportación y conserva sus líneas y montos originales', async () => {
    const { proforma } = await crearEscenario()
    const crearFactura = await app.inject({
      method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/factura-exportacion`, headers: totalHeaders,
    })
    expect(crearFactura.statusCode, crearFactura.body).toBe(201)
    const facturaAntes = await prisma.facturaExportacion.findUniqueOrThrow({
      where: { id: crearFactura.json().data.id }, include: { lineas: { orderBy: { id: 'asc' } } },
    })

    const response = await editar(proforma.id, bodySinAgrupar(15, 'Proforma cambió; factura no'))
    expect(response.statusCode, response.body).toBe(200)

    const facturaDespues = await prisma.facturaExportacion.findUniqueOrThrow({
      where: { id: facturaAntes.id }, include: { lineas: { orderBy: { id: 'asc' } } },
    })
    expect(facturaDespues.montoTotal.toString()).toBe(facturaAntes.montoTotal.toString())
    expect(facturaDespues.observaciones).toBe(facturaAntes.observaciones)
    expect(facturaDespues.lineas.map((l) => [l.descripcion, l.cantidadCajas, l.precioUnitario.toString(), l.montoLinea.toString()]))
      .toEqual(facturaAntes.lineas.map((l) => [l.descripcion, l.cantidadCajas, l.precioUnitario.toString(), l.montoLinea.toString()]))
  })

  it('reemplaza líneas con soft delete y los GET solo devuelven las vigentes', async () => {
    const { embarque, proforma } = await crearEscenario()
    const idsAnteriores = proforma.lineas.map((linea) => linea.id)
    const response = await editar(proforma.id, bodyPorVariedad())

    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().data.dimensionesAgrupacion).toEqual(['VARIEDAD'])
    expect(response.json().data.lineas).toHaveLength(2)

    const todas = await prisma.proformaLinea.findMany({ where: { proformaId: proforma.id }, orderBy: { id: 'asc' } })
    expect(todas).toHaveLength(3)
    expect(todas.filter((linea) => idsAnteriores.includes(linea.id)).every((linea) => linea.eliminadoEn !== null)).toBe(true)
    expect(todas.filter((linea) => !idsAnteriores.includes(linea.id)).every((linea) => linea.eliminadoEn === null)).toBe(true)

    const getPorId = await app.inject({ method: 'GET', url: `/api/ventas/cobranza/proformas/${proforma.id}`, headers: totalHeaders })
    const getPorEmbarque = await app.inject({ method: 'GET', url: `/api/ventas/cobranza/embarques/${embarque.id}/proforma`, headers: totalHeaders })
    expect(getPorId.statusCode, getPorId.body).toBe(200)
    expect(getPorEmbarque.statusCode, getPorEmbarque.body).toBe(200)
    expect(getPorId.json().data.lineas).toHaveLength(2)
    expect(getPorEmbarque.json().data.lineas).toHaveLength(2)
    expect(getPorId.json().data.lineas.map((linea: { id: number }) => linea.id)).not.toContain(idsAnteriores[0])
  })

  it('rechaza una línea ajena a la fruta del Embarque sin modificar la Proforma', async () => {
    const { proforma } = await crearEscenario()
    const antes = await prisma.proforma.findUniqueOrThrow({ where: { id: proforma.id }, include: { lineas: true } })
    const invalido = bodySinAgrupar(99, 'No debe persistir')
    invalido.lineas[0]!.especieId = 2_147_483_647
    const response = await editar(proforma.id, invalido)

    expect([400, 422]).toContain(response.statusCode)
    const despues = await prisma.proforma.findUniqueOrThrow({ where: { id: proforma.id }, include: { lineas: true } })
    expect(despues.montoTotal.toString()).toBe(antes.montoTotal.toString())
    expect(despues.observaciones).toBe(antes.observaciones)
    expect(despues.lineas).toHaveLength(antes.lineas.length)
    expect(despues.lineas[0]).toMatchObject({ id: antes.lineas[0]!.id, eliminadoEn: null })
  })

  it('rechaza Proforma anulada, id inexistente y usuario con permiso LECTURA', async () => {
    const { proforma } = await crearEscenario()
    await prisma.proforma.update({
      where: { id: proforma.id },
      data: { estado: 'ANULADA', eliminadoEn: new Date(), eliminadoPor: 'test' },
    })

    const anulada = await editar(proforma.id, bodySinAgrupar(10, 'Anulada'))
    const inexistente = await editar(2_147_483_647, bodySinAgrupar(10, 'Inexistente'))
    const soloLectura = await editar(proforma.id, bodySinAgrupar(10, 'Sin permiso'), lecturaHeaders)

    expect([400, 422]).toContain(anulada.statusCode)
    expect(inexistente.statusCode, inexistente.body).toBe(404)
    expect(soloLectura.statusCode, soloLectura.body).toBe(403)
  })

  it('refactura tras NC, conserva la anulada por id y expone la nueva en consultas y listado', async () => {
    const { embarque, proforma } = await crearEscenario()
    const primera = await app.inject({
      method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/factura-exportacion`, headers: totalHeaders,
    })
    expect(primera.statusCode, primera.body).toBe(201)
    const facturaAnulada = primera.json().data
    await prisma.facturaExportacion.update({
      where: { id: facturaAnulada.id },
      data: { estado: 'ANULADA', estadoCobranza: 'ANULADA' },
    })

    const sinFacturaVigente = await app.inject({
      method: 'GET', url: `/api/ventas/cobranza/embarques/${embarque.id}/factura-exportacion`, headers: totalHeaders,
    })
    expect(sinFacturaVigente.statusCode, sinFacturaVigente.body).toBe(200)
    expect(sinFacturaVigente.json().data).toBeNull()

    const anuladaPorId = await app.inject({
      method: 'GET', url: `/api/ventas/cobranza/facturas-exportacion/${facturaAnulada.id}`, headers: totalHeaders,
    })
    expect(anuladaPorId.statusCode, anuladaPorId.body).toBe(200)
    expect(anuladaPorId.json().data).toMatchObject({ id: facturaAnulada.id, codigo: facturaAnulada.codigo, estado: 'ANULADA' })

    const edicion = await editar(proforma.id, { ...bodySinAgrupar(14, 'Flete corregido tras NC'), montoFlete: 45 })
    expect(edicion.statusCode, edicion.body).toBe(200)
    expect(Number(edicion.json().data.montoFlete)).toBe(45)

    const segunda = await app.inject({
      method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/factura-exportacion`, headers: totalHeaders,
    })
    expect(segunda.statusCode, segunda.body).toBe(201)
    const facturaVigente = segunda.json().data
    expect(facturaVigente).toMatchObject({ estado: 'BORRADOR' })
    expect(facturaVigente.id).not.toBe(facturaAnulada.id)
    expect(facturaVigente.codigo).not.toBe(facturaAnulada.codigo)
    expect(Number(facturaVigente.montoFlete)).toBe(45)

    const vigentePorEmbarque = await app.inject({
      method: 'GET', url: `/api/ventas/cobranza/embarques/${embarque.id}/factura-exportacion`, headers: totalHeaders,
    })
    expect(vigentePorEmbarque.statusCode, vigentePorEmbarque.body).toBe(200)
    expect(vigentePorEmbarque.json().data.id).toBe(facturaVigente.id)

    const listado = await app.inject({
      method: 'GET',
      url: `/api/ventas/cobranza/exportacion/embarques-despachados?folio=${encodeURIComponent(embarque.numeroInstructivo)}`,
      headers: totalHeaders,
    })
    expect(listado.statusCode, listado.body).toBe(200)
    expect(listado.json().data).toHaveLength(1)
    expect(listado.json().data[0].facturasExportacion[0]).toMatchObject({ id: facturaVigente.id, estado: 'BORRADOR' })

    const tercera = await app.inject({
      method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/factura-exportacion`, headers: totalHeaders,
    })
    expect([400, 422]).toContain(tercera.statusCode)
  })

  it('permite anular la Proforma cuando la Factura del Embarque quedó ANULADA por NC', async () => {
    const { proforma } = await crearEscenario()
    const crearFactura = await app.inject({
      method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/factura-exportacion`, headers: totalHeaders,
    })
    expect(crearFactura.statusCode, crearFactura.body).toBe(201)
    await prisma.facturaExportacion.update({
      where: { id: crearFactura.json().data.id },
      data: { estado: 'ANULADA', estadoCobranza: 'ANULADA' },
    })

    const response = await app.inject({
      method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/anular`, headers: totalHeaders,
    })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().data.estado).toBe('ANULADA')
  })

  it('bloquea anular la Proforma con Factura BORRADOR, ENVIADA_SII o APROBADA vigente', async () => {
    for (const estado of ['BORRADOR', 'ENVIADA_SII', 'APROBADA'] as const) {
      const { proforma } = await crearEscenario()
      const crearFactura = await app.inject({
        method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/factura-exportacion`, headers: totalHeaders,
      })
      expect(crearFactura.statusCode, crearFactura.body).toBe(201)
      await prisma.facturaExportacion.update({ where: { id: crearFactura.json().data.id }, data: { estado } })

      const response = await app.inject({
        method: 'POST', url: `/api/ventas/cobranza/proformas/${proforma.id}/anular`, headers: totalHeaders,
      })
      expect([400, 422], `${estado}: ${response.body}`).toContain(response.statusCode)
    }
  })
})

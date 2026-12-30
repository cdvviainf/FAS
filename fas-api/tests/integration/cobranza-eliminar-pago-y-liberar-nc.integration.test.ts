import { empresaContext } from '../../src/lib/empresa-context.js'
import { marcarNcAprobadaYAnularFactura } from '../../src/modules/ventas/cobranza/nota-credito.repository.js'
import { liberarPagosDeFacturaAnulada } from '../../src/modules/ventas/cobranza/pago.repository.js'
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

let app: FastifyInstance
const marca = `cb16-${randomBytes(5).toString('hex')}`
const userIds: string[] = []
let empresaId: number
let temporadaId: number
let monedaId: number, paisId: number, mercadoId: number, tipoEmbarqueId: number
let total: Record<string, string>, lectura: Record<string, string>
let secuencia = 0

async function crearSesion(nivelCobranza: 'LECTURA' | 'TOTAL') {
  const sufijo = randomBytes(5).toString('hex')
  const userId = `${marca}-${sufijo}`
  const email = `${userId}@example.invalid`
  const password = 'PruebaSegura123!'
  const perfil = await prisma.perfil.create({
    data: { codigo: `PER-${userId}`, descripcion: marca, creadoPor: 'test' },
  })
  const cobranza = await prisma.itemMenu.upsert({
    where: { codigo: 'VENTAS_COBRANZA' },
    update: {},
    create: { codigo: 'VENTAS_COBRANZA', nombre: 'Cobranza', seccion: 'Ventas' },
  })
  await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: cobranza.id, nivel: nivelCobranza } })
  await prisma.user.create({
    data: { id: userId, email, name: 'QA cobranza', emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
  })
  await prisma.account.create({
    data: {
      id: `acc-${userId}`,
      userId,
      providerId: 'credential',
      accountId: email,
      password: await hashPassword(password),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  })
  await prisma.usuario.create({
    data: {
      id: userId,
      nombre: 'QA cobranza',
      email,
      perfilId: perfil.id,
      empresaPredeterminadaId: empresaId,
      creadoPor: 'test',
    },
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

describe('Cobranza: CB16b y CB17', () => {
  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()

    const empresa = await prisma.empresa.create({
      data: { codigo: `EMP-${marca}`, razonSocial: 'Empresa cobranza', creadoPor: 'test' },
    })
    empresaId = empresa.id
    const temporada = await prisma.temporada.create({
      data: {
        empresaId,
        codigo: `T-${marca}`,
        descripcion: 'Temporada cobranza',
        fechaInicio: new Date('2026-01-01T00:00:00Z'),
        fechaTermino: new Date('2026-12-31T00:00:00Z'),
        predeterminada: true,
        creadoPor: 'test',
      },
    })
    temporadaId = temporada.id
    const pais =
      (await prisma.pais.findFirst({ where: { eliminadoEn: null } })) ??
      (await prisma.pais.create({ data: { codigo: `P-${marca}`, descripcion: 'País test', creadoPor: 'test' } }))
    const moneda =
      (await prisma.moneda.findFirst({ where: { codigo: 'USD', eliminadoEn: null } })) ??
      (await prisma.moneda.create({ data: { codigo: 'USD', descripcion: 'Dólar', creadoPor: 'test' } }))
    monedaId = moneda.id
    paisId = pais.id
    const base = { empresaId, codigo: marca, descripcion: marca, creadoPor: 'test' }
    const grupo = await prisma.grupoMercado.create({ data: base })
    mercadoId = (await prisma.mercado.create({ data: { ...base, grupoMercadoId: grupo.id } })).id
    tipoEmbarqueId = (
      (await prisma.tipoEmbarque.findFirst({ where: { eliminadoEn: null } })) ??
      (await prisma.tipoEmbarque.create({ data: { codigo: marca, descripcion: marca, creadoPor: 'test' } }))
    ).id
    await prisma.prefijoCodigo.create({
      data: { empresaId, modelo: 'pago', prefijo: 'PAG', digitos: 5, creadoPor: 'test' },
    })
    total = await crearSesion('TOTAL')
    lectura = await crearSesion('LECTURA')
  })
  afterAll(async () => {
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuarioEmpresa.deleteMany({ where: { usuarioId: { in: userIds } } })
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuario.updateMany({
      where: { id: { in: userIds } },
      data: { eliminadoEn: new Date(), eliminadoPor: 'test' },
    })
    for (const id of userIds) await prisma.$executeRaw`DELETE FROM "User" WHERE "id" = ${id}`
    await prisma.perfilAcceso.deleteMany({ where: { perfil: { descripcion: marca } } })
    await prisma.perfil.updateMany({
      where: { descripcion: marca },
      data: { eliminadoEn: new Date(), eliminadoPor: 'test' },
    })
    await prisma.empresa.update({ where: { id: empresaId }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await app.close()
    await prisma.$disconnect()
    await redis.quit()
  })

  const url = '/api/ventas/cobranza'
  async function post(path: string, payload?: Record<string, unknown>, status = 200, headers = total) {
    const res = await app.inject({ method: 'POST', url: url + path, headers, payload })
    expect(res.statusCode, res.body).toBe(status)
    return res.json()
  }
  async function listar(path: string) {
    const res = await app.inject({ method: 'GET', url: url + path, headers: total })
    expect(res.statusCode, res.body).toBe(200)
    return res.json().data
  }
  function enEmpresa<T>(fn: () => Promise<T>) {
    return empresaContext.run({ empresaId, temporadaId }, fn)
  }
  async function fixtures() {
    const cliente = await prisma.entidad.create({
      data: {
        empresaId,
        paisId,
        codigo: 'CLI-' + ++secuencia,
        descripcion: marca,
        razonSocial: marca,
        tipos: ['CLIENTE_EXTRANJERO'],
        creadoPor: 'test',
      },
    })
    const clienteId = cliente.id
    const base = { empresaId, temporadaId, clienteId, monedaId }
    async function factura() {
      const folio = ++secuencia
      const fecha = new Date('2026-12-01')
      const nota = await prisma.notaVenta.create({
        data: { ...base, folio, fecha, tipoEmbarqueId, mercadoId, paisDestinoId: paisId, creadoPor: 'test' },
      })
      const embarque = await prisma.embarque.create({
        data: { empresaId, temporadaId, notaVentaId: nota.id, numeroInstructivo: marca + folio, creadoPor: 'test' },
      })
      const doc = { ...base, embarqueId: embarque.id, montoTotal: 300, creadoPorId: userIds[0]! }
      const proforma = await prisma.proforma.create({ data: { ...doc, codigo: 'PRO' + folio } })
      return prisma.facturaExportacion.create({
        data: {
          ...doc,
          proformaId: proforma.id,
          codigo: 'FEX' + folio,
          folio,
          fechaDocumento: fecha,
          fechaEmision: fecha,
          estado: 'APROBADA',
          estadoCobranza: 'PENDIENTE',
          cuotas: {
            create: [60, 240].map((montoCuota, i) => ({
              numeroCuota: i + 1,
              fechaReferencia: 'FACTURA' as const,
              plazoDias: 30 * (i + 1),
              montoCuota,
              saldoPendiente: montoCuota,
              fechaVencimiento: new Date('2099-0' + (i + 1) + '-01'),
            })),
          },
        },
      })
    }
    async function pagar(monto: number, ...abonos: [number, number][]) {
      const result = await post(
        '/pagos',
        {
          clienteId,
          monedaId,
          monto,
          fecha: '2026-12-14',
          medioPago: 'TRANSFERENCIA',
          aplicaciones: abonos.map(([facturaId, montoAplicado]) => ({
            tipoFactura: 'EXPORTACION',
            facturaId,
            montoAplicado,
          })),
        },
        201,
      )
      return result.data.id as number
    }
    // La ruta DTE 112 exige Aduana y receptor completos. Probamos la transacción de timbrado desde BORRADOR.
    async function anular(facturaExportacionId: number) {
      const folio = ++secuencia
      return enEmpresa(async () => {
        const nc = await prisma.notaCredito.create({
          data: {
            ...base,
            facturaExportacionId,
            codigo: 'NC' + folio,
            tipoDte: 112,
            montoTotal: 300,
            estado: 'BORRADOR',
            creadoPorId: userIds[0]!,
          },
        })
        const aprobada = await marcarNcAprobadaYAnularFactura(
          'EXPORTACION',
          nc.id,
          facturaExportacionId,
          { folio, trackIdSii: null, fechaEmision: new Date() },
          userIds[0]!,
        )
        expect(aprobada.estado).toBe('APROBADA')
        expect(await estado(facturaExportacionId)).toMatchObject({ estado: 'ANULADA', estadoCobranza: 'ANULADA' })
        return nc
      })
    }
    return {
      factura,
      pagar,
      anular,
      saldos: () => listar('/clientes/' + clienteId + '/saldo-a-favor'),
      pagos: () => listar('/pagos?clienteId=' + clienteId),
    }
  }
  async function estado(id: number) {
    const { estado, estadoCobranza, cuotas } = await prisma.facturaExportacion.findUniqueOrThrow({
      where: { id },
      include: { cuotas: { orderBy: { numeroCuota: 'asc' } } },
    })
    return {
      estado,
      estadoCobranza,
      cuotas: cuotas.map((c) => ({
        pagado: Number(c.montoPagado),
        pendiente: Number(c.saldoPendiente),
        estado: c.estado,
      })),
    }
  }
  const eliminar = (id: number, status = 200, headers = total) =>
    post('/pagos/' + id + '/eliminar', undefined, status, headers)
  const aplicar = (id: number, facturaId: number, monto: number) =>
    post('/saldo-a-favor/' + id + '/aplicar', { tipoFactura: 'EXPORTACION', facturaId, monto })
  const pendiente = {
    estadoCobranza: 'PENDIENTE',
    cuotas: [
      { pagado: 0, pendiente: 60, estado: 'PENDIENTE' },
      { pagado: 0, pendiente: 240, estado: 'PENDIENTE' },
    ],
  }

  it('revierte 100 repartidos entre dos cuotas, conserva el pago eliminado y lo excluye del listado', async () => {
    const f = await fixtures()
    const { id } = await f.factura()
    const pago = await f.pagar(100, [id, 100])
    expect((await estado(id)).cuotas).toMatchObject([{ pagado: 60 }, { pagado: 40 }])
    expect(await f.pagos()).toMatchObject([{ id: pago }])
    await eliminar(pago)
    expect(await estado(id)).toMatchObject(pendiente)
    expect(await f.pagos()).toEqual([])
    expect(await prisma.pago.findUniqueOrThrow({ where: { id: pago } })).toMatchObject({
      eliminadoEn: expect.any(Date),
      eliminadoPor: userIds[0],
    })
  })
  it('reabre dos facturas pagadas y elimina el remanente sin uso', async () => {
    const f = await fixtures()
    const a = await f.factura(),
      b = await f.factura()
    const pago = await f.pagar(650, [a.id, 300], [b.id, 300])
    const [saldo] = await f.saldos()
    expect(saldo.pagoOrigen.id).toBe(pago)
    expect(Number(saldo.montoDisponible)).toBe(50)
    for (const doc of [a, b]) expect((await estado(doc.id)).estadoCobranza).toBe('PAGADA')
    await eliminar(pago)
    for (const doc of [a, b]) expect(await estado(doc.id)).toMatchObject(pendiente)
    expect(await f.saldos()).toEqual([])
    expect((await prisma.saldoAFavorCliente.findUniqueOrThrow({ where: { id: saldo.id } })).eliminadoEn).toBeInstanceOf(
      Date,
    )
  })

  it('rechaza eliminar un pago con remanente parcialmente aplicado sin cambiar facturas, pago ni saldo', async () => {
    const f = await fixtures()
    const a = await f.factura(),
      b = await f.factura()
    const pago = await f.pagar(350, [a.id, 300])
    const [saldo] = await f.saldos()
    await aplicar(saldo.id, b.id, 20)
    const leer = async () => ({
      a: await estado(a.id),
      b: await estado(b.id),
      pagos: await f.pagos(),
      saldos: await f.saldos(),
    })
    const antes = await leer()
    expect(Number(antes.saldos[0].montoDisponible)).toBe(30)
    expect(JSON.stringify(await eliminar(pago, 422))).toMatch(/ya se aplicó/)
    expect(await leer()).toEqual(antes)
  })

  it('exige TOTAL y rechaza una segunda eliminación', async () => {
    const f = await fixtures()
    const { id } = await f.factura()
    const pago = await f.pagar(100, [id, 100])
    await eliminar(pago, 403, lectura)
    await eliminar(pago)
    await eliminar(pago, 404)
    expect(await estado(id)).toMatchObject(pendiente)
  })

  async function anularConAbonos() {
    const f = await fixtures()
    const doc = await f.factura()
    const pago = await f.pagar(100, [doc.id, 100])
    await f.pagar(50)
    const [anticipo] = await f.saldos()
    await aplicar(anticipo.id, doc.id, 50)
    const nc = await f.anular(doc.id)
    return { f, doc, pago, nc }
  }

  it('libera una sola vez 100 del pago y 50 del anticipo con origen en la NC y su factura', async () => {
    const { f, doc, nc } = await anularConAbonos()
    const saldos = await f.saldos()
    expect(saldos).toMatchObject([
      {
        moneda: { id: monedaId },
        notaCreditoOrigen: { id: nc.id, codigo: nc.codigo, facturaExportacion: { codigo: doc.codigo } },
      },
    ])
    expect(Number(saldos[0].montoOriginal)).toBe(150)
    expect(Number(saldos[0].montoDisponible)).toBe(150)
    await enEmpresa(() =>
      prisma.$transaction((tx) => liberarPagosDeFacturaAnulada(tx, 'EXPORTACION', doc.id, nc.id, userIds[0]!)),
    )
    expect(await f.saldos()).toEqual(saldos)
    expect(await prisma.saldoAFavorCliente.count({ where: { notaCreditoOrigenId: nc.id } })).toBe(1)
  })

  it('protege el saldo liberado y permite aplicarlo a otra factura del mismo cliente y moneda', async () => {
    const { f } = await anularConAbonos()
    const [saldo] = await f.saldos()
    const error = await post('/saldo-a-favor/' + saldo.id + '/eliminar', undefined, 422)
    expect(JSON.stringify(error)).toMatch(/Nota de Crédito/)
    const nueva = await f.factura()
    await aplicar(saldo.id, nueva.id, 150)
    expect((await estado(nueva.id)).cuotas).toMatchObject([
      { pagado: 60, pendiente: 0 },
      { pagado: 90, pendiente: 150 },
    ])
    expect(await f.saldos()).toEqual([])
  })

  it('impide eliminar el pago de una factura anulada', async () => {
    const { f, pago } = await anularConAbonos()
    const antes = await f.saldos()
    expect(JSON.stringify(await eliminar(pago, 422))).toMatch(/factura .*anulada/i)
    expect(await f.pagos()).toContainEqual(expect.objectContaining({ id: pago }))
    expect(await f.saldos()).toEqual(antes)
  })

  it('anula sin crear saldo cuando no hay pagos', async () => {
    const f = await fixtures()
    const doc = await f.factura()
    const nc = await f.anular(doc.id)
    expect(await f.saldos()).toEqual([])
    expect(await prisma.saldoAFavorCliente.count({ where: { notaCreditoOrigenId: nc.id } })).toBe(0)
  })
})

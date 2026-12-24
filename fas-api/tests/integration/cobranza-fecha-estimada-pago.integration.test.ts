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
const marca = `fep-${randomBytes(5).toString('hex')}`
const userIds: string[] = []
let empresaId: number
let temporadaId: number
let clienteId: number
let cuotaId: number

async function crearSesion(nivelCobranza: 'LECTURA' | 'TOTAL', configEmpresas = false) {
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
  if (configEmpresas) {
    const empresas = await prisma.itemMenu.upsert({
      where: { codigo: 'CONFIG_EMPRESAS' },
      update: {},
      create: { codigo: 'CONFIG_EMPRESAS', nombre: 'Empresas', seccion: 'Configuración' },
    })
    await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: empresas.id, nivel: 'TOTAL' } })
  }
  await prisma.user.create({
    data: { id: userId, email, name: 'QA fecha estimada', emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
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
    data: { id: userId, nombre: 'QA fecha estimada', email, perfilId: perfil.id, empresaPredeterminadaId: empresaId, creadoPor: 'test' },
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

async function documentos(headers: Record<string, string>) {
  const response = await app.inject({
    method: 'GET',
    url: `/api/ventas/cobranza/clientes/${clienteId}/documentos-pendientes`,
    headers,
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().data as Array<{ cuotas: Array<{ id: number; fechaEstimadaPago: string | null; fechaEstimadaPagoManual: boolean }> }>
}

function cuotaEn(data: Awaited<ReturnType<typeof documentos>>) {
  return data.flatMap((factura) => factura.cuotas).find((cuota) => cuota.id === cuotaId)
}

describe('Cobranza: Fecha Estimada de Pago por cuota', () => {
  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()

    const empresa = await prisma.empresa.create({
      data: { codigo: `EMP-${marca}`, razonSocial: 'Empresa fecha estimada', diasFechaEstimadaPago: 7, creadoPor: 'test' },
    })
    empresaId = empresa.id
    const temporada = await prisma.temporada.create({
      data: {
        empresaId,
        codigo: `T-${marca}`,
        descripcion: 'Temporada fecha estimada',
        fechaInicio: new Date('2026-01-01T00:00:00Z'),
        fechaTermino: new Date('2026-12-31T00:00:00Z'),
        predeterminada: true,
        creadoPor: 'test',
      },
    })
    temporadaId = temporada.id
    const pais = (await prisma.pais.findFirst({ where: { eliminadoEn: null } }))
      ?? (await prisma.pais.create({ data: { codigo: `P-${marca}`, descripcion: 'País test', creadoPor: 'test' } }))
    const cliente = await prisma.entidad.create({
      data: {
        empresaId,
        paisId: pais.id,
        codigo: `CLI-${marca}`,
        descripcion: 'Cliente fecha estimada',
        razonSocial: 'Cliente fecha estimada SpA',
        tipos: ['CLIENTE_NACIONAL'],
        creadoPor: 'test',
      },
    })
    clienteId = cliente.id
    const moneda = (await prisma.moneda.findFirst({ where: { codigo: 'CLP', eliminadoEn: null } }))
      ?? (await prisma.moneda.create({ data: { codigo: 'CLP', descripcion: 'Peso chileno', creadoPor: 'test' } }))
    const factura = await prisma.facturaNacional.create({
      data: {
        empresaId,
        temporadaId,
        codigo: `FN-${marca}`,
        clienteId,
        monedaId: moneda.id,
        montoNeto: 1000,
        montoExento: 0,
        montoIva: 190,
        montoTotal: 1190,
        estado: 'APROBADA',
        estadoCobranza: 'PENDIENTE',
        fechaDocumento: new Date('2026-12-01T00:00:00Z'),
        fechaEmision: new Date('2026-12-01T00:00:00Z'),
        creadoPorId: 'test',
        cuotas: {
          create: {
            numeroCuota: 1,
            fechaReferencia: 'FACTURA',
            plazoDias: 0,
            montoCuota: 1190,
            saldoPendiente: 1190,
            fechaVencimiento: new Date('2026-12-10T00:00:00Z'),
          },
        },
      },
      include: { cuotas: true },
    })
    cuotaId = factura.cuotas[0]!.id
  })

  afterAll(async () => {
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuarioEmpresa.deleteMany({ where: { usuarioId: { in: userIds } } })
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuario.updateMany({ where: { id: { in: userIds } }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    for (const id of userIds) await prisma.$executeRaw`DELETE FROM "User" WHERE "id" = ${id}`
    await prisma.perfilAcceso.deleteMany({ where: { perfil: { descripcion: marca } } })
    await prisma.perfil.updateMany({ where: { descripcion: marca }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await prisma.empresa.update({ where: { id: empresaId }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await app.close()
    await prisma.$disconnect()
    await redis.quit()
  })

  it('calcula la fecha, reacciona al parámetro, respeta la manual y permite recalcular', async () => {
    const headers = await crearSesion('TOTAL', true)

    expect(cuotaEn(await documentos(headers))).toMatchObject({
      fechaEstimadaPago: '2026-12-17T00:00:00.000Z',
      fechaEstimadaPagoManual: false,
    })

    const aCuatro = await app.inject({
      method: 'PATCH', url: `/api/config/empresas/${empresaId}`, headers, payload: { diasFechaEstimadaPago: 4 },
    })
    expect(aCuatro.statusCode, aCuatro.body).toBe(200)
    expect(cuotaEn(await documentos(headers))).toMatchObject({
      fechaEstimadaPago: '2026-12-14T00:00:00.000Z',
      fechaEstimadaPagoManual: false,
    })

    const manual = await app.inject({
      method: 'PATCH',
      url: `/api/ventas/cobranza/cuotas/NACIONAL/${cuotaId}/fecha-estimada-pago`,
      headers,
      payload: { fechaEstimadaPago: '2026-12-22' },
    })
    expect(manual.statusCode, manual.body).toBe(204)
    expect(cuotaEn(await documentos(headers))).toMatchObject({
      fechaEstimadaPago: '2026-12-22T00:00:00.000Z',
      fechaEstimadaPagoManual: true,
    })

    const aDos = await app.inject({
      method: 'PATCH', url: `/api/config/empresas/${empresaId}`, headers, payload: { diasFechaEstimadaPago: 2 },
    })
    expect(aDos.statusCode, aDos.body).toBe(200)
    expect(cuotaEn(await documentos(headers))).toMatchObject({
      fechaEstimadaPago: '2026-12-22T00:00:00.000Z',
      fechaEstimadaPagoManual: true,
    })

    const recalcular = await app.inject({
      method: 'PATCH',
      url: `/api/ventas/cobranza/cuotas/NACIONAL/${cuotaId}/fecha-estimada-pago`,
      headers,
      payload: { fechaEstimadaPago: null },
    })
    expect(recalcular.statusCode, recalcular.body).toBe(204)
    expect(cuotaEn(await documentos(headers))).toMatchObject({
      fechaEstimadaPago: '2026-12-12T00:00:00.000Z',
      fechaEstimadaPagoManual: false,
    })
  })

  it('rechaza fecha inválida, cuota inexistente y edición con permiso LECTURA', async () => {
    const total = await crearSesion('TOTAL')
    const lectura = await crearSesion('LECTURA')
    const url = `/api/ventas/cobranza/cuotas/NACIONAL/${cuotaId}/fecha-estimada-pago`

    const invalida = await app.inject({ method: 'PATCH', url, headers: total, payload: { fechaEstimadaPago: '24-12-2026' } })
    expect(invalida.statusCode, invalida.body).toBe(422)

    const inexistente = await app.inject({
      method: 'PATCH',
      url: '/api/ventas/cobranza/cuotas/NACIONAL/2147483647/fecha-estimada-pago',
      headers: total,
      payload: { fechaEstimadaPago: '2026-12-24' },
    })
    expect(inexistente.statusCode, inexistente.body).toBe(404)

    const prohibida = await app.inject({ method: 'PATCH', url, headers: lectura, payload: { fechaEstimadaPago: '2026-12-24' } })
    expect(prohibida.statusCode, prohibida.body).toBe(403)
  })

  it.each([-1, 366, 2.5])('rechaza diasFechaEstimadaPago fuera de rango: %s', async (diasFechaEstimadaPago) => {
    const headers = await crearSesion('TOTAL', true)
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/config/empresas/${empresaId}`,
      headers,
      payload: { diasFechaEstimadaPago },
    })
    expect(response.statusCode, response.body).toBe(422)
  })
})

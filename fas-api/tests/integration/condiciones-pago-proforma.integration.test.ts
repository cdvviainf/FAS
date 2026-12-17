import { randomBytes } from 'node:crypto'
import { hashPassword } from '@better-auth/utils/password'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { prisma } from '../../src/lib/prisma.js'
import { redis } from '../../src/lib/redis.js'

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de integración requieren fas_test; recibido "${databaseName}"`)
}

let app: FastifyInstance

const MENSAJE_PROFORMA_SOLO_VENTA =
  'La Fecha de Proforma solo se puede usar en condiciones de pago de Venta (pagos recibidos)'

async function limpiarDatos() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "condicion_pago_cuota", "condiciones_pago", "Session", "Account",
      "usuario_empresas", "usuarios", "perfil_accesos", "perfiles",
      "items_menu", "User"
    RESTART IDENTITY CASCADE
  `)
}

async function crearSesion() {
  const suffix = randomBytes(5).toString('hex')
  const userId = `test-proforma-${suffix}`
  const email = `${userId}@example.invalid`
  const password = 'PruebaSegura123!'
  const empresa = await prisma.empresa.upsert({
    where: { codigo: 'EMP-TEST-PROFORMA' },
    update: { activo: true, eliminadoEn: null },
    create: { codigo: 'EMP-TEST-PROFORMA', razonSocial: 'Empresa prueba Proforma', creadoPor: 'test' },
  })
  const perfil = await prisma.perfil.create({
    data: { codigo: `PERFIL-${suffix}`, descripcion: 'Perfil de prueba', creadoPor: 'test' },
  })
  const item = await prisma.itemMenu.create({
    data: { codigo: 'CONFIG_CONDICIONES_PAGO', nombre: 'Condiciones de Pago', seccion: 'Configuración' },
  })
  await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel: 'TOTAL' } })
  await prisma.user.create({
    data: { id: userId, email, name: 'Usuario prueba', emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
  })
  await prisma.account.create({
    data: {
      id: `account-${suffix}`, userId, providerId: 'credential', accountId: email,
      password: await hashPassword(password), createdAt: new Date(), updatedAt: new Date(),
    },
  })
  await prisma.usuario.create({
    data: {
      id: userId, nombre: 'Usuario prueba', email, perfilId: perfil.id,
      empresaPredeterminadaId: empresa.id, creadoPor: 'test',
      empresas: { create: { empresaId: empresa.id, creadoPor: 'test' } },
    },
  })

  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } })
  expect(login.statusCode).toBe(200)
  const setCookie = login.headers['set-cookie']
  const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0]
  return { cookie, empresaId: empresa.id }
}

describe('Condición de Pago con referencia PROFORMA', () => {
  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
  })
  beforeEach(limpiarDatos)
  afterAll(async () => {
    await limpiarDatos()
    await app.close()
    await prisma.$disconnect()
    await redis.quit()
  })

  it('crea y actualiza por API una cuota PROFORMA, y la persiste', async () => {
    const { cookie, empresaId } = await crearSesion()
    const headers = { cookie, 'x-empresa-id': String(empresaId) }
    const crear = await app.inject({
      method: 'POST', url: '/api/config/condiciones-pago', headers,
      payload: {
        codigo: 'CP-PROFORMA', descripcion: 'Pago desde Proforma', tipo: 'VENTA',
        cuotas: [{ fechaReferencia: 'PROFORMA', plazoDias: 15, tipoValor: 'PORCENTAJE', porcentaje: 100 }],
      },
    })

    expect(crear.statusCode).toBe(201)
    expect(crear.json().data.cuotas[0]).toMatchObject({ fechaReferencia: 'PROFORMA', plazoDias: 15 })
    const id = crear.json().data.id as number

    const actualizar = await app.inject({
      method: 'PATCH', url: `/api/config/condiciones-pago/${id}`, headers,
      payload: { cuotas: [{ fechaReferencia: 'PROFORMA', plazoDias: 30, tipoValor: 'PORCENTAJE', porcentaje: 100 }] },
    })

    expect(actualizar.statusCode).toBe(200)
    expect(actualizar.json().data.cuotas[0]).toMatchObject({ fechaReferencia: 'PROFORMA', plazoDias: 30 })
    const persistida = await prisma.condicionPagoCuota.findFirstOrThrow({ where: { condicionPagoId: id } })
    expect(persistida).toMatchObject({ fechaReferencia: 'PROFORMA', plazoDias: 30 })
  })

  it('rechaza crear una condición COMPRA con una cuota PROFORMA y no la persiste', async () => {
    const { cookie, empresaId } = await crearSesion()
    const headers = { cookie, 'x-empresa-id': String(empresaId) }
    const crear = await app.inject({
      method: 'POST', url: '/api/config/condiciones-pago', headers,
      payload: {
        codigo: 'CP-COMPRA-PROFORMA', descripcion: 'Compra desde Proforma', tipo: 'COMPRA',
        cuotas: [{ fechaReferencia: 'PROFORMA', plazoDias: 15, tipoValor: 'PORCENTAJE', porcentaje: 100 }],
      },
    })

    expect(crear.statusCode).toBe(422)
    expect(crear.json().error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: MENSAJE_PROFORMA_SOLO_VENTA,
    })
    expect(await prisma.condicionPago.count({ where: { codigo: 'CP-COMPRA-PROFORMA' } })).toBe(0)
  })

  it('rechaza cambiar a PROFORMA una cuota de COMPRA y conserva sus cuotas', async () => {
    const { cookie, empresaId } = await crearSesion()
    const headers = { cookie, 'x-empresa-id': String(empresaId) }
    const crear = await app.inject({
      method: 'POST', url: '/api/config/condiciones-pago', headers,
      payload: {
        codigo: 'CP-COMPRA-FACTURA', descripcion: 'Compra desde Factura', tipo: 'COMPRA',
        cuotas: [{ fechaReferencia: 'FACTURA', plazoDias: 10, tipoValor: 'PORCENTAJE', porcentaje: 100 }],
      },
    })
    expect(crear.statusCode).toBe(201)
    const id = crear.json().data.id as number

    const actualizar = await app.inject({
      method: 'PATCH', url: `/api/config/condiciones-pago/${id}`, headers,
      payload: {
        cuotas: [{ fechaReferencia: 'PROFORMA', plazoDias: 30, tipoValor: 'PORCENTAJE', porcentaje: 100 }],
      },
    })

    expect(actualizar.statusCode).toBe(422)
    expect(actualizar.json().error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: MENSAJE_PROFORMA_SOLO_VENTA,
    })
    const cuotasPersistidas = await prisma.condicionPagoCuota.findMany({ where: { condicionPagoId: id } })
    expect(cuotasPersistidas).toHaveLength(1)
    expect(cuotasPersistidas[0]).toMatchObject({
      fechaReferencia: 'FACTURA',
      plazoDias: 10,
      tipoValor: 'PORCENTAJE',
    })
    expect(cuotasPersistidas[0].porcentaje?.toString()).toBe('100')
  })
})

import { randomBytes } from 'node:crypto'
import { hashPassword } from '@better-auth/utils/password'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { prisma } from '../../src/lib/prisma.js'
import { redis } from '../../src/lib/redis.js'

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') throw new Error(`Seguridad: se requiere fas_test; recibido "${databaseName}"`)

let app: FastifyInstance
const marca = `mde-${randomBytes(5).toString('hex')}`
const userIds: string[] = []
let empresaId: number
let itemCreadoId: number | undefined

async function crearSesion(nivel: 'LECTURA' | 'TOTAL', conPermiso = true) {
  const sufijo = randomBytes(5).toString('hex')
  const userId = `${marca}-${sufijo}`
  const email = `${userId}@example.invalid`
  const password = 'PruebaSegura123!'
  const perfil = await prisma.perfil.create({ data: { codigo: `PER-${userId}`, descripcion: marca, creadoPor: 'test' } })
  if (conPermiso) {
    let item = await prisma.itemMenu.findFirst({ where: { codigo: 'CONFIG_EMPRESAS' } })
    if (!item) {
      item = await prisma.itemMenu.create({ data: { codigo: 'CONFIG_EMPRESAS', nombre: 'Empresas', seccion: 'Configuración' } })
      itemCreadoId = item.id
    }
    await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel } })
  }
  await prisma.user.create({ data: { id: userId, email, name: 'QA modo despacho', emailVerified: true, createdAt: new Date(), updatedAt: new Date() } })
  await prisma.account.create({ data: { id: `acc-${userId}`, userId, providerId: 'credential', accountId: email, password: await hashPassword(password), createdAt: new Date(), updatedAt: new Date() } })
  await prisma.usuario.create({ data: { id: userId, nombre: 'QA modo despacho', email, perfilId: perfil.id, empresaPredeterminadaId: empresaId, creadoPor: 'test' } })
  await prisma.usuarioEmpresa.create({ data: { usuarioId: userId, empresaId, creadoPor: 'test' } })
  userIds.push(userId)
  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } })
  expect(login.statusCode).toBe(200)
  const setCookie = login.headers['set-cookie']
  return { cookie: (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0], 'x-empresa-id': String(empresaId) }
}

describe('modo de despacho por empresa — endpoints', () => {
  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
    empresaId = (await prisma.empresa.create({ data: { codigo: marca, razonSocial: marca, creadoPor: 'test' } })).id
  })

  afterAll(async () => {
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuarioEmpresa.deleteMany({ where: { usuarioId: { in: userIds } } })
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuario.updateMany({ where: { id: { in: userIds } }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    for (const id of userIds) await prisma.$executeRaw`DELETE FROM "User" WHERE "id" = ${id}`
    await prisma.empresa.update({ where: { id: empresaId }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await prisma.perfilAcceso.deleteMany({ where: { perfil: { descripcion: marca } } })
    if (itemCreadoId) await prisma.$executeRaw`DELETE FROM "items_menu" WHERE "id" = ${itemCreadoId}`
    await prisma.perfil.updateMany({ where: { descripcion: marca }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await app.close()
    await prisma.$disconnect()
    await redis.quit()
  })

  it('exige sesión para leer y modificar', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/config/despacho' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/despacho`, payload: { modoDespacho: 'RECEPCION', datosDespachoObligatorios: [] } })).statusCode).toBe(401)
  })

  it('LECTURA puede consultar la configuración actual pero no modificarla', async () => {
    const headers = await crearSesion('LECTURA')
    expect((await app.inject({ method: 'GET', url: '/api/config/despacho', headers })).json()).toEqual({ modoDespacho: 'PACKING_LIST', datosDespachoObligatorios: [] })
    expect((await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/despacho`, headers, payload: { modoDespacho: 'RECEPCION', datosDespachoObligatorios: [] } })).statusCode).toBe(403)
  })

  it('TOTAL persiste RECEPCION y sus datos obligatorios', async () => {
    const headers = await crearSesion('TOTAL')
    const payload = { modoDespacho: 'RECEPCION', datosDespachoObligatorios: ['NUMERO_GUIA', 'EMISOR_GUIA', 'TEMPERATURA'] }
    const put = await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/despacho`, headers, payload })
    expect(put.statusCode).toBe(200)
    expect(put.json()).toMatchObject(payload)
    expect((await app.inject({ method: 'GET', url: '/api/config/despacho', headers })).json()).toEqual(payload)
  })

  it.each([
    { modoDespacho: 'OTRO', datosDespachoObligatorios: [] },
    { modoDespacho: 'RECEPCION', datosDespachoObligatorios: ['DESCONOCIDO'] },
    { modoDespacho: 'RECEPCION' },
  ])('rechaza configuración inválida: %j', async (payload) => {
    const headers = await crearSesion('TOTAL')
    expect((await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/despacho`, headers, payload })).statusCode).toBe(422)
  })
})

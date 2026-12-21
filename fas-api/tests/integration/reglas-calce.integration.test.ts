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
const marca = `rc-${randomBytes(5).toString('hex')}`
const userIds: string[] = []
let itemCreadoId: number | undefined
let empresaId: number
let empresaSinFilasId: number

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
  await prisma.user.create({ data: { id: userId, email, name: 'QA reglas calce', emailVerified: true, createdAt: new Date(), updatedAt: new Date() } })
  await prisma.account.create({ data: { id: `acc-${userId}`, userId, providerId: 'credential', accountId: email, password: await hashPassword(password), createdAt: new Date(), updatedAt: new Date() } })
  await prisma.usuario.create({ data: { id: userId, nombre: 'QA reglas calce', email, perfilId: perfil.id, empresaPredeterminadaId: empresaId, creadoPor: 'test' } })
  await prisma.usuarioEmpresa.create({ data: { usuarioId: userId, empresaId, creadoPor: 'test' } })
  userIds.push(userId)
  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } })
  expect(login.statusCode).toBe(200)
  const setCookie = login.headers['set-cookie']
  return { cookie: (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0], 'x-empresa-id': String(empresaId) }
}

describe('reglas de validación por empresa — endpoints', () => {
  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
    const a = await prisma.empresa.create({ data: { codigo: `${marca}-A`, razonSocial: marca, creadoPor: 'test' } })
    const b = await prisma.empresa.create({ data: { codigo: `${marca}-B`, razonSocial: marca, creadoPor: 'test' } })
    empresaId = a.id
    empresaSinFilasId = b.id
  })

  afterAll(async () => {
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuarioEmpresa.deleteMany({ where: { usuarioId: { in: userIds } } })
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.usuario.updateMany({ where: { id: { in: userIds } }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    for (const id of userIds) await prisma.$executeRaw`DELETE FROM "User" WHERE "id" = ${id}`
    await prisma.empresaReglaCalce.updateMany({ where: { empresaId: { in: [empresaId, empresaSinFilasId] } }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await prisma.empresa.updateMany({ where: { id: { in: [empresaId, empresaSinFilasId] } }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await prisma.perfilAcceso.deleteMany({ where: { perfil: { descripcion: marca } } })
    if (itemCreadoId) await prisma.$executeRaw`DELETE FROM "items_menu" WHERE "id" = ${itemCreadoId}`
    await prisma.perfil.updateMany({ where: { descripcion: marca }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    await app.close()
    await prisma.$disconnect()
    await redis.quit()
  })

  it('exige sesión en los tres endpoints', async () => {
    expect((await app.inject({ method: 'GET', url: `/api/config/empresas/${empresaId}/reglas-calce` })).statusCode).toBe(401)
    expect((await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/reglas-calce`, payload: { reglas: [] } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/config/reglas-calce' })).statusCode).toBe(401)
  })

  it('LECTURA obtiene el catálogo pero no puede modificarlo', async () => {
    const headers = await crearSesion('LECTURA')
    const get = await app.inject({ method: 'GET', url: `/api/config/empresas/${empresaSinFilasId}/reglas-calce`, headers })
    expect(get.statusCode).toBe(200)
    expect(get.json()).toHaveLength(6)
    expect(get.json().flatMap((v: { campos: Array<{ fijo: boolean; activo: boolean }> }) => v.campos).every((c: { activo: boolean }) => c.activo)).toBe(true)
    const put = await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/reglas-calce`, headers, payload: { reglas: [] } })
    expect(put.statusCode).toBe(403)
  })

  it('TOTAL persiste inactivos y el endpoint de sesión devuelve los efectivos', async () => {
    const headers = await crearSesion('TOTAL')
    const put = await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/reglas-calce`, headers, payload: { reglas: [
      { validacion: 'PALLETS_CIERRE', campo: 'NOTA_CALIDAD', activo: false },
      { validacion: 'PALLETS_CIERRE', campo: 'NOTA_CONDICION', activo: false },
      { validacion: 'PALLETS_CIERRE', campo: 'CALIFICADO', activo: false },
    ] } })
    expect(put.statusCode).toBe(200)
    const actual = await app.inject({ method: 'GET', url: '/api/config/reglas-calce', headers })
    expect(actual.statusCode).toBe(200)
    expect(new Set(actual.json().inactivos)).toEqual(new Set([
      'PALLETS_CIERRE.NOTA_CALIDAD', 'PALLETS_CIERRE.NOTA_CONDICION', 'PALLETS_CIERRE.CALIFICADO',
    ]))
  })

  it.each([
    ['ESPECIE fija', [{ validacion: 'RECEPCION_OC', campo: 'ESPECIE', activo: false }]],
    ['ARTICULO fijo', [{ validacion: 'RECEPCION_OC', campo: 'ARTICULO', activo: false }]],
    ['campo fuera del catálogo', [{ validacion: 'RECEPCION_OC', campo: 'OTRO', activo: false }]],
    ['campo repetido', [
      { validacion: 'RECEPCION_OC', campo: 'VARIEDAD', activo: false },
      { validacion: 'RECEPCION_OC', campo: 'VARIEDAD', activo: true },
    ]],
  ])('rechaza %s', async (_caso, reglas) => {
    const headers = await crearSesion('TOTAL')
    const res = await app.inject({ method: 'PUT', url: `/api/config/empresas/${empresaId}/reglas-calce`, headers, payload: { reglas } })
    expect(res.statusCode).toBe(422)
  })
})

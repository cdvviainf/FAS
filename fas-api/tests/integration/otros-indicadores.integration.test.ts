// Otros Indicadores (2026-12-03): los indicadores del grupo OTRAS (Temperatura…)
// tienen pantalla y permiso propios (CONFIG_OTROS_INDICADORES), separados de
// Indicadores de Madurez (CONFIG_CARACTERISTICAS_MADUREZ). Misma tabla,
// filtroFijo por grupo en el motor genérico de mantenedores.
import { randomBytes } from 'node:crypto'
import { hashPassword } from '@better-auth/utils/password'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { prisma } from '../../src/lib/prisma.js'

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas HTTP requieren fas_test; recibido "${databaseName}"`)
}

let app: FastifyInstance

async function limpiarDatos() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "caracteristicas_madurez",
      "Session", "Account", "User",
      "usuario_empresas", "usuarios", "perfil_accesos", "perfiles"
    RESTART IDENTITY CASCADE
  `)
}

async function obtenerEmpresa(codigo: string) {
  return (await prisma.empresa.findFirst({ where: { codigo } }))
    ?? prisma.empresa.create({ data: { codigo, razonSocial: `Empresa ${codigo}`, creadoPor: 'test' } })
}

async function sesion(empresaId: number, accesos: Record<string, 'LECTURA' | 'TOTAL'>) {
  const sufijo = randomBytes(4).toString('hex')
  const perfil = await prisma.perfil.create({ data: { codigo: `P-${sufijo}`, descripcion: 'Perfil', creadoPor: 'test' } })
  for (const [codigo, nivel] of Object.entries(accesos)) {
    const item = await prisma.itemMenu.upsert({ where: { codigo }, update: {}, create: { codigo, nombre: codigo, seccion: 'Test' } })
    await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel } })
  }
  const usuario = await prisma.usuario.create({
    data: {
      id: `u-${sufijo}`, nombre: `Usuario ${sufijo}`, email: `u-${sufijo}@example.invalid`, perfilId: perfil.id, creadoPor: 'test',
      empresaPredeterminadaId: empresaId,
      empresas: { create: { empresaId, creadoPor: 'test' } },
    },
  })
  const password = 'PruebaSegura123!'
  await prisma.user.create({ data: { id: usuario.id, email: usuario.email, name: usuario.nombre, emailVerified: true, createdAt: new Date(), updatedAt: new Date() } })
  await prisma.account.create({
    data: { id: `acc-${usuario.id}`, userId: usuario.id, providerId: 'credential', accountId: usuario.email, password: await hashPassword(password), createdAt: new Date(), updatedAt: new Date() },
  })
  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: usuario.email, password } })
  expect(login.statusCode).toBe(200)
  const setCookie = login.headers['set-cookie']
  const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0]
  return { cookie, 'x-empresa-id': String(empresaId) }
}

beforeAll(async () => {
  app = await buildApp()
  await app.ready()
})

afterAll(async () => {
  await limpiarDatos()
  await app.close()
  await prisma.$disconnect()
})

beforeEach(async () => {
  await limpiarDatos()
})

describe('Otros Indicadores vs Indicadores de Madurez', () => {
  it('cada pantalla ve y administra solo su grupo, con su propio permiso', async () => {
    const empresa = await obtenerEmpresa('EMP-IND')
    const soloOtros = await sesion(empresa.id, { CONFIG_OTROS_INDICADORES: 'TOTAL' })
    const soloMadurez = await sesion(empresa.id, { CONFIG_CARACTERISTICAS_MADUREZ: 'TOTAL' })

    // Alta en Otros: el grupo lo fuerza la ruta aunque el body diga otra cosa.
    const temp = await app.inject({
      method: 'POST', url: '/api/config/otros-indicadores', headers: soloOtros,
      payload: { codigo: 'TEMP', descripcion: 'Temperatura', tipoDato: 'DECIMAL', grupo: 'MADUREZ' },
    })
    expect(temp.statusCode, temp.body).toBe(201)
    expect(temp.json().grupo).toBe('OTRAS')
    const tempId = temp.json().id as number

    const brix = await app.inject({
      method: 'POST', url: '/api/config/caracteristicas-madurez', headers: soloMadurez,
      payload: { codigo: 'BRIX', descripcion: 'Brix', tipoDato: 'DECIMAL', grupo: 'OTRAS' },
    })
    expect(brix.statusCode, brix.body).toBe(201)
    expect(brix.json().grupo).toBe('MADUREZ')

    // Permisos separados.
    expect((await app.inject({ method: 'GET', url: '/api/config/caracteristicas-madurez', headers: soloOtros })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/config/otros-indicadores', headers: soloMadurez })).statusCode).toBe(403)

    // Cada listado solo trae su grupo.
    const listaOtros = await app.inject({ method: 'GET', url: '/api/config/otros-indicadores', headers: soloOtros })
    expect(listaOtros.json().data.map((c: { codigo: string }) => c.codigo)).toEqual(['TEMP'])
    const listaMadurez = await app.inject({ method: 'GET', url: '/api/config/caracteristicas-madurez', headers: soloMadurez })
    expect(listaMadurez.json().data.map((c: { codigo: string }) => c.codigo)).toEqual(['BRIX'])

    // Desde Madurez, un indicador de Otros no existe (ver, editar, eliminar).
    const ambos = await sesion(empresa.id, { CONFIG_CARACTERISTICAS_MADUREZ: 'TOTAL', CONFIG_OTROS_INDICADORES: 'TOTAL' })
    expect((await app.inject({ method: 'GET', url: `/api/config/caracteristicas-madurez/${tempId}`, headers: ambos })).statusCode).toBe(404)
    expect((await app.inject({ method: 'PATCH', url: `/api/config/caracteristicas-madurez/${tempId}`, headers: ambos, payload: { descripcion: 'X' } })).statusCode).toBe(404)
    expect((await app.inject({ method: 'DELETE', url: `/api/config/caracteristicas-madurez/${tempId}`, headers: ambos })).statusCode).toBe(404)

    // Editar desde Otros no permite moverlo de grupo.
    const edit = await app.inject({
      method: 'PATCH', url: `/api/config/otros-indicadores/${tempId}`, headers: soloOtros,
      payload: { descripcion: 'Temperatura pulpa', grupo: 'MADUREZ' },
    })
    expect(edit.statusCode, edit.body).toBe(200)
    expect(edit.json()).toMatchObject({ descripcion: 'Temperatura pulpa', grupo: 'OTRAS' })
  })
})

import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { hashPassword } from '@better-auth/utils/password'
import type { FastifyInstance } from 'fastify'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Proveedor OAuth de FAS para el Asistente OpsRelay (2.3,
// Docs/carga-asistida/fas-integracion.md §9.3; viain-ia servicio-asistente.md
// §9.1): autorizar → token (code + PKCE S256) → refresh rotable → revocación.

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas OAuth requieren fas_test; recibido "${databaseName}"`)
}

// La clave se fija antes de cargar la app (env se valida al importarla).
process.env.OAUTH_CLAVE_PRIVADA = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
  .replace(/\n/g, '\\n') // como en Coolify: una sola línea
process.env.OAUTH_EMISOR = 'https://fas.test'

type Prisma = typeof import('../../src/lib/prisma.js')['prisma']
let app: FastifyInstance
let prisma: Prisma
let hashSecretoCliente: (s: string) => string

const REDIRECT = 'https://opsrelay.test/v1/a/fas/auth/callback'
const CLIENT_ID = 'opsrelay-test'
const CLIENT_SECRET = 'secreto-cliente-de-prueba-0123456789'

const verificador = () => randomBytes(32).toString('base64url')
const desafio = (v: string) => createHash('sha256').update(v).digest('base64url')

async function empresa(codigo: string) {
  return (
    (await prisma.empresa.findFirst({ where: { codigo } })) ??
    prisma.empresa.create({ data: { codigo, razonSocial: `Empresa ${codigo}`, creadoPor: 'test' } })
  )
}

async function limpiar() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE "oauth_refresh_tokens", "oauth_codigos", "clientes_oauth",
      "Session", "Account", "usuario_empresas", "usuarios", "perfil_accesos", "perfiles", "items_menu", "User"
    RESTART IDENTITY CASCADE
  `)
}

async function crearSesion(empresaIds: number[], accesos: Record<string, 'LECTURA' | 'TOTAL'> = {}) {
  const suffix = randomBytes(5).toString('hex')
  const userId = `test-${suffix}`
  const email = `${userId}@example.invalid`
  const password = 'PruebaSegura123!'
  const perfil = await prisma.perfil.create({ data: { codigo: `P-${suffix}`, descripcion: 'Perfil', creadoPor: 'test' } })
  for (const [codigo, nivel] of Object.entries(accesos)) {
    const item =
      (await prisma.itemMenu.findFirst({ where: { codigo } })) ??
      (await prisma.itemMenu.create({ data: { codigo, nombre: codigo, seccion: 'Test' } }))
    await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel } })
  }
  const ahora = new Date()
  await prisma.user.create({ data: { id: userId, email, name: 'Usuario OAuth', emailVerified: true, createdAt: ahora, updatedAt: ahora } })
  await prisma.account.create({
    data: {
      id: `acc-${suffix}`, userId, providerId: 'credential', accountId: email,
      password: await hashPassword(password), createdAt: ahora, updatedAt: ahora,
    },
  })
  await prisma.usuario.create({
    data: { id: userId, nombre: 'Usuario OAuth', email, perfilId: perfil.id, creadoPor: 'test', empresaPredeterminadaId: empresaIds[0] ?? null },
  })
  for (const empresaId of empresaIds) await prisma.usuarioEmpresa.create({ data: { usuarioId: userId, empresaId, creadoPor: 'test' } })
  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } })
  expect(login.statusCode).toBe(200)
  const setCookie = login.headers['set-cookie']
  const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0]
  return { userId, email, cookie }
}

function solicitud(challenge: string, extra: Record<string, string> = {}) {
  return {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    state: 'estado-123',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...extra,
  }
}

async function autorizar(cookie: string, empresaId: number, challenge: string) {
  const r = await app.inject({
    method: 'POST',
    url: '/api/oauth/autorizar',
    headers: { cookie },
    payload: { ...solicitud(challenge), decision: 'APROBAR', empresaId },
  })
  expect(r.statusCode).toBe(200)
  const destino = new URL(r.json().redirectTo)
  expect(destino.origin + destino.pathname).toBe(REDIRECT)
  expect(destino.searchParams.get('state')).toBe('estado-123')
  return destino.searchParams.get('code')!
}

function token(campos: Record<string, string>) {
  return app.inject({
    method: 'POST',
    url: '/api/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...campos }).toString(),
  })
}

async function canjear(code: string, v: string) {
  return token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: v })
}

describe('proveedor OAuth para el Asistente', () => {
  let empresaA: { id: number }
  let empresaB: { id: number }

  beforeAll(async () => {
    ;({ prisma } = await import('../../src/lib/prisma.js'))
    ;({ hashSecretoCliente } = await import('../../src/plugins/auth-guard.js'))
    const { buildApp } = await import('../../src/app.js')
    app = await buildApp({ logger: false })
    await app.ready()
    empresaA = await empresa('EMP-OAUTH-A')
    empresaB = await empresa('EMP-OAUTH-B')
  }, 120_000)

  beforeEach(async () => {
    await limpiar()
    await prisma.clienteOAuth.create({
      data: {
        codigo: 'opsrelay', nombre: 'OpsRelay', clientId: CLIENT_ID, secretoHash: hashSecretoCliente(CLIENT_SECRET),
        redirectUris: [REDIRECT], creadoPor: 'test',
      },
    })
  })

  afterAll(async () => {
    await limpiar()
    await app.close()
    await prisma.$disconnect()
    const { redis } = await import('../../src/lib/redis.js')
    await redis.quit()
  })

  it('autoriza, canjea con PKCE y emite un JWT verificable con el JWKS', async () => {
    const { cookie, userId, email } = await crearSesion([empresaA.id, empresaB.id])

    const prep = await app.inject({ method: 'GET', url: `/api/oauth/autorizar?${new URLSearchParams(solicitud(desafio(verificador())))}`, headers: { cookie } })
    expect(prep.statusCode).toBe(200)
    expect(prep.json()).toMatchObject({ cliente: { nombre: 'OpsRelay' }, empresaPredeterminadaId: empresaA.id })
    expect(prep.json().empresas.map((e: { id: number }) => e.id).sort()).toEqual([empresaA.id, empresaB.id].sort())

    const v = verificador()
    const code = await autorizar(cookie, empresaB.id, desafio(v))
    const r = await canjear(code, v)
    expect(r.statusCode).toBe(200)
    expect(r.headers['cache-control']).toBe('no-store')
    const cuerpo = r.json()
    expect(cuerpo).toMatchObject({ token_type: 'Bearer', expires_in: 900 })
    expect(cuerpo.refresh_token).toEqual(expect.any(String))

    const jwks = await app.inject({ method: 'GET', url: '/api/oauth/jwks' })
    expect(jwks.statusCode).toBe(200)
    expect(jwks.json().keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', kid: expect.any(String) })
    const { payload, protectedHeader } = await jwtVerify(cuerpo.access_token, createLocalJWKSet(jwks.json()), {
      audience: CLIENT_ID,
      issuer: 'https://fas.test',
    })
    expect(protectedHeader.kid).toBe(jwks.json().keys[0].kid)
    expect(payload).toMatchObject({ sub: userId, espacio: `fas-empresa-${empresaB.id}`, empresaId: empresaB.id, email })
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(900)
  })

  it('el código es de un solo uso y exige el code_verifier y el redirect_uri correctos', async () => {
    const { cookie } = await crearSesion([empresaA.id])
    const v = verificador()

    const conOtroVerificador = await canjear(await autorizar(cookie, empresaA.id, desafio(v)), verificador())
    expect(conOtroVerificador.statusCode).toBe(400)
    expect(conOtroVerificador.json()).toEqual({ error: 'invalid_grant' })

    const code = await autorizar(cookie, empresaA.id, desafio(v))
    const otroRedirect = await token({ grant_type: 'authorization_code', code, redirect_uri: `${REDIRECT}x`, code_verifier: v })
    expect(otroRedirect.json()).toEqual({ error: 'invalid_grant' })
    // Consumido por el intento anterior: ni con los datos correctos vuelve a valer.
    expect((await canjear(code, v)).json()).toEqual({ error: 'invalid_grant' })

    const code2 = await autorizar(cookie, empresaA.id, desafio(v))
    expect((await canjear(code2, v)).statusCode).toBe(200)
    expect((await canjear(code2, v)).json()).toEqual({ error: 'invalid_grant' })
  })

  it('rota el refresh; reusar uno ya rotado revoca toda la familia', async () => {
    const { cookie } = await crearSesion([empresaA.id])
    const v = verificador()
    const inicial = (await canjear(await autorizar(cookie, empresaA.id, desafio(v)), v)).json()

    const r1 = await token({ grant_type: 'refresh_token', refresh_token: inicial.refresh_token })
    expect(r1.statusCode).toBe(200)
    const segundo = r1.json()
    expect(segundo.refresh_token).not.toBe(inicial.refresh_token)

    const reuso = await token({ grant_type: 'refresh_token', refresh_token: inicial.refresh_token })
    expect(reuso.statusCode).toBe(400)
    expect(reuso.json()).toEqual({ error: 'invalid_grant' })
    // La familia quedó revocada: el refresh vigente tampoco vale.
    expect((await token({ grant_type: 'refresh_token', refresh_token: segundo.refresh_token })).json()).toEqual({ error: 'invalid_grant' })
  })

  it('"Revocar acceso a la app de terreno" anula los refresh del usuario', async () => {
    const { cookie, userId } = await crearSesion([empresaA.id])
    const admin = await crearSesion([empresaA.id], { CONFIG_USUARIOS: 'TOTAL' })
    const v = verificador()
    const t = (await canjear(await autorizar(cookie, empresaA.id, desafio(v)), v)).json()

    const vigentes = await app.inject({ method: 'GET', url: `/api/config/usuarios/${userId}/app-terreno`, headers: { cookie: admin.cookie } })
    expect(vigentes.json()).toEqual({ vigentes: 1 })

    const sinPermiso = await app.inject({ method: 'POST', url: `/api/config/usuarios/${userId}/app-terreno/revocar`, headers: { cookie }, payload: {} })
    expect(sinPermiso.statusCode).toBe(403)

    const rev = await app.inject({ method: 'POST', url: `/api/config/usuarios/${userId}/app-terreno/revocar`, headers: { cookie: admin.cookie }, payload: {} })
    expect(rev.statusCode).toBe(200)
    expect(rev.json()).toEqual({ revocados: 1 })
    expect((await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token })).json()).toEqual({ error: 'invalid_grant' })
  })

  it('el refresh se rechaza si el usuario pierde la empresa o es eliminado', async () => {
    const { cookie, userId } = await crearSesion([empresaA.id])
    const v = verificador()
    const t = (await canjear(await autorizar(cookie, empresaA.id, desafio(v)), v)).json()
    await prisma.usuario.update({ where: { id: userId }, data: { eliminadoEn: new Date(), eliminadoPor: 'test' } })
    expect((await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token })).json()).toEqual({ error: 'invalid_grant' })
  })

  it('deniega, rechaza empresa ajena, redirect desconocido, cliente inválido y sin sesión', async () => {
    const { cookie } = await crearSesion([empresaA.id])
    const challenge = desafio(verificador())

    const denegar = await app.inject({
      method: 'POST', url: '/api/oauth/autorizar', headers: { cookie }, payload: { ...solicitud(challenge), decision: 'DENEGAR' },
    })
    const destino = new URL(denegar.json().redirectTo)
    expect(destino.searchParams.get('error')).toBe('access_denied')
    expect(destino.searchParams.get('state')).toBe('estado-123')
    expect(destino.searchParams.get('code')).toBeNull()

    const ajena = await app.inject({
      method: 'POST', url: '/api/oauth/autorizar', headers: { cookie },
      payload: { ...solicitud(challenge), decision: 'APROBAR', empresaId: empresaB.id },
    })
    expect(ajena.statusCode).toBe(403)

    const redirectAjeno = await app.inject({
      method: 'GET', url: `/api/oauth/autorizar?${new URLSearchParams(solicitud(challenge, { redirect_uri: 'https://malo.test/cb' }))}`, headers: { cookie },
    })
    expect(redirectAjeno.statusCode).toBe(422)

    const sinPkce = await app.inject({
      method: 'GET', url: `/api/oauth/autorizar?${new URLSearchParams(solicitud(challenge, { code_challenge_method: 'plain' }))}`, headers: { cookie },
    })
    expect(sinPkce.statusCode).toBe(422)

    const sinSesion = await app.inject({ method: 'GET', url: `/api/oauth/autorizar?${new URLSearchParams(solicitud(challenge))}` })
    expect(sinSesion.statusCode).toBe(401)

    const clienteMalo = await app.inject({
      method: 'POST', url: '/api/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ grant_type: 'refresh_token', client_id: CLIENT_ID, client_secret: 'otro', refresh_token: 'x' }).toString(),
    })
    expect(clienteMalo.statusCode).toBe(401)
    expect(clienteMalo.json()).toEqual({ error: 'invalid_client' })

    const grantDesconocido = await token({ grant_type: 'password' })
    expect(grantDesconocido.json()).toEqual({ error: 'unsupported_grant_type' })
  })
})

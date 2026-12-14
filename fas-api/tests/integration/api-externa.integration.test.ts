import { randomBytes } from 'node:crypto'
import { hashPassword } from '@better-auth/utils/password'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { prisma } from '../../src/lib/prisma.js'
import { hashSecretoCliente } from '../../src/plugins/auth-guard.js'
import { MAESTROS_EXTERNOS } from '../../src/modules/externo/externo.catalogo.js'

// API Externa (Docs/api-externa.md): clientes API con usuario/contraseña →
// token, permisos por endpoint y por maestro, GET de maestros y PUT idempotente
// de Cierre Comercial; administración desde Configuración → Integraciones.

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas HTTP requieren fas_test; recibido "${databaseName}"`)
}

let app: FastifyInstance

async function limpiarDatos() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "clientes_api",
      "notas_venta_detalle",
      "notas_venta",
      "embarques",
      "articulos",
      "etiquetas",
      "tipos_pallet",
      "calibres",
      "categorias",
      "variedades",
      "grupos_variedad",
      "especies",
      "mercados",
      "grupos_mercado",
      "monedas",
      "temporadas",
      "entidades",
      "paises",
      "Session",
      "Account",
      "User",
      "usuario_empresas",
      "usuarios",
      "perfil_accesos",
      "perfiles"
    RESTART IDENTITY CASCADE
  `)
}

async function obtenerEmpresa(codigo: string) {
  return (await prisma.empresa.findFirst({ where: { codigo } }))
    ?? prisma.empresa.create({ data: { codigo, razonSocial: `Empresa ${codigo}`, creadoPor: 'test' } })
}

async function itemMenu(codigo: string) {
  return prisma.itemMenu.upsert({
    where: { codigo },
    update: {},
    create: { codigo, nombre: codigo, seccion: 'Test' },
  })
}

async function crearUsuario(empresaId: number, accesos: Record<string, 'LECTURA' | 'TOTAL'> = {}) {
  const sufijo = randomBytes(4).toString('hex')
  const perfil = await prisma.perfil.create({ data: { codigo: `P-${sufijo}`, descripcion: 'Perfil', creadoPor: 'test' } })
  for (const [codigo, nivel] of Object.entries(accesos)) {
    const item = await itemMenu(codigo)
    await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel } })
  }
  return prisma.usuario.create({
    data: {
      id: `u-${sufijo}`, nombre: `Usuario ${sufijo}`, email: `u-${sufijo}@example.invalid`, perfilId: perfil.id, creadoPor: 'test',
      empresaPredeterminadaId: empresaId,
      empresas: { create: { empresaId, creadoPor: 'test' } },
    },
  })
}

// Cliente API directo en BD (los tests de administración usan la pantalla).
async function crearCliente(
  empresaId: number,
  endpoints: string[],
  maestros: string[] = [...MAESTROS_EXTERNOS],
  extra: { revocadoEn?: Date; activo?: boolean } = {},
) {
  const usuario = await crearUsuario(empresaId)
  const clientId = `cli_${randomBytes(8).toString('hex')}`
  const secreto = randomBytes(32).toString('base64url')
  const cliente = await prisma.clienteApi.create({
    data: {
      empresaId, usuarioId: usuario.id, nombre: 'ERP test', clientId, secretoHash: hashSecretoCliente(secreto),
      endpoints, maestros, creadoPor: 'test', ...extra,
    },
  })
  return { cliente, usuario, clientId, secreto }
}

async function pedirToken(clientId: string, secreto: string) {
  return app.inject({
    method: 'POST', url: '/api/externo/auth/token',
    payload: { grant_type: 'client_credentials', client_id: clientId, client_secret: secreto },
  })
}

async function token(clientId: string, secreto: string): Promise<string> {
  const r = await pedirToken(clientId, secreto)
  expect(r.statusCode, r.body).toBe(200)
  return r.json().access_token
}

// Sesión de usuario FAS (pantalla Integraciones).
async function sesion(empresaId: number, accesos: Record<string, 'LECTURA' | 'TOTAL'>) {
  const usuario = await crearUsuario(empresaId, accesos)
  const password = 'PruebaSegura123!'
  await prisma.user.create({ data: { id: usuario.id, email: usuario.email, name: usuario.nombre, emailVerified: true, createdAt: new Date(), updatedAt: new Date() } })
  await prisma.account.create({
    data: { id: `acc-${usuario.id}`, userId: usuario.id, providerId: 'credential', accountId: usuario.email, password: await hashPassword(password), createdAt: new Date(), updatedAt: new Date() },
  })
  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: usuario.email, password } })
  expect(login.statusCode).toBe(200)
  const setCookie = login.headers['set-cookie']
  const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0]
  return { usuario, headers: { cookie, 'x-empresa-id': String(empresaId) } }
}

async function crearFixtures(empresaId: number) {
  const gm = await prisma.grupoMercado.create({ data: { empresaId, codigo: 'GM1', descripcion: 'Grupo 1', creadoPor: 'test' } })
  const mercado = await prisma.mercado.create({ data: { empresaId, codigo: 'MK1', descripcion: 'Mercado 1', grupoMercadoId: gm.id, creadoPor: 'test' } })
  const pais = await prisma.pais.create({ data: { codigo: 'USA', descripcion: 'Estados Unidos', creadoPor: 'test' } })
  await prisma.mercadoPais.create({ data: { empresaId, mercadoId: mercado.id, paisId: pais.id, creadoPor: 'test' } })
  const cliente = await prisma.entidad.create({
    data: { empresaId, codigo: 'CLI-01', descripcion: 'Cliente', razonSocial: 'Cliente Inc', paisId: pais.id, tipos: ['CLIENTE_EXTRANJERO'], creadoPor: 'test' },
  })
  const exportador = await prisma.entidad.create({
    data: { empresaId, codigo: 'EXP-01', descripcion: 'Exportadora', razonSocial: 'Exportadora SpA', paisId: pais.id, tipos: ['EXPORTADORA'], creadoPor: 'test' },
  })
  const tipoEmbarque = (await prisma.tipoEmbarque.findFirst({ where: { codigo: 'MARIT', eliminadoEn: null } }))
    ?? (await prisma.tipoEmbarque.create({ data: { codigo: 'MARIT', descripcion: 'Marítimo', requiereReserva: true, creadoPor: 'test' } }))
  const moneda = await prisma.moneda.create({ data: { codigo: 'USD', descripcion: 'Dólar', creadoPor: 'test' } })
  const especie = await prisma.especie.create({ data: { empresaId, codigo: 'UV', descripcion: 'Uva', creadoPor: 'test' } })
  const otraEspecie = await prisma.especie.create({ data: { empresaId, codigo: 'CE', descripcion: 'Cereza', creadoPor: 'test' } })
  const gv = await prisma.grupoVariedad.create({ data: { empresaId, codigo: 'GV', descripcion: 'Uva de mesa', especieId: especie.id, creadoPor: 'test' } })
  const gvCe = await prisma.grupoVariedad.create({ data: { empresaId, codigo: 'GVC', descripcion: 'Cereza', especieId: otraEspecie.id, creadoPor: 'test' } })
  const variedad = await prisma.variedad.create({ data: { empresaId, codigo: 'RG', descripcion: 'Red Globe', especieId: especie.id, grupoVariedadId: gv.id, creadoPor: 'test' } })
  const variedadCereza = await prisma.variedad.create({ data: { empresaId, codigo: 'LA', descripcion: 'Lapins', especieId: otraEspecie.id, grupoVariedadId: gvCe.id, creadoPor: 'test' } })
  await prisma.variedad.create({ data: { empresaId, codigo: 'BLOQ', descripcion: 'Bloqueada', especieId: especie.id, grupoVariedadId: gv.id, bloqueado: true, creadoPor: 'test' } })
  const calibre = await prisma.calibre.create({ data: { empresaId, codigo: 'XL', descripcion: 'XL', especieId: especie.id, orden: 1, control: [], creadoPor: 'test' } })
  const calibre2 = await prisma.calibre.create({ data: { empresaId, codigo: 'XXL', descripcion: 'XXL', especieId: especie.id, orden: 2, control: [], creadoPor: 'test' } })
  const unidad = await prisma.unidadMedida.upsert({
    where: { id: 1 }, update: {},
    create: { id: 1, empresaId, codigo: 'CAJA', descripcion: 'Caja', creadoPor: 'test' },
  })
  const etiqueta = await prisma.etiqueta.create({ data: { empresaId, codigo: 'ETQ', descripcion: 'Etiqueta', creadoPor: 'test' } })
  const articulo = await prisma.articulo.create({
    data: { empresaId, tipo: 'EMBALAJE', codigo: 'EMB-1', descripcion: 'Caja 8.2kg', unidadId: unidad.id, etiquetaId: etiqueta.id, especieId: especie.id, tipoCosteo: 'PROMEDIO_PONDERADO' },
  })
  const tipoPallet = await prisma.tipoPallet.create({ data: { empresaId, codigo: 'TP', descripcion: 'Pallet', creadoPor: 'test' } })
  const temporada = await prisma.temporada.create({
    data: { empresaId, codigo: 'T26', descripcion: 'Temporada 2026', fechaInicio: new Date('2026-01-01'), fechaTermino: new Date('2026-12-31'), creadoPor: 'test' },
  })
  return { mercado, pais, cliente, exportador, tipoEmbarque, moneda, especie, otraEspecie, variedad, variedadCereza, calibre, calibre2, articulo, etiqueta, tipoPallet, temporada }
}

type Fixtures = Awaited<ReturnType<typeof crearFixtures>>

function bodyCierre(f: Fixtures, lineas = 1) {
  return {
    fecha: '2026-12-03',
    clienteId: f.cliente.id,
    exportadorId: f.exportador.id,
    tipoEmbarqueId: f.tipoEmbarque.id,
    mercadoId: f.mercado.id,
    paisDestinoId: f.pais.id,
    monedaId: f.moneda.id,
    observaciones: 'desde ERP',
    detalles: Array.from({ length: lineas }, (_, i) => ({
      fechaCompromiso: '2026-12-20',
      especieId: f.especie.id,
      variedadId: f.variedad.id,
      articuloId: f.articulo.id,
      tipoPalletId: f.tipoPallet.id,
      cantidadPallets: 2 + i,
      cajasPorPallet: 100,
      cajas: (2 + i) * 100,
      precio: '18.5000',
      calibreIds: [f.calibre.id],
    })),
  }
}

function put(tok: string, codigo: string, payload: unknown, temporadaId?: number) {
  return app.inject({
    method: 'PUT',
    url: `/api/externo/cierres/${codigo}`,
    headers: { authorization: `Bearer ${tok}`, ...(temporadaId ? { 'x-temporada-id': String(temporadaId) } : {}) },
    payload: payload as object,
  })
}

describe('API Externa', () => {
  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
  })
  beforeEach(limpiarDatos)
  afterAll(async () => {
    await limpiarDatos()
    await app.close()
  })

  it('token: credenciales válidas (JSON y Basic+form) → token; inválidas, revocado o inactivo → 401', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const { clientId, secreto } = await crearCliente(empresa.id, ['MAESTROS_GET'])
    const revocado = await crearCliente(empresa.id, ['MAESTROS_GET'], [], { revocadoEn: new Date() })
    const inactivo = await crearCliente(empresa.id, ['MAESTROS_GET'], [], { activo: false })

    const ok = await pedirToken(clientId, secreto)
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ token_type: 'Bearer', expires_in: 3600 })
    expect(ok.headers['cache-control']).toBe('no-store')

    const basic = await app.inject({
      method: 'POST', url: '/api/externo/auth/token',
      headers: { authorization: `Basic ${Buffer.from(`${clientId}:${secreto}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'grant_type=client_credentials',
    })
    expect(basic.statusCode, basic.body).toBe(200)

    expect((await pedirToken(clientId, 'otro')).statusCode).toBe(401)
    expect((await pedirToken('cli_noexiste', secreto)).statusCode).toBe(401)
    expect((await pedirToken(revocado.clientId, revocado.secreto)).statusCode).toBe(401)
    expect((await pedirToken(inactivo.clientId, inactivo.secreto)).statusCode).toBe(401)
  })

  it('guard: sin token/token alterado → 401; regenerar secreto o desactivar invalida tokens ya emitidos', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const { cliente, clientId, secreto } = await crearCliente(empresa.id, ['MAESTROS_GET'])
    const url = '/api/externo/maestros/especies'
    const tok = await token(clientId, secreto)
    const get = (t?: string) => app.inject({ method: 'GET', url, headers: t ? { authorization: `Bearer ${t}` } : {} })

    expect((await get()).statusCode).toBe(401)
    expect((await get(`${tok}x`)).statusCode).toBe(401)
    expect((await get(tok)).statusCode).toBe(200)

    await prisma.clienteApi.update({ where: { id: cliente.id }, data: { secretoRotadoEn: new Date() } })
    expect((await get(tok)).statusCode).toBe(401)

    const tok2 = await token(clientId, secreto)
    expect((await get(tok2)).statusCode).toBe(200)
    await prisma.clienteApi.update({ where: { id: cliente.id }, data: { activo: false } })
    expect((await get(tok2)).statusCode).toBe(401)
  })

  it('permisos por cliente: endpoint no habilitado → 403; maestro no habilitado → 403', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const f = await crearFixtures(empresa.id)
    const soloEspecies = await crearCliente(empresa.id, ['MAESTROS_GET'], ['especies'])
    const tok = await token(soloEspecies.clientId, soloEspecies.secreto)
    const get = (url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tok}` } })

    expect((await get('/api/externo/maestros/especies')).statusCode).toBe(200)
    const variedades = await get('/api/externo/maestros/variedades')
    expect(variedades.statusCode).toBe(403)
    expect(variedades.json().error.message).toMatch(/variedades/)
    const cierre = await put(tok, 'ERP-X', bodyCierre(f), f.temporada.id)
    expect(cierre.statusCode).toBe(403)
  })

  it('lista maestros vigentes de la empresa del cliente, con filtro por especie y paginación', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const otra = await obtenerEmpresa('EMP-OTRA')
    const f = await crearFixtures(empresa.id)
    await prisma.especie.create({ data: { empresaId: otra.id, codigo: 'AJENA', descripcion: 'De otra empresa', creadoPor: 'test' } })
    const { clientId, secreto } = await crearCliente(empresa.id, ['MAESTROS_GET'])
    const tok = await token(clientId, secreto)
    const get = (url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tok}` } })

    const especies = await get('/api/externo/maestros/especies')
    expect(especies.json().data.map((e: { codigo: string }) => e.codigo)).toEqual(['CE', 'UV'])
    expect(especies.json().meta).toEqual({ total: 2, page: 1, limit: 100, totalPages: 1 })

    const variedades = await get(`/api/externo/maestros/variedades?especieId=${f.especie.id}`)
    expect(variedades.json().data).toEqual([
      expect.objectContaining({ id: f.variedad.id, codigo: 'RG', especieId: f.especie.id, grupoVariedadId: expect.any(Number) }),
    ])
    const pagina = await get('/api/externo/maestros/especies?limit=1&page=2')
    expect(pagina.json().data).toHaveLength(1)
    expect((await get('/api/externo/maestros/embalajes')).json().data[0]).toMatchObject({ id: f.articulo.id, etiquetaIds: [f.etiqueta.id] })
    expect((await get('/api/externo/maestros/temporadas')).json().data[0]).toMatchObject({ fechaInicio: '2026-01-01', fechaTermino: '2026-12-31' })
    expect((await get('/api/externo/maestros/no-existe')).statusCode).toBe(404)
    expect((await get('/api/externo/maestros/monedas?especieId=1')).statusCode).toBe(422)
  })

  it('maestros entregan códigos alternativos y embalajes sus cajas por pallet (solo vigentes)', async () => {
    // Pedido DataNorm 2026-12-14: especies, variedades, categorías, calibres y embalajes.
    const empresa = await obtenerEmpresa('EMP-TEST')
    const f = await crearFixtures(empresa.id)
    await prisma.variedadCodigoEquivalente.createMany({
      data: [
        { variedadId: f.variedad.id, codigo: 'RGL', descripcion: 'Cliente X' },
        // Repetido (otro cliente con el mismo código) → sale una sola vez.
        { variedadId: f.variedad.id, codigo: 'RGL', descripcion: 'Cliente Y' },
        { variedadId: f.variedad.id, codigo: 'VIEJO', eliminadoEn: new Date(), eliminadoPor: 'test' },
      ],
    })
    await prisma.calibreCodigoEquivalente.create({ data: { calibreId: f.calibre.id, codigo: 'EXTRA' } })
    await prisma.articuloCodigoEquivalente.create({ data: { articuloId: f.articulo.id, codigo: 'C82' } })
    // Cajas por pallet: distintas, ascendentes, de todos los tipos de pallet; sin eliminadas.
    const [tp2, tp3, tp4] = await Promise.all(['TP2', 'TP3', 'TP4'].map((codigo) =>
      prisma.tipoPallet.create({ data: { empresaId: empresa.id, codigo, descripcion: codigo, creadoPor: 'test' } })))
    // Único vigente por (artículo, tipo de pallet): la eliminada comparte tipo con una vigente.
    await prisma.cajasPorPallet.createMany({
      data: [
        { empresaId: empresa.id, articuloId: f.articulo.id, tipoPalletId: f.tipoPallet.id, cajasPorPallet: 120, creadoPor: 'test' },
        { empresaId: empresa.id, articuloId: f.articulo.id, tipoPalletId: tp2.id, cajasPorPallet: 48, creadoPor: 'test' },
        { empresaId: empresa.id, articuloId: f.articulo.id, tipoPalletId: tp3.id, cajasPorPallet: 120, creadoPor: 'test' },
        { empresaId: empresa.id, articuloId: f.articulo.id, tipoPalletId: tp4.id, cajasPorPallet: 99, creadoPor: 'test', eliminadoEn: new Date(), eliminadoPor: 'test' },
      ],
    })
    const { clientId, secreto } = await crearCliente(empresa.id, ['MAESTROS_GET'])
    const tok = await token(clientId, secreto)
    const get = async (url: string) => (await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${tok}` } })).json().data

    const variedades = await get(`/api/externo/maestros/variedades?especieId=${f.especie.id}`)
    expect(variedades[0].codigosEquivalentes).toEqual(['RGL'])
    const calibres = await get(`/api/externo/maestros/calibres?codigo=XL`)
    expect(calibres[0].codigosEquivalentes).toEqual(['EXTRA'])
    const embalaje = (await get('/api/externo/maestros/embalajes'))[0]
    expect(embalaje.codigosEquivalentes).toEqual(['C82'])
    expect(embalaje.cajasPorPallet).toEqual([48, 120])
    expect((await get('/api/externo/maestros/especies'))[0].codigosEquivalentes).toEqual([])
    expect((await get('/api/externo/maestros/categorias'))).toEqual([])
    expect((await get('/api/externo/maestros/monedas'))[0]).not.toHaveProperty('codigosEquivalentes')
  })

  it('PUT crea (201) y reemplaza (200) el Cierre; el autor es el usuario FAS del cliente', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const f = await crearFixtures(empresa.id)
    const { cliente, usuario, clientId, secreto } = await crearCliente(empresa.id, ['CIERRES_PUT'])
    const tok = await token(clientId, secreto)

    const creado = await put(tok, 'ERP-001', bodyCierre(f, 2), f.temporada.id)
    expect(creado.statusCode, creado.body).toBe(201)
    const c = creado.json().data
    expect(c).toMatchObject({ codigoExterno: 'ERP-001', temporadaId: f.temporada.id, creado: true, folio: 1 })
    expect(c.detalles[0]).toMatchObject({ precio: '18.5000', etiquetaId: f.etiqueta.id, calibreIds: [f.calibre.id] })
    const nv = await prisma.notaVenta.findUniqueOrThrow({ where: { id: c.id } })
    expect(nv).toMatchObject({ creadoPor: usuario.id, responsableVentaId: usuario.id, clienteApiId: cliente.id })

    const cambio = bodyCierre(f, 1)
    cambio.observaciones = 'v2'
    cambio.detalles[0].calibreIds = [f.calibre.id, f.calibre2.id]
    const reemplazado = await put(tok, 'ERP-001', cambio)
    expect(reemplazado.statusCode, reemplazado.body).toBe(200)
    expect(reemplazado.json().data).toMatchObject({ id: c.id, folio: 1, creado: false })
    // El reemplazo deja las líneas anteriores con soft delete (2026-12-04).
    expect(await prisma.notaVentaDetalle.count({ where: { notaVentaId: c.id, eliminadoEn: null } })).toBe(1)
    expect(await prisma.notaVentaDetalle.count({ where: { notaVentaId: c.id, eliminadoEn: { not: null } } })).toBeGreaterThan(0)
    expect((await prisma.notaVenta.findUniqueOrThrow({ where: { id: c.id } })).observaciones).toBe('v2')
  })

  it('el mismo codigoExterno en dos clientes son Cierres distintos (un cliente no toca los del otro)', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const f = await crearFixtures(empresa.id)
    const a = await crearCliente(empresa.id, ['CIERRES_PUT'])
    const b = await crearCliente(empresa.id, ['CIERRES_PUT'])
    const ra = await put(await token(a.clientId, a.secreto), 'MISMO', bodyCierre(f), f.temporada.id)
    const rb = await put(await token(b.clientId, b.secreto), 'MISMO', bodyCierre(f), f.temporada.id)
    expect([ra.statusCode, rb.statusCode]).toEqual([201, 201])
    expect(ra.json().data.id).not.toBe(rb.json().data.id)
  })

  it('PUT valida con las reglas del Cierre y responde 409 si está cerrado', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const f = await crearFixtures(empresa.id)
    const { clientId, secreto } = await crearCliente(empresa.id, ['CIERRES_PUT'])
    const tok = await token(clientId, secreto)

    const sinTemporada = await put(tok, 'ERP-T', bodyCierre(f))
    expect(sinTemporada.statusCode).toBe(422)
    expect(sinTemporada.json().error.message).toMatch(/X-Temporada-Id/)
    const malaVariedad = bodyCierre(f)
    malaVariedad.detalles[0].variedadId = f.variedadCereza.id
    expect((await put(tok, 'ERP-V', malaVariedad, f.temporada.id)).json().error.message).toMatch(/no pertenece a la especie/)
    const precioNumero = { ...bodyCierre(f), detalles: [{ ...bodyCierre(f).detalles[0], precio: 18.5 }] }
    expect((await put(tok, 'ERP-P', precioNumero, f.temporada.id)).statusCode).toBe(422)

    const creado = await put(tok, 'ERP-C', bodyCierre(f), f.temporada.id)
    await prisma.notaVenta.update({ where: { id: creado.json().data.id }, data: { cerradoEn: new Date(), cerradoPor: 'test' } })
    const cerrado = await put(tok, 'ERP-C', bodyCierre(f))
    expect(cerrado.statusCode).toBe(409)
    expect(cerrado.json().error.message).toMatch(/R-EXT-1/)
  })

  it('Integraciones → Clientes API: crea con secreto visible una vez, no otorga lo que el admin no tiene, regenera y revoca', async () => {
    const empresa = await obtenerEmpresa('EMP-TEST')
    const { headers } = await sesion(empresa.id, { CONFIG_INTEGRACIONES: 'TOTAL', CONFIG_ESPECIES: 'LECTURA' })
    const responsable = await crearUsuario(empresa.id)

    const catalogo = await app.inject({ method: 'GET', url: '/api/config/clientes-api/catalogo', headers })
    const cat = catalogo.json().data
    expect(cat.endpoints.find((e: { codigo: string }) => e.codigo === 'CIERRES_PUT').otorgable).toBe(false)
    expect(cat.maestros.find((m: { codigo: string }) => m.codigo === 'especies').otorgable).toBe(true)

    const sinPermiso = await app.inject({
      method: 'POST', url: '/api/config/clientes-api', headers,
      payload: { nombre: 'ERP X', usuarioId: responsable.id, endpoints: ['CIERRES_PUT'], maestros: [] },
    })
    expect(sinPermiso.statusCode).toBe(403)

    const creado = await app.inject({
      method: 'POST', url: '/api/config/clientes-api', headers,
      payload: { nombre: 'ERP X', usuarioId: responsable.id, endpoints: ['MAESTROS_GET'], maestros: ['especies'] },
    })
    expect(creado.statusCode, creado.body).toBe(201)
    const { id, clientId, clientSecret } = creado.json().data
    expect(clientId).toMatch(/^cli_/)
    expect(creado.json().data).not.toHaveProperty('secretoHash')
    const tok = await token(clientId, clientSecret)

    const lista = await app.inject({ method: 'GET', url: '/api/config/clientes-api', headers })
    expect(lista.json().data[0]).toMatchObject({ id, estado: 'ACTIVO', maestros: ['especies'] })
    expect(lista.json().data[0]).not.toHaveProperty('clientSecret')

    const regen = await app.inject({ method: 'POST', url: `/api/config/clientes-api/${id}/regenerar-secreto`, headers })
    const nuevo = regen.json().data.clientSecret
    expect(nuevo).not.toBe(clientSecret)
    expect((await pedirToken(clientId, clientSecret)).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/externo/maestros/especies', headers: { authorization: `Bearer ${tok}` } })).statusCode).toBe(401)
    await token(clientId, nuevo)

    const revocado = await app.inject({ method: 'POST', url: `/api/config/clientes-api/${id}/revocar`, headers })
    expect(revocado.json().data.estado).toBe('REVOCADO')
    expect((await pedirToken(clientId, nuevo)).statusCode).toBe(401)
  })

  it('publica en OpenAPI la API Externa (token, maestros, cierres) y el healthcheck', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' })
    const doc = res.json()
    expect(Object.keys(doc.paths).sort()).toEqual([
      '/api/externo/auth/token', '/api/externo/cierres/{codigoExterno}', '/api/externo/maestros/{maestro}', '/health',
    ])
    expect(doc.components.securitySchemes.clienteApi.flows.clientCredentials.tokenUrl).toMatch(/\/api\/externo\/auth\/token$/)
  })
})

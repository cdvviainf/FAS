import { randomBytes } from 'node:crypto'
import { hashPassword } from '@better-auth/utils/password'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de integración requieren fas_test; recibido "${databaseName}"`)
}

type Prisma = typeof import('../../src/lib/prisma.js')['prisma']
let app: FastifyInstance
let prisma: Prisma

async function limpiar() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE "audit_logs", "Session", "Account", "sesiones_carga", "pallet_lineas", "pallets", "recepciones",
      "articulo_etiquetas", "articulos", "calibres", "categorias", "variedades", "grupos_variedad", "especies",
      "etiquetas", "entidad_direcciones", "entidades", "paises", "temporadas", "usuario_empresas", "usuarios",
      "perfil_accesos", "perfiles", "items_menu", "User"
    RESTART IDENTITY CASCADE
  `)
}

async function escenario() {
  const sufijo = randomBytes(4).toString('hex')
  const empresa = await prisma.empresa.create({ data: { codigo: `STK-${sufijo}`, razonSocial: 'Stock QA', creadoPor: 'test' } })
  const empresaId = empresa.id
  const pais = await prisma.pais.create({ data: { codigo: `CL-${sufijo}`, descripcion: 'Chile', creadoPor: 'test' } })
  const temporada = await prisma.temporada.create({
    data: {
      empresaId, codigo: `T-${sufijo}`, descripcion: 'Temporada QA', fechaInicio: new Date('2026-01-01'),
      fechaTermino: new Date('2026-12-31'), predeterminada: true, creadoPor: 'test',
    },
  })
  const productor = await prisma.entidad.create({
    data: { empresaId, paisId: pais.id, codigo: `PRO-${sufijo}`, descripcion: 'Productor', razonSocial: 'Productor QA', tipos: ['PRODUCTOR'], creadoPor: 'test' },
  })
  const planta = await prisma.entidad.create({
    data: { empresaId, paisId: pais.id, codigo: `PLA-${sufijo}`, descripcion: 'Planta', razonSocial: 'Planta QA', tipos: ['PLANTA'], creadoPor: 'test' },
  })
  const direccion = await prisma.entidadDireccion.create({
    data: { entidadId: planta.id, paisId: pais.id, codigo: `DIR-${sufijo}`, descripcion: 'Planta', direccion: 'Calle QA', creadoPor: 'test' },
  })
  const especie = await prisma.especie.create({ data: { empresaId, codigo: `ESP-${sufijo}`, descripcion: 'Cereza', creadoPor: 'test' } })
  const grupo = await prisma.grupoVariedad.create({
    data: { empresaId, especieId: especie.id, codigo: `GV-${sufijo}`, descripcion: 'Grupo', creadoPor: 'test' },
  })
  const variedad = await prisma.variedad.create({
    data: { empresaId, especieId: especie.id, grupoVariedadId: grupo.id, codigo: `VAR-${sufijo}`, descripcion: 'Lapins', creadoPor: 'test' },
  })
  const categoria = await prisma.categoria.create({
    data: { empresaId, especieId: especie.id, codigo: `CAT-${sufijo}`, descripcion: 'Categoría', orden: 1, control: [], creadoPor: 'test' },
  })
  const calibre = await prisma.calibre.create({
    data: { empresaId, especieId: especie.id, codigo: `CAL-${sufijo}`, descripcion: 'Jumbo', orden: 1, control: [], creadoPor: 'test' },
  })
  const unidad = await prisma.unidadMedida.create({
    data: { empresaId, codigo: `CAJA-${sufijo}`, descripcion: 'Caja', creadoPor: 'test' },
  })
  const etiquetaOriginal = await prisma.etiqueta.create({
    data: { empresaId, codigo: `ETQ-A-${sufijo}`, descripcion: 'Etiqueta original', creadoPor: 'test' },
  })
  const etiquetaAlternativa = await prisma.etiqueta.create({
    data: { empresaId, codigo: `ETQ-B-${sufijo}`, descripcion: 'Etiqueta alternativa', creadoPor: 'test' },
  })
  const etiquetaAjena = await prisma.etiqueta.create({
    data: { empresaId, codigo: `ETQ-X-${sufijo}`, descripcion: 'Etiqueta no permitida', creadoPor: 'test' },
  })
  const articulo = await prisma.articulo.create({
    data: {
      empresaId, tipo: 'EMBALAJE', codigo: `EMB-A-${sufijo}`, descripcion: 'Caja original', unidadId: unidad.id,
      tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId: etiquetaOriginal.id,
    },
  })
  const articuloOtro = await prisma.articulo.create({
    data: {
      empresaId, tipo: 'EMBALAJE', codigo: `EMB-B-${sufijo}`, descripcion: 'Caja alternativa', unidadId: unidad.id,
      tipoCosteo: 'PROMEDIO_PONDERADO', etiquetaId: etiquetaAlternativa.id,
    },
  })
  const recepcion = await prisma.recepcion.create({
    data: {
      empresaId, temporadaId: temporada.id, numero: `RC-${sufijo}`, origen: 'COMPRA', plantaId: planta.id,
      direccionPlantaId: direccion.id, creadoPor: 'test',
    },
  })
  const pallet = await prisma.pallet.create({
    data: {
      empresaId, temporadaId: temporada.id, recepcionId: recepcion.id, numeroPallet: `PAL-${sufijo}`, origen: 'COMPRA',
      productorId: productor.id,
      lineas: {
        create: {
          especieId: especie.id, variedadId: variedad.id, categoriaId: categoria.id, calibreId: calibre.id,
          articuloId: articulo.id, etiquetaId: etiquetaOriginal.id, cajas: 40,
        },
      },
    },
    include: { lineas: true },
  })

  const password = 'PruebaSegura123!'
  const userId = `stock-${sufijo}`
  const email = `${userId}@example.invalid`
  const perfil = await prisma.perfil.create({ data: { codigo: `PER-${sufijo}`, descripcion: 'Stock total', creadoPor: 'test' } })
  const item = await prisma.itemMenu.create({
    data: { codigo: 'OPER_STOCK_EDICION', nombre: 'Edición de Stock', seccion: 'Operaciones' },
  })
  await prisma.perfilAcceso.create({ data: { perfilId: perfil.id, itemMenuId: item.id, nivel: 'TOTAL' } })
  const ahora = new Date()
  await prisma.user.create({ data: { id: userId, email, name: 'Stock QA', emailVerified: true, createdAt: ahora, updatedAt: ahora } })
  await prisma.account.create({
    data: { id: `ACC-${sufijo}`, userId, providerId: 'credential', accountId: email, password: await hashPassword(password), createdAt: ahora, updatedAt: ahora },
  })
  await prisma.usuario.create({
    data: { id: userId, nombre: 'Stock QA', email, perfilId: perfil.id, empresaPredeterminadaId: empresaId, creadoPor: 'test' },
  })
  await prisma.usuarioEmpresa.create({ data: { usuarioId: userId, empresaId, creadoPor: 'test' } })
  const login = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } })
  expect(login.statusCode, login.body).toBe(200)
  const setCookie = login.headers['set-cookie']
  const headers = {
    cookie: (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0],
    'x-empresa-id': String(empresaId),
    'x-temporada-id': String(temporada.id),
  }
  const linea = pallet.lineas[0]
  const payload = (cambios: Record<string, unknown> = {}, cambiosLinea: Record<string, unknown> = {}) => ({
    numeroPallet: pallet.numeroPallet,
    productorId: productor.id,
    lineas: [{
      id: linea.id, especieId: especie.id, variedadId: variedad.id, categoriaId: categoria.id,
      articuloId: articulo.id, calibreId: calibre.id, cajas: linea.cajas, etiquetaId: etiquetaOriginal.id,
      ...cambiosLinea,
    }],
    ...cambios,
  })
  const editar = (body: unknown) => app.inject({ method: 'PATCH', url: `/api/operaciones/stock/pallets/${pallet.id}/lote`, headers, payload: body })

  return { pallet, linea, articulo, articuloOtro, etiquetaAlternativa, etiquetaAjena, payload, editar }
}

describe('Edición de Stock — maestros históricos inactivos o desasociados', () => {
  beforeAll(async () => {
    ;({ prisma } = await import('../../src/lib/prisma.js'))
    const { buildApp } = await import('../../src/app.js')
    app = await buildApp({ logger: false })
    await app.ready()
  }, 120_000)

  beforeEach(limpiar)

  afterAll(async () => {
    await limpiar()
    await app.close()
    await prisma.$disconnect()
    const { redis } = await import('../../src/lib/redis.js')
    await redis.quit()
  })

  it('conserva un artículo inactivo al cambiar solo el folio o las cajas', async () => {
    const f = await escenario()
    await prisma.articulo.update({ where: { id: f.articulo.id }, data: { activo: false } })

    const folioNuevo = `${f.pallet.numeroPallet}-NUEVO`
    const folio = await f.editar(f.payload({ numeroPallet: folioNuevo }))
    expect(folio.statusCode, folio.body).toBe(200)
    expect((await prisma.pallet.findUniqueOrThrow({ where: { id: f.pallet.id } })).numeroPallet).toBe(folioNuevo)

    const cajas = await f.editar(f.payload({ numeroPallet: folioNuevo }, { cajas: 55 }))
    expect(cajas.statusCode, cajas.body).toBe(200)
    expect((await prisma.palletLinea.findUniqueOrThrow({ where: { id: f.linea.id } })).cajas).toBe(55)
  })

  it('rechaza asignar un artículo inactivo a una línea existente y a una línea nueva', async () => {
    const f = await escenario()
    await prisma.articulo.update({ where: { id: f.articuloOtro.id }, data: { activo: false } })

    const reemplazo = await f.editar(f.payload({}, { articuloId: f.articuloOtro.id, etiquetaId: f.etiquetaAlternativa.id }))
    expect(reemplazo.statusCode).toBe(422)
    expect(reemplazo.body).toContain('Línea 1: el artículo está inactivo')

    await prisma.articulo.update({ where: { id: f.articulo.id }, data: { activo: false } })
    const lineaNueva = { ...f.payload().lineas[0], id: undefined, cajas: 1 }
    const agregada = await f.editar({ ...f.payload(), lineas: [...f.payload().lineas, lineaNueva] })
    expect(agregada.statusCode).toBe(422)
    expect(agregada.body).toContain('Línea 2: el artículo está inactivo')
  })

  it('permite conservar una etiqueta histórica desasociada, pero rechaza otra etiqueta no permitida', async () => {
    const f = await escenario()
    await prisma.articulo.update({ where: { id: f.articulo.id }, data: { etiquetaId: f.etiquetaAlternativa.id } })

    const conserva = await f.editar(f.payload({}, { cajas: 41 }))
    expect(conserva.statusCode, conserva.body).toBe(200)
    expect(await prisma.palletLinea.findUniqueOrThrow({ where: { id: f.linea.id } })).toMatchObject({
      cajas: 41,
      etiquetaId: f.payload().lineas[0].etiquetaId,
    })

    const invalida = await f.editar(f.payload({}, { cajas: 42, etiquetaId: f.etiquetaAjena.id }))
    expect(invalida.statusCode).toBe(422)
    expect(invalida.body).toContain('Línea 1: la etiqueta no está permitida para el artículo')
  })
})

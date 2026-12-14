import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../src/lib/prisma.js'
import { empresaContext } from '../../src/lib/empresa-context.js'
import {
  actualizarMantenedor,
  crearMantenedor,
  eliminarMantenedor,
} from '../../src/modules/config/config.service.js'

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de integración requieren fas_test; recibido "${databaseName}"`)
}

async function limpiarDatos() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "entidad_contactos",
      "entidad_direcciones",
      "entidades",
      "bodega_contactos",
      "bodegas",
      "comunas",
      "provincias",
      "regiones",
      "temporadas",
      "paises",
      "mercados",
      "grupos_mercado"
    RESTART IDENTITY CASCADE
  `)
}

// Mercado/GrupoMercado son por-empresa desde Fase 2a — estas fixtures crean
// filas vía prisma crudo, fuera de cualquier request (sin contexto ALS), así
// que necesitan empresaId explícito. No se trunca "empresas" entre tests
// (mismo motivo que Fase 1: Empresa no participa del aislamiento de datos que
// estos tests ejercitan), así que se reutiliza la misma fila entre corridas.
async function obtenerEmpresaTest() {
  const existente = await prisma.empresa.findFirst({ where: { codigo: 'EMP-TEST' } })
  if (existente) return existente
  return prisma.empresa.create({ data: { codigo: 'EMP-TEST', razonSocial: 'Empresa de prueba', creadoPor: 'test' } })
}

async function crearGeografia() {
  const empresa = await obtenerEmpresaTest()
  const grupoMercado = await prisma.grupoMercado.create({
    data: { empresaId: empresa.id, codigo: 'GM-TEST', descripcion: 'Grupo prueba', creadoPor: 'test' },
  })
  const mercado = await prisma.mercado.create({
    data: { empresaId: empresa.id, codigo: 'M-TEST', descripcion: 'Mercado prueba', grupoMercadoId: grupoMercado.id, creadoPor: 'test' },
  })
  const pais = await prisma.pais.create({
    data: { codigo: 'CHL', descripcion: 'Chile', creadoPor: 'test' },
  })
  await prisma.mercadoPais.create({
    data: { empresaId: empresa.id, mercadoId: mercado.id, paisId: pais.id, creadoPor: 'test' },
  })
  const region = await prisma.region.create({
    data: { codigo: 'RM', descripcion: 'Metropolitana', creadoPor: 'test' },
  })
  const provincia = await prisma.provincia.create({
    data: {
      codigo: 'STGO',
      descripcion: 'Santiago',
      regionId: region.id,
      creadoPor: 'test',
    },
  })
  const comuna = await prisma.comuna.create({
    data: {
      codigo: 'PROV',
      descripcion: 'Providencia',
      provinciaId: provincia.id,
      creadoPor: 'test',
    },
  })
  return { pais, region, provincia, comuna }
}

describe('mantenedores contra PostgreSQL', () => {
  beforeEach(limpiarDatos)
  afterAll(async () => {
    await limpiarDatos()
    await prisma.$disconnect()
  })

  it('garantiza una temporada predeterminada desde el primer registro', async () => {
    // Temporada es por-empresa desde Fase 3 — necesita contexto ALS (fuera
    // de un request HTTP no existe por defecto).
    const empresa = await obtenerEmpresaTest()
    await empresaContext.run({ empresaId: empresa.id }, async () => {
      const temporada = await crearMantenedor('temporada', {
        codigo: '2026-2027',
        descripcion: 'Temporada 2026-2027',
        fechaInicio: '2026-07-01',
        fechaTermino: '2027-06-30',
        predeterminada: false,
      })

      expect(temporada.predeterminada).toBe(true)
      await expect(eliminarMantenedor('temporada', temporada.id)).rejects.toMatchObject({
        statusCode: 409,
      })
    })
  })

  it('bloquea soft delete con hijos vigentes y lo permite al eliminarlos', async () => {
    const { region, provincia } = await crearGeografia()

    await expect(eliminarMantenedor('region', region.id)).rejects.toMatchObject({
      statusCode: 409,
    })

    await prisma.provincia.update({
      where: { id: provincia.id },
      data: { eliminadoEn: new Date(), eliminadoPor: 'test' },
    })
    await eliminarMantenedor('region', region.id, 'test')

    const eliminada = await prisma.region.findUnique({ where: { id: region.id } })
    expect(eliminada?.eliminadoEn).toBeInstanceOf(Date)
  })

  it('bloquea eliminar una comuna usada por una dirección vigente', async () => {
    const { pais, comuna } = await crearGeografia()
    const empresa = await obtenerEmpresaTest()
    const entidad = await prisma.entidad.create({
      data: {
        empresaId: empresa.id,
        codigo: 'CLI-1',
        descripcion: 'Cliente prueba',
        razonSocial: 'Cliente prueba SpA',
        paisId: pais.id,
        tipos: ['CLIENTE_NACIONAL'],
        creadoPor: 'test',
      },
    })
    await prisma.entidadDireccion.create({
      data: {
        entidadId: entidad.id,
        codigo: 'CASA',
        descripcion: 'Casa matriz',
        paisId: pais.id,
        comunaId: comuna.id,
        direccion: 'Dirección de prueba',
        creadoPor: 'test',
      },
    })

    await expect(eliminarMantenedor('comuna', comuna.id)).rejects.toMatchObject({
      statusCode: 409,
    })
  })

  it('permite inactivar un registro aunque esté en uso', async () => {
    const { region } = await crearGeografia()

    const actualizada = await actualizarMantenedor('region', region.id, {
      bloqueado: true,
    })

    expect(actualizada.bloqueado).toBe(true)
  })

  it('permite reutilizar un código después del soft delete', async () => {
    const empresa = await obtenerEmpresaTest()
    const grupoMercado = await prisma.grupoMercado.create({
      data: { empresaId: empresa.id, codigo: 'GM-ARG', descripcion: 'Grupo Argentina', creadoPor: 'test' },
    })
    const mercado = await prisma.mercado.create({
      data: { empresaId: empresa.id, codigo: 'M-ARG', descripcion: 'Mercado Argentina', grupoMercadoId: grupoMercado.id, creadoPor: 'test' },
    })
    // Fase 2b: crear/eliminar un Pais con sus mercados pasa por MercadoPais
    // (tenant-scoped, N:M desde 2026-10-06 — `mercadoIds`) — hace falta
    // contexto de empresa activa, que fuera de un request HTTP no existe por
    // defecto.
    const { pais, reemplazo } = await empresaContext.run({ empresaId: empresa.id }, async () => {
      const pais = await crearMantenedor('pais', {
        codigo: 'ARG',
        descripcion: 'Argentina',
        mercadoIds: [mercado.id],
      })
      await eliminarMantenedor('pais', pais.id, 'test')

      const reemplazo = await crearMantenedor('pais', {
        codigo: 'ARG',
        descripcion: 'Argentina nueva',
        mercadoIds: [mercado.id],
      })
      return { pais, reemplazo }
    })

    expect(reemplazo.id).not.toBe(pais.id)
  })

  it('editar un calibre reemplaza sus códigos alternativos en soft delete', async () => {
    // Regresión 2026-12-14: el reemplazo era un deleteMany anidado y el candado
    // sin-borrado-físico rechazaba CUALQUIER edición (ej. cambiar el orden).
    const empresa = await obtenerEmpresaTest()
    await empresaContext.run({ empresaId: empresa.id }, async () => {
      const sufijo = String(Date.now())
      const especie = await crearMantenedor('especie', { codigo: `ESP-${sufijo}`, descripcion: 'Ciruela test' } as never)
      const calibre = await crearMantenedor('calibre', {
        codigo: `CAL-${sufijo}`,
        descripcion: '78',
        especieId: especie.id,
        orden: 10,
        control: [],
        codigosEquivalentes: [{ codigo: 'X78' }],
      } as never)

      const actualizado = (await actualizarMantenedor('calibre', calibre.id, {
        orden: 15,
        codigosEquivalentes: [{ codigo: 'Y78', descripcion: 'cliente' }],
      } as never)) as unknown as { orden: number; codigosEquivalentes: { codigo: string }[] }

      expect(actualizado.orden).toBe(15)
      expect(actualizado.codigosEquivalentes.map((c) => c.codigo)).toEqual(['Y78'])
      const filas = await prisma.calibreCodigoEquivalente.findMany({ where: { calibreId: calibre.id }, orderBy: { id: 'asc' } })
      expect(filas.map((f) => [f.codigo, f.eliminadoEn !== null])).toEqual([['X78', true], ['Y78', false]])
    })
  })
})

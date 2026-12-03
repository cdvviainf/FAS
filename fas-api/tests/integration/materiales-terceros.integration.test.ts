import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../src/lib/prisma.js'
import { empresaContext } from '../../src/lib/empresa-context.js'
import {
  crearMovimiento as crearMovimientoSvc,
  actualizarMovimiento as actualizarMovimientoSvc,
  agregarLinea as agregarLineaMovSvc,
  confirmarMovimiento as confirmarMovimientoSvc,
  listarSaldosTerceros as listarSaldosTercerosSvc,
  consultarStockReceta as consultarStockRecetaSvc,
} from '../../src/modules/materiales/movimientos/movimientos.service.js'
import type { MovimientoUpdateInput } from '../../src/modules/materiales/movimientos/movimientos.types.js'

// materiales.md R27 (2026-12-01): bodega TERCEROS = material en poder de
// productores/plantas. Todo movimiento que la toca exige entidad; el saldo por
// entidad se deriva de los movimientos confirmados y no puede quedar negativo.

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de integración requieren fas_test; recibido "${databaseName}"`)
}

async function limpiarDatos() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "movimiento_detalles",
      "movimientos",
      "saldos_articulo",
      "tipos_movimiento",
      "receta_detalles",
      "recetas",
      "articulos",
      "unidades_medida",
      "entidades",
      "bodegas",
      "comunas",
      "provincias",
      "regiones",
      "paises"
    RESTART IDENTITY CASCADE
  `)
}

async function obtenerEmpresaTest() {
  const existente = await prisma.empresa.findFirst({ where: { codigo: 'EMP-TEST-TERCEROS' } })
  if (existente) return existente
  return prisma.empresa.create({ data: { codigo: 'EMP-TEST-TERCEROS', razonSocial: 'Empresa de prueba (terceros)', creadoPor: 'test' } })
}

async function asegurarTemporadaTest(empresaId: number) {
  const existente = await prisma.temporada.findFirst({ where: { empresaId, codigo: 'T-TEST', eliminadoEn: null } })
  if (existente) return existente
  return prisma.temporada.create({
    data: { empresaId, codigo: 'T-TEST', descripcion: 'Temporada de prueba', fechaInicio: new Date('2000-01-01'), fechaTermino: new Date('2100-12-31'), creadoPor: 'test' },
  })
}

async function crearFixtures() {
  const empresa = await obtenerEmpresaTest()
  await asegurarTemporadaTest(empresa.id)
  const unidad = await prisma.unidadMedida.create({ data: { empresaId: empresa.id, codigo: 'UN', descripcion: 'Unidad', creadoPor: 'test' } })
  const region = await prisma.region.create({ data: { codigo: 'RM', descripcion: 'Metropolitana', creadoPor: 'test' } })
  const provincia = await prisma.provincia.create({ data: { codigo: 'STGO', descripcion: 'Santiago', regionId: region.id, creadoPor: 'test' } })
  const comuna = await prisma.comuna.create({ data: { codigo: 'PROV', descripcion: 'Providencia', provinciaId: provincia.id, creadoPor: 'test' } })
  const pais = await prisma.pais.create({ data: { codigo: 'CHL', descripcion: 'Chile', creadoPor: 'test' } })
  const bodegaPropia = await prisma.bodega.create({
    data: { empresaId: empresa.id, codigo: 'BOD-P', descripcion: 'Bodega propia', direccion: 'x', comunaId: comuna.id, tipos: ['MATERIALES'], creadoPor: 'test' },
  })
  const bodegaTerceros = await prisma.bodega.create({
    data: { empresaId: empresa.id, codigo: 'BOD-T', descripcion: 'En productores', direccion: 'x', comunaId: comuna.id, tipos: ['TERCEROS'], creadoPor: 'test' },
  })
  const bodegaTerceros2 = await prisma.bodega.create({
    data: { empresaId: empresa.id, codigo: 'BOD-T2', descripcion: 'En plantas', direccion: 'x', comunaId: comuna.id, tipos: ['TERCEROS'], creadoPor: 'test' },
  })
  const envase = await prisma.articulo.create({
    data: { empresaId: empresa.id, tipo: 'ENVASE', codigo: 'ENV-1', descripcion: 'Caja cosechera', unidadId: unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', controlaStock: true, activo: true },
  })
  const nuevaEntidad = (codigo: string, descripcion: string) =>
    prisma.entidad.create({ data: { empresaId: empresa.id, codigo, descripcion, razonSocial: descripcion, paisId: pais.id, tipos: ['PRODUCTOR'], creadoPor: 'test' } })
  const productorA = await nuevaEntidad('PRO-A', 'Productor A')
  const productorB = await nuevaEntidad('PRO-B', 'Productor B')
  const tipoEntrada = await prisma.tipoMovimiento.create({
    data: { empresaId: empresa.id, codigo: 'ENT', descripcion: 'Entrada', modulos: ['MATERIALES'], clase: 'ENTRADA', requierePrecio: true, activo: true },
  })
  const tipoTraslado = await prisma.tipoMovimiento.create({
    data: { empresaId: empresa.id, codigo: 'TRA', descripcion: 'Traslado', modulos: ['MATERIALES'], clase: 'TRASLADO', activo: true },
  })
  return { empresa, bodegaPropia, bodegaTerceros, bodegaTerceros2, envase, productorA, productorB, tipoEntrada, tipoTraslado }
}

type F = Awaited<ReturnType<typeof crearFixtures>>

const enEmpresa = <T,>(f: F, fn: () => Promise<T>) => empresaContext.run({ empresaId: f.empresa.id }, fn)

async function movimiento(
  f: F,
  tipoMovimientoId: number,
  cabecera: MovimientoUpdateInput,
  lineas: { articuloId: number; cantidad: number; precioUnitario?: number }[],
) {
  return enEmpresa(f, async () => {
    const mov = await crearMovimientoSvc({ tipoMovimientoId, fechaMovimiento: '2026-01-01' }, 'test')
    await actualizarMovimientoSvc(mov.id, cabecera)
    for (const l of lineas) await agregarLineaMovSvc(mov.id, l)
    return confirmarMovimientoSvc(mov.id, 'test')
  })
}

async function stockInicial(f: F, cantidad: number) {
  await movimiento(f, f.tipoEntrada.id, { bodegaDestinoId: f.bodegaPropia.id }, [{ articuloId: f.envase.id, cantidad, precioUnitario: 500 }])
}

const enviar = (f: F, entidadId: number | null, cantidad: number, bodegaTercerosId = f.bodegaTerceros.id) =>
  movimiento(f, f.tipoTraslado.id, { bodegaOrigenId: f.bodegaPropia.id, bodegaDestinoId: bodegaTercerosId, entidadId }, [{ articuloId: f.envase.id, cantidad }])

const devolver = (f: F, entidadId: number | null, cantidad: number) =>
  movimiento(f, f.tipoTraslado.id, { bodegaOrigenId: f.bodegaTerceros.id, bodegaDestinoId: f.bodegaPropia.id, entidadId }, [{ articuloId: f.envase.id, cantidad }])

describe('Materiales en poder de terceros (R27) contra PostgreSQL', () => {
  beforeEach(limpiarDatos)
  afterAll(async () => {
    await limpiarDatos()
    await prisma.$disconnect()
  })

  it('lleva el saldo por productor y cuadra con el stock de la bodega de terceros', async () => {
    const f = await crearFixtures()
    await stockInicial(f, 1000)
    await enviar(f, f.productorA.id, 300)
    await enviar(f, f.productorB.id, 200)
    await devolver(f, f.productorA.id, 120)

    const filas = await enEmpresa(f, () => listarSaldosTercerosSvc({}))
    const a = filas.find((x) => x.entidadId === f.productorA.id)!
    const b = filas.find((x) => x.entidadId === f.productorB.id)!
    expect(a).toMatchObject({ enviado: 300, devuelto: 120, saldo: 180, costoPromedio: 500, valor: 90000 })
    expect(b).toMatchObject({ enviado: 200, devuelto: 0, saldo: 200 })

    const saldoBodega = await prisma.saldoArticulo.findUniqueOrThrow({
      where: { articuloId_bodegaId: { articuloId: f.envase.id, bodegaId: f.bodegaTerceros.id } },
    })
    expect(Number(saldoBodega.cantidad)).toBe(a.saldo + b.saldo)

    const soloA = await enEmpresa(f, () => listarSaldosTercerosSvc({ entidadId: f.productorA.id }))
    expect(soloA).toHaveLength(1)
  })

  it('exige entidad al confirmar un movimiento que toca la bodega de terceros', async () => {
    const f = await crearFixtures()
    await stockInicial(f, 100)
    await expect(enviar(f, null, 10)).rejects.toThrow(/exigen indicar la entidad/)
  })

  it('no deja devolver más de lo que el productor tiene, aunque la bodega tenga stock de otro', async () => {
    const f = await crearFixtures()
    await stockInicial(f, 1000)
    await enviar(f, f.productorA.id, 50)
    await enviar(f, f.productorB.id, 500)
    await expect(devolver(f, f.productorA.id, 60)).rejects.toThrow(/Productor A no tiene saldo suficiente/)
    await devolver(f, f.productorA.id, 50)
  })

  it('no admite traslados entre dos bodegas de terceros', async () => {
    const f = await crearFixtures()
    await stockInicial(f, 100)
    await enviar(f, f.productorA.id, 10)
    await expect(
      movimiento(
        f,
        f.tipoTraslado.id,
        { bodegaOrigenId: f.bodegaTerceros.id, bodegaDestinoId: f.bodegaTerceros2.id, entidadId: f.productorA.id },
        [{ articuloId: f.envase.id, cantidad: 5 }],
      ),
    ).rejects.toThrow(/entre dos bodegas de terceros/)
  })

  it('la consulta de stock por receta no cuenta el material en poder de terceros', async () => {
    const f = await crearFixtures()
    await stockInicial(f, 100)
    await enviar(f, f.productorA.id, 40)
    const unidad = await prisma.unidadMedida.findFirstOrThrow({ where: { empresaId: f.empresa.id } })
    const embalaje = await prisma.articulo.create({
      data: { empresaId: f.empresa.id, tipo: 'EMBALAJE', codigo: 'EMB-1', descripcion: 'Embalaje', unidadId: unidad.id, tipoCosteo: 'PROMEDIO_PONDERADO', controlaStock: false, activo: true },
    })
    await prisma.receta.create({
      data: {
        empresaId: f.empresa.id,
        embalajeId: embalaje.id,
        codigo: 'REC-1',
        descripcion: 'Receta prueba',
        cantidadAProducir: 1,
        activo: true,
        detalle: { create: [{ componenteId: f.envase.id, cantidadAConsumir: 1 }] },
      },
    })
    const [resultado] = await enEmpresa(f, () => consultarStockRecetaSvc([{ articuloId: embalaje.id, cantidad: 1 }], []))
    expect(resultado.stockTotal).toBe(60)
    expect(resultado.stockPorBodega.map((s) => s.bodegaId)).toEqual([f.bodegaPropia.id])
  })
})

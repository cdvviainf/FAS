import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../src/lib/prisma.js'
import { empresaContext } from '../../src/lib/empresa-context.js'
import {
  actualizarEntidad,
  crearEntidad,
  eliminarEntidad,
} from '../../src/modules/config/entidades/entidades.service.js'
import { entidadCreateSchema } from '../../src/modules/config/entidades/entidades.schema.js'
import {
  agregarPacking,
  listarPackings,
  reemplazarPackings,
} from '../../src/modules/productores/packings/packings.service.js'
import { getPackingsParaFormatoBase } from '../../src/modules/compras/recepciones/recepciones.repository.js'
import { armarValoresValidos } from '../../src/modules/carga-asistida/valores-validos.js'
import { getPackingsDeProductores } from '../../src/modules/carga-asistida/carga-asistida.repository.js'

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: estas pruebas requieren fas_test; recibido "${databaseName}"`)
}

async function limpiar() {
  // SQL dirigido: el cliente Prisma prohíbe deleteMany por la política de
  // soft-delete. Estos códigos están reservados para esta suite y evitan el
  // TRUNCATE global que antes vaciaba fas_test y contaminaba otras suites.
  await prisma.$transaction([
    prisma.$executeRaw`DELETE FROM "productor_packings" WHERE "empresaId" IN (SELECT id FROM "empresas" WHERE codigo IN ('QA-PACK-A', 'QA-PACK-B'))`,
    prisma.$executeRaw`DELETE FROM "entidades" WHERE "empresaId" IN (SELECT id FROM "empresas" WHERE codigo IN ('QA-PACK-A', 'QA-PACK-B'))`,
    prisma.$executeRaw`DELETE FROM "empresas" WHERE codigo IN ('QA-PACK-A', 'QA-PACK-B')`,
    prisma.$executeRaw`DELETE FROM "paises" WHERE codigo IN ('QA-CL-A', 'QA-CL-B')`,
  ])
}

async function fixtures(codigoEmpresa = 'QA-PACK-A') {
  const empresa = await prisma.empresa.create({
    data: { codigo: codigoEmpresa, razonSocial: `Empresa ${codigoEmpresa}`, creadoPor: 'test' },
  })
  const chile = await prisma.pais.create({
    data: { codigo: codigoEmpresa === 'QA-PACK-A' ? 'QA-CL-A' : 'QA-CL-B', descripcion: 'Chile', esPaisNacional: true, creadoPor: 'test' },
  })
  return { empresa, chile }
}

function payload(
  paisId: number,
  codigo: string,
  tipos: Array<'PRODUCTOR' | 'PACKING' | 'PLANTA' | 'PROVEEDOR'>,
  extra: Record<string, unknown> = {},
) {
  return entidadCreateSchema.parse({
    codigo,
    descripcion: `Entidad ${codigo}`,
    razonSocial: `Razón ${codigo}`,
    giro: 'Agrícola',
    identificador: '10870659-7',
    paisId,
    tipos,
    ...extra,
  })
}

async function enEmpresa<T>(empresaId: number, fn: () => Promise<T>) {
  return empresaContext.run({ empresaId }, fn)
}

describe('RUT canónico y Packings del Productor', () => {
  beforeEach(limpiar)
  afterAll(async () => {
    await limpiar()
    await prisma.$disconnect()
  })

  it('caso 3: canoniza el RUT, detecta duplicados canónicos/antiguos e ignora PACKING', async () => {
    const { empresa, chile } = await fixtures()
    await enEmpresa(empresa.id, async () => {
      const creada = await crearEntidad(payload(chile.id, 'PROD-1', ['PRODUCTOR'], { identificador: '10.870.659-7' }), 'test')
      expect(creada.identificador).toBe('10870659-7')

      await expect(crearEntidad(payload(chile.id, 'PROV-1', ['PROVEEDOR']), 'test')).rejects.toMatchObject({ statusCode: 422 })
      const packing = await crearEntidad(payload(chile.id, 'PACK-1', ['PACKING'], { csp: 'CSP-1', nombreSag: 'Packing SAG' }), 'test')
      expect(packing.identificador).toBe('10870659-7')

      await prisma.entidad.create({ data: {
        empresaId: empresa.id, codigo: 'ANTIGUA', descripcion: 'Antigua', razonSocial: 'Antigua',
        giro: 'Agrícola', identificador: '12.345.678-5', paisId: chile.id, tipos: ['PROVEEDOR'], creadoPor: 'test',
      } })
      await expect(crearEntidad(payload(chile.id, 'PROV-2', ['PROVEEDOR'], { identificador: '12345678-5' }), 'test')).rejects.toMatchObject({ statusCode: 422 })
    })
  })

  it('caso 4: valida PACKING, permite giro/RUT omitidos y descarta CSP/Nombre SAG fuera de PACKING', async () => {
    const { empresa, chile } = await fixtures()
    await enEmpresa(empresa.id, async () => {
      await expect(crearEntidad(payload(chile.id, 'P-SIN-CSP', ['PACKING'], { nombreSag: 'SAG' }), 'test')).rejects.toMatchObject({ statusCode: 422 })
      await expect(crearEntidad(payload(chile.id, 'P-SIN-SAG', ['PACKING'], { csp: 'CSP' }), 'test')).rejects.toMatchObject({ statusCode: 422 })

      const puro = await crearEntidad(payload(chile.id, 'PACK-PURO', ['PACKING'], {
        identificador: undefined, giro: undefined, csp: 'CSP', nombreSag: 'SAG',
      }), 'test')
      expect(puro).toMatchObject({ identificador: '1-9', giro: null, csp: 'CSP', nombreSag: 'SAG' })

      const planta = await crearEntidad(payload(chile.id, 'PLANTA', ['PLANTA'], { csp: 'NO-GUARDAR', nombreSag: 'NO-GUARDAR' }), 'test')
      expect(planta).toMatchObject({ csp: null, nombreSag: null })
    })
  })

  it.each([47, 48, 50])('casos 2 y 5: genera códigos con sufijo y colisiones para productor de %i caracteres', async (largo) => {
    const { empresa, chile } = await fixtures()
    await enEmpresa(empresa.id, async () => {
      const codigo = 'X'.repeat(largo)
      for (const sufijo of ['-PK', '-PK-2']) {
        const codigoOcupado = `${codigo.slice(0, 50 - sufijo.length)}${sufijo}`
        await prisma.entidad.create({ data: {
          empresaId: empresa.id, codigo: codigoOcupado, descripcion: codigoOcupado, razonSocial: codigoOcupado,
          paisId: chile.id, tipos: ['PACKING'], csp: 'C', nombreSag: 'S', creadoPor: 'test',
        } })
      }
      const productor = await crearEntidad(payload(chile.id, codigo, ['PRODUCTOR', 'PACKING'], {
        packingPropio: { descripcion: 'Packing propio', nombreSag: 'SAG propio', csp: 'CSP propio' },
      }), 'test')
      expect(productor.tipos).toEqual(['PRODUCTOR'])
      expect(productor.csp).toBeNull()
      const asociado = await prisma.productorPacking.findFirstOrThrow({ where: { productorId: productor.id }, include: { packing: true } })
      expect(asociado.packing.codigo).toBe(`${codigo.slice(0, 45)}-PK-3`)
      expect(asociado.packing.codigo.length).toBeLessThanOrEqual(50)
      expect(asociado.packing).toMatchObject({ identificador: '10870659-7', csp: 'CSP propio', nombreSag: 'SAG propio', tipos: ['PACKING'] })
    })
  })

  it('caso 5: exige packingPropio y solo lo acepta para PRODUCTOR+PACKING', async () => {
    const { empresa, chile } = await fixtures()
    await enEmpresa(empresa.id, async () => {
      await expect(crearEntidad(payload(chile.id, 'AMBOS', ['PRODUCTOR', 'PACKING']), 'test')).rejects.toMatchObject({ statusCode: 422 })
      await expect(crearEntidad(payload(chile.id, 'SOLO-PROD', ['PRODUCTOR'], {
        packingPropio: { descripcion: 'P', nombreSag: 'S', csp: 'C' },
      }), 'test')).rejects.toMatchObject({ statusCode: 422 })
      expect(await prisma.entidad.count()).toBe(0)
    })
  })

  it('caso 6: entidad histórica debe separarse si mantiene ambos tipos, pero puede desmarcar PACKING', async () => {
    const { empresa, chile } = await fixtures()
    await enEmpresa(empresa.id, async () => {
      const historica = await prisma.entidad.create({ data: {
        empresaId: empresa.id, codigo: 'HIST', descripcion: 'Histórica', razonSocial: 'Histórica', giro: 'Agrícola',
        identificador: '10870659-7', paisId: chile.id, tipos: ['PRODUCTOR', 'PACKING'], csp: 'C', nombreSag: 'S', creadoPor: 'test',
      } })
      await expect(actualizarEntidad(historica.id, { descripcion: 'Mantiene ambos' }, 'test')).rejects.toMatchObject({ statusCode: 422 })
      const separada = await actualizarEntidad(historica.id, {
        tipos: ['PRODUCTOR', 'PACKING'], packingPropio: { descripcion: 'Separado', nombreSag: 'SAG', csp: 'CSP' },
      }, 'test')
      expect(separada.tipos).toEqual(['PRODUCTOR'])
      expect(await prisma.productorPacking.count({ where: { productorId: historica.id, eliminadoEn: null } })).toBe(1)

      const otra = await prisma.entidad.create({ data: {
        empresaId: empresa.id, codigo: 'HIST-2', descripcion: 'Histórica 2', razonSocial: 'Histórica 2', giro: 'Agrícola',
        identificador: '11111111-1', paisId: chile.id, tipos: ['PRODUCTOR', 'PACKING'], csp: 'C', nombreSag: 'S', creadoPor: 'test',
      } })
      const sinPacking = await actualizarEntidad(otra.id, { tipos: ['PRODUCTOR'] }, 'test')
      expect(sinPacking.tipos).toEqual(['PRODUCTOR'])
      expect(await prisma.productorPacking.count({ where: { productorId: otra.id } })).toBe(0)
    })
  })

  it('casos 7 y 8: GET/PUT/POST, soft delete, re-agregado, activos, tenant y bloqueo de eliminación', async () => {
    const a = await fixtures('QA-PACK-A')
    const b = await fixtures('QA-PACK-B')
    const crear = async (empresaId: number, paisId: number, codigo: string, tipos: Array<'PRODUCTOR' | 'PACKING'>, activo = true) =>
      enEmpresa(empresaId, () => crearEntidad(payload(paisId, codigo, tipos, tipos.includes('PACKING')
        ? { csp: 'C', nombreSag: 'S', activo, identificador: undefined, giro: undefined }
        : { activo }), 'test'))
    const productor = await crear(a.empresa.id, a.chile.id, 'PROD', ['PRODUCTOR'])
    const p1 = await crear(a.empresa.id, a.chile.id, 'PACK-1', ['PACKING'])
    const p2 = await crear(a.empresa.id, a.chile.id, 'PACK-2', ['PACKING'])
    const inactivo = await crear(a.empresa.id, a.chile.id, 'PACK-X', ['PACKING'], false)
    const ajeno = await crear(b.empresa.id, b.chile.id, 'PACK-B', ['PACKING'])

    await enEmpresa(a.empresa.id, async () => {
      await reemplazarPackings(productor.id, { packingIds: [p1.id, p2.id] }, 'test')
      expect((await listarPackings(productor.id)).map((p) => p.id)).toEqual([p1.id, p2.id])
      await reemplazarPackings(productor.id, { packingIds: [p2.id] }, 'test')
      expect(await prisma.productorPacking.count({ where: { productorId: productor.id, packingId: p1.id, eliminadoEn: { not: null } } })).toBe(1)
      await agregarPacking(productor.id, { packingId: p1.id }, 'test')
      expect((await listarPackings(productor.id)).map((p) => p.id).sort()).toEqual([p1.id, p2.id].sort())
      await expect(agregarPacking(productor.id, { packingId: inactivo.id }, 'test')).rejects.toMatchObject({ statusCode: 422 })
      await expect(agregarPacking(productor.id, { packingId: ajeno.id }, 'test')).rejects.toMatchObject({ statusCode: 422 })
      await expect(eliminarEntidad(productor.id, 'test')).rejects.toMatchObject({ statusCode: 409 })
      await expect(eliminarEntidad(p1.id, 'test')).rejects.toMatchObject({ statusCode: 409 })
    })
  })

  it('caso 9: recepción y carga asistida acotan por asociación y hacen fallback a todos', async () => {
    const { empresa, chile } = await fixtures()
    await enEmpresa(empresa.id, async () => {
      const productor = await crearEntidad(payload(chile.id, 'PROD', ['PRODUCTOR']), 'test')
      const packingA = await crearEntidad(payload(chile.id, 'PACK-A', ['PACKING'], {
        identificador: undefined, giro: undefined, csp: 'CSP-A', nombreSag: 'SAG A',
      }), 'test')
      await crearEntidad(payload(chile.id, 'PACK-B', ['PACKING'], {
        identificador: undefined, giro: undefined, csp: 'CSP-B', nombreSag: 'SAG B',
      }), 'test')

      const sinAsociar = await getPackingsParaFormatoBase(productor.id)
      expect(sinAsociar).toEqual({ opciones: ['CSP-A - Entidad PACK-A', 'CSP-B - Entidad PACK-B'], acotado: false })
      let valores = await armarValoresValidos({ ordenCompraId: null, instructivoIds: [], productorIds: [productor.id] })
      expect(valores.find((v) => v.campo === 'PACKING')?.valores.map((v) => v.codigo)).toEqual(['PACK-A', 'PACK-B'])

      await agregarPacking(productor.id, { packingId: packingA.id }, 'test')
      const asociado = await getPackingsParaFormatoBase(productor.id)
      expect(asociado).toEqual({ opciones: ['CSP-A - Entidad PACK-A'], acotado: true })
      // construirGuiaOc convierte exactamente una opción acotada en precarga;
      // este contrato ({ acotado: true, una opción }) cubre esa rama del servicio.
      valores = await armarValoresValidos({ ordenCompraId: null, instructivoIds: [], productorIds: [productor.id] })
      expect(valores.find((v) => v.campo === 'PACKING')?.valores.map((v) => v.codigo)).toEqual(['PACK-A'])
    })
  })

  it('carga asistida une asociados solo si todos los productores tienen packings', async () => {
    const { empresa, chile } = await fixtures()
    await enEmpresa(empresa.id, async () => {
      const productorA = await crearEntidad(payload(chile.id, 'PROD-A', ['PRODUCTOR']), 'test')
      const productorB = await crearEntidad(payload(chile.id, 'PROD-B', ['PRODUCTOR'], { identificador: '11111111-1' }), 'test')
      const packingA = await crearEntidad(payload(chile.id, 'PACK-A', ['PACKING'], {
        identificador: undefined, giro: undefined, csp: 'CSP-A', nombreSag: 'SAG A',
      }), 'test')
      const packingB = await crearEntidad(payload(chile.id, 'PACK-B', ['PACKING'], {
        identificador: undefined, giro: undefined, csp: 'CSP-B', nombreSag: 'SAG B',
      }), 'test')

      await agregarPacking(productorA.id, { packingId: packingA.id }, 'test')
      expect(await getPackingsDeProductores([productorA.id, productorB.id])).toEqual([])

      await agregarPacking(productorB.id, { packingId: packingB.id }, 'test')
      expect((await getPackingsDeProductores([productorA.id, productorB.id])).map((p) => p.codigo)).toEqual(['PACK-A', 'PACK-B'])
    })
  })
})

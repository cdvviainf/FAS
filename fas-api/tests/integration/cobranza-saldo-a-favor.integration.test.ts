import { afterAll, describe, expect, it } from 'vitest'
import { prisma } from '../../src/lib/prisma.js'
import { empresaContext } from '../../src/lib/empresa-context.js'
import {
  crearPagoTransaccional,
  eliminarSaldoAFavorTransaccional,
  getCarteraSaldosRaw,
} from '../../src/modules/ventas/cobranza/pago.repository.js'

// Eliminar saldo a favor + columna Anticipos de la cartera (2026-12-14).

const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)
if (databaseName !== 'fas_test') {
  throw new Error(`Seguridad: las pruebas de integración requieren fas_test; recibido "${databaseName}"`)
}

async function fixtures() {
  const sufijo = `${Date.now()}${Math.floor(Math.random() * 1000)}`
  const empresa = await prisma.empresa.create({ data: { codigo: `EMP-SAF-${sufijo}`, razonSocial: 'Empresa saldo a favor', creadoPor: 'test' } })
  const temporada = await prisma.temporada.create({
    data: { empresaId: empresa.id, codigo: `T-${sufijo}`, descripcion: 'Temporada', fechaInicio: new Date('2026-01-01'), fechaTermino: new Date('2026-12-31'), predeterminada: true, creadoPor: 'test' },
  })
  const pais = (await prisma.pais.findFirst({ where: { eliminadoEn: null } }))
    ?? (await prisma.pais.create({ data: { codigo: `P${sufijo.slice(-4)}`, descripcion: 'País', creadoPor: 'test' } }))
  const cliente = await prisma.entidad.create({
    data: { empresaId: empresa.id, paisId: pais.id, codigo: `CLI-${sufijo}`, descripcion: 'Cliente', razonSocial: 'Cliente Inc', tipos: ['CLIENTE_EXTRANJERO'], creadoPor: 'test' },
  })
  const moneda = (await prisma.moneda.findFirst({ where: { codigo: 'USD', eliminadoEn: null } }))
    ?? (await prisma.moneda.create({ data: { codigo: 'USD', descripcion: 'Dólar', creadoPor: 'test' } }))
  const enEmpresa = <T>(fn: () => Promise<T>) => empresaContext.run({ empresaId: empresa.id, temporadaId: temporada.id }, fn)
  const anticipo = (monto: number, codigo: string) =>
    enEmpresa(() =>
      crearPagoTransaccional(
        { clienteId: cliente.id, fecha: '2026-12-14', monto, monedaId: moneda.id, medioPago: 'TRANSFERENCIA', aplicaciones: [] },
        codigo,
        'usuario-test',
      ),
    )
  return { empresa, cliente, enEmpresa, anticipo, sufijo }
}

describe('Cobranza: saldo a favor (anticipos)', () => {
  afterAll(async () => {
    await prisma.$disconnect()
  })

  it('un pago íntegro a saldo a favor se elimina en soft delete (saldo + pago) y sale de los anticipos', async () => {
    const f = await fixtures()
    const pago = await f.anticipo(1500.5, `PAG-${f.sufijo}-1`)
    const saldo = await prisma.saldoAFavorCliente.findFirstOrThrow({ where: { pagoOrigenId: pago!.id } })

    const antes = await f.enEmpresa(() => getCarteraSaldosRaw())
    expect(antes).toEqual([expect.objectContaining({ clienteId: f.cliente.id, monedaCodigo: 'USD', monto: 1500.5 })])

    await f.enEmpresa(() => eliminarSaldoAFavorTransaccional(saldo.id, 'usuario-test'))

    const saldoDb = await prisma.saldoAFavorCliente.findUniqueOrThrow({ where: { id: saldo.id } })
    const pagoDb = await prisma.pago.findUniqueOrThrow({ where: { id: pago!.id } })
    expect(saldoDb.eliminadoEn).not.toBeNull()
    expect(saldoDb.eliminadoPor).toBe('usuario-test')
    expect(pagoDb.eliminadoEn).not.toBeNull()
    expect(pagoDb.eliminadoPor).toBe('usuario-test')
    expect(await f.enEmpresa(() => getCarteraSaldosRaw())).toEqual([])

    // Ya eliminado → error claro.
    await expect(f.enEmpresa(() => eliminarSaldoAFavorTransaccional(saldo.id, 'usuario-test'))).rejects.toThrow(/ya fue eliminado/)
  })

  it('no elimina un saldo a favor ya aplicado (total o parcialmente)', async () => {
    const f = await fixtures()
    const pago = await f.anticipo(800, `PAG-${f.sufijo}-2`)
    const saldo = await prisma.saldoAFavorCliente.findFirstOrThrow({ where: { pagoOrigenId: pago!.id } })
    // Simula una aplicación parcial (la ruta real es aplicarSaldoAFavorTransaccional).
    await prisma.saldoAFavorCliente.update({ where: { id: saldo.id }, data: { montoDisponible: 300 } })

    await expect(f.enEmpresa(() => eliminarSaldoAFavorTransaccional(saldo.id, 'usuario-test'))).rejects.toThrow(/ya se aplicó/)
    const pagoDb = await prisma.pago.findUniqueOrThrow({ where: { id: pago!.id } })
    expect(pagoDb.eliminadoEn).toBeNull()
    // El disponible restante sigue contando como anticipo.
    expect(await f.enEmpresa(() => getCarteraSaldosRaw())).toEqual([expect.objectContaining({ monto: 300 })])
  })
})

import { describe, expect, it } from 'vitest'
import { resolverDatosPorPallet, type FilaDatosDespacho } from '../src/shared/datos-despacho-pallet.js'

const fila = (cambios: Partial<FilaDatosDespacho> = {}): FilaDatosDespacho => ({
  numeroPallet: 'PAL-1',
  numeroGuia: 'GD-100',
  emisorGuia: 'PROD - Productor Uno',
  termografo: 'TERM-1',
  temperatura: '1,5',
  ...cambios,
})

const entidades = [{ id: 7, codigo: 'PROD', descripcion: 'Productor Uno', razonSocial: 'Productor Uno SpA' }]
const resolver = (filas: FilaDatosDespacho[], mensaje = (_texto: string) => null) =>
  resolverDatosPorPallet(filas, entidades, () => false, mensaje)

describe('resolverDatosPorPallet', () => {
  it('consolida filas consistentes del pallet y acepta temperatura decimal con coma', () => {
    const resultado = resolver([fila(), fila()])

    expect(resultado.errores).toEqual([])
    expect(resultado.datosPorPallet).toEqual([{
      numeroPallet: 'PAL-1', numeroGuia: 'GD-100', emisorGuiaId: 7,
      guiaEmitidaPorAgrosan: undefined, termografo: 'TERM-1', temperatura: 1.5,
    }])
  })

  it.each([
    ['N° de Guía', { numeroGuia: 'GD-OTRA' }],
    ['Emisores de la Guía', { emisorGuia: 'OTRO' }],
    ['Termógrafos', { termografo: 'TERM-2' }],
    ['Temperaturas', { temperatura: '2' }],
  ])('rechaza %s distintos entre filas del mismo pallet', (etiqueta, cambios) => {
    const resultado = resolver([fila(), fila(cambios)])

    expect(resultado.datosPorPallet).toEqual([])
    expect(resultado.errores[0]).toContain(etiqueta)
  })

  it('usa el mensaje propio cuando el emisor no se encuentra', () => {
    const resultado = resolver([fila({ emisorGuia: 'AJENO' })], (texto) => `Emisor ajeno: ${texto}`)

    expect(resultado.datosPorPallet).toEqual([])
    expect(resultado.errores).toEqual(['Pallet "PAL-1": Emisor ajeno: AJENO'])
  })

  it.each(['50,01', '-50,01', 'NaN', 'abc'])('rechaza temperatura inválida o fuera de -50..50: %s', (temperatura) => {
    const resultado = resolver([fila({ temperatura })])

    expect(resultado.datosPorPallet).toEqual([])
    expect(resultado.errores).toEqual([
      `Pallet "PAL-1": la Temperatura "${temperatura}" no es un número válido entre -50 y 50 °C`,
    ])
  })
})

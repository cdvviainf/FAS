import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  confirmarDespacho: vi.fn(),
  getEmbarqueParaGuia: vi.fn(),
  obtenerConfigDespacho: vi.fn(),
}))

vi.mock('../src/modules/ventas/embarques/embarques.repository.js', () => ({
  confirmarDespacho: mocks.confirmarDespacho,
  getEmbarqueParaGuia: mocks.getEmbarqueParaGuia,
}))
vi.mock('../src/modules/config/empresas/despacho.js', () => ({ obtenerConfigDespacho: mocks.obtenerConfigDespacho }))

import { confirmarDespacho, emitirGuiaDespacho, firmarGuiaDespacho } from '../src/modules/ventas/embarques/embarques.service.js'

describe('Embarques según modo de despacho', () => {
  beforeEach(() => vi.clearAllMocks())

  it('RECEPCION confirma sin Packing List cuando el repositorio valida los pallets', async () => {
    mocks.obtenerConfigDespacho.mockResolvedValue({ modo: 'RECEPCION', obligatorios: ['NUMERO_GUIA'] })
    mocks.confirmarDespacho.mockResolvedValue({ id: 12, despachadoEn: new Date() })

    await expect(confirmarDespacho(12, 'qa')).resolves.toMatchObject({ id: 12 })
    expect(mocks.confirmarDespacho).toHaveBeenCalledWith(12, 'qa', { modo: 'RECEPCION', obligatorios: ['NUMERO_GUIA'] })
  })

  it('RECEPCION informa el pallet y dato obligatorio faltante', async () => {
    mocks.obtenerConfigDespacho.mockResolvedValue({ modo: 'RECEPCION', obligatorios: ['NUMERO_GUIA'] })
    mocks.confirmarDespacho.mockResolvedValue({ error: 'DATOS_DESPACHO_FALTANTES', faltantes: ['PAL-1: N° de Guía'] })

    await expect(confirmarDespacho(12, 'qa')).rejects.toMatchObject({
      message: expect.stringContaining('PAL-1: N° de Guía'),
    })
  })

  it('PACKING_LIST conserva el rechazo cuando no hay Packing List reconciliado', async () => {
    mocks.obtenerConfigDespacho.mockResolvedValue({ modo: 'PACKING_LIST', obligatorios: [] })
    mocks.confirmarDespacho.mockResolvedValue('SIN_PACKING_LIST')

    await expect(confirmarDespacho(12, 'qa')).rejects.toMatchObject({ message: expect.stringContaining('Packing List') })
  })

  it('RECEPCION bloquea emitir y firmar DTE 52 antes de consultar el Embarque', async () => {
    mocks.obtenerConfigDespacho.mockResolvedValue({ modo: 'RECEPCION', obligatorios: [] })
    const input = { indTraslado: 8 } as never

    await expect(emitirGuiaDespacho(12, input, 'qa')).rejects.toMatchObject({ message: expect.stringContaining('desactivada') })
    await expect(firmarGuiaDespacho(12, 'qa')).rejects.toMatchObject({ message: expect.stringContaining('desactivada') })
    expect(mocks.getEmbarqueParaGuia).not.toHaveBeenCalled()
  })
})

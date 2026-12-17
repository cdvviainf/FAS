import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findProformaMaterial, findProformaProductor } = vi.hoisted(() => ({
  findProformaMaterial: vi.fn(),
  findProformaProductor: vi.fn(),
}))

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    proformaMaterial: { findUnique: findProformaMaterial },
    proformaProductor: { findUnique: findProformaProductor },
  },
}))

import { getFechaProformaOrigen } from '../src/modules/ventas/cobranza/factura-nacional.repository.js'

describe('getFechaProformaOrigen (Factura Nacional)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('usa creadoEn de la Proforma de Materiales de origen', async () => {
    const creadoEn = new Date('2026-12-17T14:30:00.000Z')
    findProformaMaterial.mockResolvedValue({ creadoEn })

    await expect(getFechaProformaOrigen({ proformaMaterialId: 41, proformaProductorId: null })).resolves.toBe(creadoEn)
    expect(findProformaMaterial).toHaveBeenCalledWith({ where: { id: 41 }, select: { creadoEn: true } })
    expect(findProformaProductor).not.toHaveBeenCalled()
  })

  it('VENTA_NACIONAL sin proforma retorna null', async () => {
    await expect(getFechaProformaOrigen({ proformaMaterialId: null, proformaProductorId: null })).resolves.toBeNull()
    expect(findProformaMaterial).not.toHaveBeenCalled()
    expect(findProformaProductor).not.toHaveBeenCalled()
  })
})

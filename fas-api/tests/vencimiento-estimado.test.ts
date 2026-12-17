import { describe, expect, it } from 'vitest'
import { vencimientoEstimadoIso } from '../src/modules/documentos/resolvers/vencimiento-estimado.js'

describe('vencimientoEstimadoIso', () => {
  const fechaProforma = new Date('2026-12-17T18:45:00.000Z')

  it.each(['FACTURA', 'PROFORMA'])('%s usa la fecha de la proforma más el plazo', (referencia) => {
    expect(vencimientoEstimadoIso(referencia, 15, fechaProforma)).toBe('2027-01-01')
  })

  it('ZARPE no puede estimarse con la fecha de la proforma', () => {
    expect(vencimientoEstimadoIso('ZARPE', 15, fechaProforma)).toBeNull()
  })
})

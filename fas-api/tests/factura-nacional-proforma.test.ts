import { describe, expect, it } from 'vitest'
import {
  construirCuotasDesdeCondicion,
  type CondicionCuotaInput,
} from '../src/modules/ventas/cobranza/cobranza-estado.js'

describe('Referencia PROFORMA en Factura Nacional', () => {
  it('deja la cuota sin vencimiento porque PROFORMA solo aplica a exportación', () => {
    const condicion: CondicionCuotaInput[] = [
      {
        fechaReferencia: 'PROFORMA',
        plazoDias: 15,
        tipoValor: 'PORCENTAJE',
        porcentaje: 100,
        valorUnitario: null,
      },
    ]

    const cuotas = construirCuotasDesdeCondicion(condicion, 1000, 0, {
      FACTURA: new Date(Date.UTC(2026, 11, 17)),
      ZARPE: null,
      ARRIBO: null,
      ENVIO_DOCUMENTOS: null,
      PROFORMA: null,
    })

    expect(cuotas).toHaveLength(1)
    expect(cuotas[0]).toMatchObject({
      fechaReferencia: 'PROFORMA',
      plazoDias: 15,
      fechaVencimiento: null,
    })
  })
})

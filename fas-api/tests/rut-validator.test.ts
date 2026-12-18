import { describe, expect, it } from 'vitest'
import { normalizarRut } from '../src/shared/rut-validator.js'

describe('normalizarRut', () => {
  it.each([
    ['10.870.659-7', '10870659-7'],
    [' 10 870 659 - 7 ', '10870659-7'],
    ['12.345.678-k', '12345678-K'],
    ['0010870659-7', '10870659-7'],
    ['108706597', '10870659-7'],
  ])('normaliza %j como %s', (entrada, esperado) => {
    expect(normalizarRut(entrada)).toBe(esperado)
  })
})

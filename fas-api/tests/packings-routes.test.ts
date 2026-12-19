import { describe, expect, it, vi } from 'vitest'

const guardias = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  requireLevel: vi.fn((item: string, nivel: string) => ({ tipo: 'level', item, nivel })),
  requireAnyLevel: vi.fn((items: string[], nivel: string) => ({ tipo: 'any', items, nivel })),
}))

vi.mock('../src/plugins/auth-guard.js', () => guardias)
vi.mock('../src/modules/productores/packings/packings.controller.js', () => ({
  list: vi.fn(),
  replace: vi.fn(),
  add: vi.fn(),
}))

import { packingsRoutes } from '../src/modules/productores/packings/packings.routes.js'

describe('permisos de rutas de Packings del Productor', () => {
  it('caso 7: lectura acepta ficha, recepción o edición de stock; escritura exige TOTAL', async () => {
    const rutas = new Map<string, { preHandler: unknown[] }>()
    const app = {
      get: (url: string, opts: { preHandler: unknown[] }) => rutas.set(`GET ${url}`, opts),
      put: (url: string, opts: { preHandler: unknown[] }) => rutas.set(`PUT ${url}`, opts),
      post: (url: string, opts: { preHandler: unknown[] }) => rutas.set(`POST ${url}`, opts),
    }

    await packingsRoutes(app as never)

    expect(guardias.requireAnyLevel).toHaveBeenCalledWith(['PROD_FICHA', 'COMPRAS_RECEPCION', 'OPER_STOCK_EDICION'], 'LECTURA')
    expect(guardias.requireLevel).toHaveBeenCalledWith('PROD_FICHA', 'TOTAL')
    expect(guardias.requireAnyLevel).toHaveBeenCalledWith(['PROD_FICHA', 'COMPRAS_RECEPCION'], 'TOTAL')
    expect([...rutas.keys()]).toEqual([
      'GET /:entidadId/packings',
      'PUT /:entidadId/packings',
      'POST /:entidadId/packings',
    ])
    expect([...rutas.values()].every((r) => r.preHandler[0] === guardias.requireAuth)).toBe(true)
  })
})

import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { errorHandler, esRutaDeTerceros } from '../src/plugins/error-handler.js'

// Errores 500: las rutas que consumen terceros (Asistente, OAuth, API Externa)
// no exponen el bloque `debug`; fas-web lo conserva (2026-12-16).

async function app() {
  const a = Fastify({ logger: false })
  await errorHandler(a)
  for (const r of ['/api/asistente/manifiesto', '/api/oauth/jwks', '/api/externo/x', '/api/config/x', '/api/asistentes/x']) {
    a.get(r, async () => {
      throw new Error('detalle interno secreto')
    })
  }
  return a
}

describe('error-handler: debug solo fuera de las rutas de terceros', () => {
  it('omite debug en /api/asistente, /api/oauth y /api/externo (con reqId)', async () => {
    const a = await app()
    for (const url of ['/api/asistente/manifiesto', '/api/oauth/jwks?x=1', '/api/externo/x']) {
      const r = await a.inject({ method: 'GET', url })
      expect(r.statusCode).toBe(500)
      const body = r.json()
      expect(body.error).toEqual({ code: 'INTERNAL_ERROR', message: 'Error interno del servidor', reqId: expect.any(String) })
      expect(r.body).not.toContain('detalle interno')
    }
  })

  it('mantiene debug en el resto de la API (fas-web)', async () => {
    const a = await app()
    for (const url of ['/api/config/x', '/api/asistentes/x']) {
      const r = await a.inject({ method: 'GET', url })
      expect(r.json().error.debug).toMatchObject({ mensaje: expect.stringContaining('detalle interno') })
    }
  })

  it('esRutaDeTerceros respeta los límites del prefijo', () => {
    expect(esRutaDeTerceros('/api/asistente')).toBe(true)
    expect(esRutaDeTerceros('/api/oauth/token?a=b')).toBe(true)
    expect(esRutaDeTerceros('/api/asistentes')).toBe(false)
    expect(esRutaDeTerceros('/api/externos/x')).toBe(false)
  })
})

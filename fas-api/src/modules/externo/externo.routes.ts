import type { FastifyInstance } from 'fastify'
import { authExternoRoutes } from './auth/auth-externo.routes.js'
import { maestrosExternoRoutes } from './maestros/maestros-externo.routes.js'
import { cierresExternoRoutes } from './cierres/cierres-externo.routes.js'

// API Externa (Docs/api-externa.md): rutas para sistemas de terceros,
// autenticadas por token de cliente API y publicadas en OpenAPI (/docs) con el
// tag "API Externa". Los schemas JSON de cada ruta son solo documentación: Zod
// valida en el controller (CLAUDE.md §12.1), por eso dentro de este plugin
// (encapsulado) los compilers de Fastify no validan ni serializan.
export async function externoApiRoutes(app: FastifyInstance) {
  app.setValidatorCompiler(() => (data) => ({ value: data }))
  app.setSerializerCompiler(() => (data) => JSON.stringify(data))
  // POST /auth/token acepta form-urlencoded (estándar OAuth2; lo usa Swagger UI).
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)))
  })
  await app.register(authExternoRoutes)
  await app.register(maestrosExternoRoutes)
  await app.register(cierresExternoRoutes)
}

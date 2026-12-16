import type { FastifyInstance } from 'fastify'
import { requireAuth } from '../../plugins/auth-guard.js'
import { BusinessError } from '../../shared/errors.js'
import * as ctrl from './oauth.controller.js'

// Proveedor OAuth 2.0 mínimo para el Asistente OpsRelay
// (Docs/carga-asistida/fas-integracion.md §9.3, decisión D10 = implementación
// propia, 2026-12-16). Prefijo /api/oauth.
//
// - GET/POST /autorizar: los llama la página /oauth/autorizar de fas-web (que es
//   la URL de autorización pública: la sesión de FAS vive en el dominio de
//   fas-web). Exigen sesión de FAS.
// - POST /token: authorization_code + PKCE y refresh_token, form-urlencoded con
//   el cliente en el cuerpo (client_secret_post). Público.
// - GET /jwks: clave pública de los access tokens. Público.
export async function oauthRoutes(app: FastifyInstance) {
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)))
  })

  // El proxy de Coolify no se declara confiable (trustProxy): la IP sería la
  // del proxy, así que el límite del endpoint de token va por client_id.
  await app.register(import('@fastify/rate-limit'), {
    global: false,
    hook: 'preHandler',
    errorResponseBuilder: () => new BusinessError('DEMASIADOS_INTENTOS', 'Demasiadas solicitudes; intente en un minuto.', 429),
  })

  app.get('/autorizar', { preHandler: [requireAuth] }, ctrl.prepararAutorizacion)
  app.post('/autorizar', { preHandler: [requireAuth] }, ctrl.autorizar)
  app.post(
    '/token',
    {
      config: {
        rateLimit: {
          max: 300,
          timeWindow: '1 minute',
          keyGenerator: (req) => `oauth-token:${String((req.body as { client_id?: unknown } | undefined)?.client_id ?? '')}:${req.ip}`,
        },
      },
    },
    ctrl.token,
  )
  app.get('/jwks', ctrl.jwks)
}

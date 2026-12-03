import type { FastifyInstance } from 'fastify'
import { env } from '../config/env.js'
import { TAG_API_EXTERNA } from '../modules/externo/externo.openapi.js'

// Documentación OpenAPI (Docs/api-externa.md §5). Solo se publican las rutas
// con tag (hoy: API Externa); la API interna de fas-web no se documenta aquí.
// Swagger UI en /docs, especificación en /docs/json y /docs/yaml.
export async function swaggerPlugin(app: FastifyInstance) {
  const baseUrl = env.API_BASE_URL ?? env.BETTER_AUTH_URL
  await app.register(import('@fastify/swagger'), {
    hideUntagged: true,
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'FAS — API Externa',
        description: [
          'API de integración del Sistema de Gestión Integral Frutera Agrosan (FAS) para sistemas de terceros.',
          '',
          '**Autenticación (OAuth2 client credentials):** cada cliente tiene un usuario (`client_id`) y una contraseña ',
          '(`client_secret`) que entrega el administrador de FAS. Con ellos se pide un token en `POST /api/externo/auth/token` ',
          'y se envía en cada llamada como `Authorization: Bearer <access_token>`. En esta página: botón **Authorize**.',
          '',
          '**Permisos por cliente:** cada cliente tiene habilitados solo algunos endpoints y, para los maestros, solo algunos ',
          'mantenedores. Lo no habilitado responde `403`. Los datos quedan acotados a la empresa del cliente.',
          '',
          '**Convenciones:** JSON; fechas `YYYY-MM-DD`; montos como string decimal; paginación `?page&limit` → ',
          '`{ data, meta: { total, page, limit, totalPages } }`; errores `{ error: { code, message, details? } }`.',
          '',
          '**Flujo típico:** 1) obtener token; 2) leer maestros (`GET /api/externo/maestros/{maestro}`) y guardar sus `id`; ',
          '3) enviar cierres (`PUT /api/externo/cierres/{codigoExterno}`) con esos `id` y el encabezado `X-Temporada-Id`.',
        ].join('\n'),
        version: '1.0.0',
      },
      servers: [{ url: baseUrl }],
      tags: [{ name: TAG_API_EXTERNA, description: 'Integración de sistemas de terceros' }],
      components: {
        securitySchemes: {
          clienteApi: {
            type: 'oauth2',
            description: 'Usuario (client_id) y contraseña (client_secret) del cliente API.',
            flows: {
              clientCredentials: { tokenUrl: `${baseUrl}/api/externo/auth/token`, scopes: {} },
            },
          },
        },
      },
      security: [{ clienteApi: [] }],
    },
  })

  await app.register(import('@fastify/swagger-ui'), {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  })
}

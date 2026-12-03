import type { FastifyInstance } from 'fastify'
import { TAG_API_EXTERNA, jsonSchema, errorResponseSchema } from '../externo.openapi.js'
import { tokenBodySchema, tokenResponseSchema } from './auth-externo.schema.js'
import * as ctrl from './auth-externo.controller.js'

export async function authExternoRoutes(app: FastifyInstance) {
  app.post('/auth/token', {
    schema: {
      tags: [TAG_API_EXTERNA],
      summary: 'Obtener token de acceso',
      description:
        'OAuth2 *client credentials*. Envía el usuario (`client_id`) y la contraseña (`client_secret`) del cliente API ' +
        '(en el body JSON / form-urlencoded, o en `Authorization: Basic`) y recibe un `access_token` válido por `expires_in` segundos. ' +
        'Úsalo en cada llamada como `Authorization: Bearer <access_token>`; pide uno nuevo al expirar.',
      security: [],
      body: jsonSchema(tokenBodySchema),
      response: {
        200: { description: 'Token emitido', ...jsonSchema(tokenResponseSchema, 'output') },
        401: { description: 'Credenciales inválidas, cliente inactivo/revocado/expirado', ...jsonSchema(errorResponseSchema, 'output') },
        422: { description: 'Datos inválidos', ...jsonSchema(errorResponseSchema, 'output') },
      },
    },
  }, ctrl.token)
}

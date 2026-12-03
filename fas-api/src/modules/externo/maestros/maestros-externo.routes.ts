import type { FastifyInstance } from 'fastify'
import { requireClienteApi } from '../../../plugins/auth-guard.js'
import { TAG_API_EXTERNA, errorResponseSchema, jsonSchema, respuestasError } from '../externo.openapi.js'
import { maestroListResponseSchema, maestroParamsSchema, maestroQuerySchema } from './maestros-externo.schema.js'
import * as ctrl from './maestros-externo.controller.js'

export async function maestrosExternoRoutes(app: FastifyInstance) {
  app.get('/maestros/:maestro', {
    preHandler: [requireClienteApi('MAESTROS_GET')],
    schema: {
      tags: [TAG_API_EXTERNA],
      summary: 'Listar un maestro',
      description:
        'Registros vigentes del maestro, de la empresa de la API key, ordenados por código. ' +
        'Los `id` devueltos son los que se usan en `PUT /api/externo/cierres/{codigoExterno}`. ' +
        'Requiere que el cliente API tenga habilitado el endpoint `MAESTROS_GET` y ese mantenedor (403 si no).',
      params: jsonSchema(maestroParamsSchema),
      querystring: jsonSchema(maestroQuerySchema),
      response: {
        200: { description: 'Página de registros', ...jsonSchema(maestroListResponseSchema, 'output') },
        ...respuestasError,
        403: { description: 'Endpoint o mantenedor no habilitado para el cliente API', ...jsonSchema(errorResponseSchema, 'output') },
        404: { description: 'Maestro inexistente', ...jsonSchema(errorResponseSchema, 'output') },
      },
    },
  }, ctrl.listar)
}

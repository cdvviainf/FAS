import type { FastifyInstance } from 'fastify'
import { requireClienteApi } from '../../../plugins/auth-guard.js'
import { TAG_API_EXTERNA, errorResponseSchema, jsonSchema, respuestasError } from '../externo.openapi.js'
import { cierreExternoBodySchema, cierreExternoParamsSchema, cierreExternoResponseSchema } from './cierres-externo.schema.js'
import * as ctrl from './cierres-externo.controller.js'

export async function cierresExternoRoutes(app: FastifyInstance) {
  const respuestaOk = jsonSchema(cierreExternoResponseSchema, 'output')
  app.put('/cierres/:codigoExterno', {
    preHandler: [requireClienteApi('CIERRES_PUT')],
    schema: {
      tags: [TAG_API_EXTERNA],
      summary: 'Crear o reemplazar un Cierre Comercial',
      description: [
        'Crea el Cierre Comercial identificado por `codigoExterno` o, si ya existe, **reemplaza completos** su cabecera y sus líneas. Idempotente.',
        '',
        '- Encabezado `X-Temporada-Id` **obligatorio al crear** (ids en `GET /api/externo/maestros/temporadas`). En un reemplazo, si se envía, debe coincidir con la temporada del Cierre.',
        '- Todas las referencias son `id` de `GET /api/externo/maestros/{maestro}`.',
        '- Se aplican las mismas validaciones que en FAS (variedad/categoría/calibres de la especie, etiqueta permitida para el embalaje, notify/consignatario asociados al cliente, etc.).',
        '- **409** si el Cierre está cerrado (R-EXT-1), tiene Embarque (R-EXT-2) o tiene líneas tomadas por Órdenes de Compra (R-EXT-3).',
        '- Requiere que el cliente API tenga habilitado el endpoint `CIERRES_PUT`. Cada cliente solo ve y reemplaza sus propios cierres: el mismo `codigoExterno` en dos clientes son Cierres distintos.',
      ].join('\n'),
      params: jsonSchema(cierreExternoParamsSchema),
      headers: {
        type: 'object',
        properties: {
          'x-temporada-id': { type: 'integer', description: 'Temporada del Cierre (obligatoria al crear)' },
        },
      },
      body: jsonSchema(cierreExternoBodySchema),
      response: {
        200: { description: 'Cierre reemplazado', ...respuestaOk },
        201: { description: 'Cierre creado', ...respuestaOk },
        ...respuestasError,
        409: { description: 'Cierre bloqueado (R-EXT-1/2/3)', ...jsonSchema(errorResponseSchema, 'output') },
      },
    },
  }, ctrl.guardar)
}

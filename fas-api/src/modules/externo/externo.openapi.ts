import { z } from 'zod'

// API Externa (Docs/api-externa.md §5): los JSON Schema de OpenAPI se generan
// desde los mismos schemas Zod que validan el request. Son SOLO documentación:
// en el plugin externo los compilers de Fastify son pass-through (Zod es el
// único validador, CLAUDE.md §12.1).
export const TAG_API_EXTERNA = 'API Externa'

export function jsonSchema(schema: z.ZodType, io: 'input' | 'output' = 'input'): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'openapi-3.0', io, unrepresentable: 'any' }) as Record<string, unknown>
}

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string().describe('Código de error: UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, VALIDATION_ERROR…'),
    message: z.string(),
    details: z.unknown().optional(),
  }),
})

const errorJson = jsonSchema(errorResponseSchema, 'output')

export const respuestasError = {
  401: { description: 'API key inválida, revocada o ausente', ...errorJson },
  403: { description: 'El usuario técnico de la key no tiene el permiso requerido', ...errorJson },
  422: { description: 'Datos inválidos (validación de formato o de negocio)', ...errorJson },
}

export const paginacionMetaSchema = z.object({
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
  totalPages: z.number().int(),
})

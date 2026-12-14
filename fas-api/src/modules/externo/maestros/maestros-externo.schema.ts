import { z } from 'zod'
import { paginacionMetaSchema } from '../externo.openapi.js'

export { MAESTROS_EXTERNOS, type MaestroExterno } from '../externo.catalogo.js'
import { MAESTROS_EXTERNOS } from '../externo.catalogo.js'

export const maestroParamsSchema = z.object({
  maestro: z.enum(MAESTROS_EXTERNOS).describe('Maestro a consultar'),
})

export const maestroQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(1000).default(100),
  especieId: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .describe('Filtra por especie (solo grupos-variedad, variedades, categorias, calibres, embalajes)'),
  codigo: z.string().trim().min(1).max(50).optional().describe('Búsqueda exacta por código'),
})

export const maestroItemSchema = z
  .object({
    id: z.number().int().describe('Identificador a usar en el PUT de cierres'),
    codigo: z.string(),
    descripcion: z.string(),
    descripcionExtranjera: z.string().nullable().optional(),
    especieId: z.number().int().nullable().optional().describe('grupos-variedad, variedades, categorias, calibres, embalajes'),
    grupoVariedadId: z.number().int().optional().describe('variedades'),
    orden: z.number().int().optional().describe('categorias, calibres, notas-calidad, notas-condicion'),
    etiquetaIds: z.array(z.number().int()).optional().describe('embalajes: etiquetas permitidas para el artículo'),
    codigosEquivalentes: z
      .array(z.string())
      .optional()
      .describe('especies, variedades, categorias, calibres, embalajes: códigos alternativos vigentes (cliente/proveedor) del registro; [] si no hay'),
    cajasPorPallet: z
      .array(z.number().int())
      .optional()
      .describe('embalajes: cantidades distintas de cajas por pallet vigentes del artículo (todos los tipos de pallet), ascendente; [] si no hay'),
    razonSocial: z.string().optional().describe('clientes, consignatarios, notifies, exportadores'),
    identificador: z.string().nullable().optional().describe('RUT / identificador tributario (entidades)'),
    paisId: z.number().int().optional().describe('puertos'),
    tipoEmbarqueId: z.number().int().optional().describe('puertos'),
    fechaInicio: z.string().optional().describe('temporadas (YYYY-MM-DD)'),
    fechaTermino: z.string().optional().describe('temporadas (YYYY-MM-DD)'),
    predeterminada: z.boolean().optional().describe('temporadas'),
  })
  .describe('Registro de maestro. Campos comunes: id, codigo, descripcion; el resto según el maestro.')

export const maestroListResponseSchema = z.object({
  data: z.array(maestroItemSchema),
  meta: paginacionMetaSchema,
})

export type MaestroQuery = z.infer<typeof maestroQuerySchema>

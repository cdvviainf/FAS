import { z } from 'zod'

// Plantas habituales del Productor (D14, carga-asistida/fas-integracion.md §4.2).
export const plantasParamsSchema = z.object({
  entidadId: z.coerce.number().int().positive(),
})

export const plantasReemplazarSchema = z.object({
  plantaIds: z.array(z.number().int().positive()).max(200),
})

export const plantaAgregarSchema = z.object({
  plantaId: z.number().int().positive(),
})

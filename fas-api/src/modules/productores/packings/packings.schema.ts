import { z } from 'zod'

// Packings del Productor (2026-12-17, "tal como Plantas").
export const packingsParamsSchema = z.object({
  entidadId: z.coerce.number().int().positive(),
})

export const packingsReemplazarSchema = z.object({
  packingIds: z.array(z.number().int().positive()).max(200),
})

export const packingAgregarSchema = z.object({
  packingId: z.number().int().positive(),
})

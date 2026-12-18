import type { z } from 'zod'
import type { packingsReemplazarSchema, packingAgregarSchema } from './packings.schema.js'

export type PackingsReemplazarInput = z.infer<typeof packingsReemplazarSchema>
export type PackingAgregarInput = z.infer<typeof packingAgregarSchema>

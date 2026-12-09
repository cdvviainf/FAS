import type { z } from 'zod'
import type { plantasReemplazarSchema, plantaAgregarSchema } from './plantas.schema.js'

export type PlantasReemplazarInput = z.infer<typeof plantasReemplazarSchema>
export type PlantaAgregarInput = z.infer<typeof plantaAgregarSchema>

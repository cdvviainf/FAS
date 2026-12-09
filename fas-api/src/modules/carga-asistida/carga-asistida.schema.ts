import { z } from 'zod'

export const sesionCrearSchema = z.object({
  recepcionId: z.number().int().positive(),
})

export const sesionParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const sesionesListQuerySchema = z.object({
  recepcionId: z.coerce.number().int().positive(),
})

export const aprendizajeListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  campo: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).optional(),
})

export const aprendizajeParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const aprendizajeEstadoSchema = z.object({
  activo: z.boolean(),
})

const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha en formato AAAA-MM-DD')
export const usoQuerySchema = z.object({
  desde: fechaYmd.optional(),
  hasta: fechaYmd.optional(),
})

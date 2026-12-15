import { z } from 'zod'

const movimientoDetalleSchema = z.object({
  articuloId: z.number().int().positive(),
  cantidad: z.number().positive('La cantidad debe ser mayor a 0'),
  precioUnitario: z.number().min(0).optional().nullable(),
})

export const movimientoCreateSchema = z.object({
  tipoMovimientoId: z.number().int().positive('El tipo de movimiento es requerido'),
  fechaMovimiento: z.string().datetime({ offset: true }).or(z.string().date()),
})

export const movimientoUpdateSchema = z.object({
  entidadId: z.number().int().positive().optional().nullable(),
  ordenCompraMaterialId: z.number().int().positive().optional().nullable(),
  fechaMovimiento: z.string().datetime({ offset: true }).or(z.string().date()).optional(),
  bodegaOrigenId: z.number().int().positive().optional().nullable(),
  bodegaDestinoId: z.number().int().positive().optional().nullable(),
  guiaReferencia: z.string().max(100).trim().optional().nullable(),
  observacion: z.string().max(1000).trim().optional().nullable(),
  transporteEntidadId: z.number().int().positive().optional().nullable(),
  choferRut: z.string().max(20).trim().optional().nullable(),
  choferNombre: z.string().max(150).trim().optional().nullable(),
  placaCamion: z.string().max(20).trim().optional().nullable(),
  placaRemolque: z.string().max(20).trim().optional().nullable(),
  // Solo fecha 'AAAA-MM-DD' (2026-12-01, FAS-MAT-R22-001): se persiste a las
  // 00:00 UTC y se muestra con el corte AAAA-MM-DD (mismo criterio que las
  // fechas puras del resto del sistema). No se acepta hora.
  horaSalida: z.string().date('Fecha de salida inválida (AAAA-MM-DD)').optional().nullable(),
  horaEstimadaLlegada: z.string().date('Fecha estimada de llegada inválida (AAAA-MM-DD)').optional().nullable(),
})

// Cabecera editable con el movimiento CONFIRMADO (2026-12-15): solo fecha,
// guía de referencia y observación — no afectan saldos (el PMP ya se aplicó al
// confirmar); la fecha reordena el Kardex.
export const movimientoCabeceraConfirmadoSchema = z.object({
  // Mismo formato que el PATCH de Borrador (ISO con offset o AAAA-MM-DD).
  fechaMovimiento: z.string().datetime({ offset: true }).or(z.string().date()).optional(),
  guiaReferencia: z.string().max(100).trim().optional().nullable(),
  observacion: z.string().max(1000).trim().optional().nullable(),
})

export const movimientoDetalleLoteSchema = z.object({
  lineas: z.array(movimientoDetalleSchema).min(1, 'Selecciona al menos un artículo').max(500),
})

export const ocRecepcionListQuerySchema = z.object({
  entidadId: z.coerce.number().int().positive().optional(),
})

export const movimientoDetalleCreateSchema = movimientoDetalleSchema
export const movimientoDetalleUpdateSchema = movimientoDetalleSchema

export const movimientoParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const movimientoDetalleParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  detalleId: z.coerce.number().int().positive(),
})

export const movimientoListQuerySchema = z.object({
  tipoMovimientoId: z.coerce.number().int().positive().optional(),
  estado: z.enum(['BORRADOR', 'CONFIRMADO']).optional(),
  fechaDesde: z.string().date().optional(),
  fechaHasta: z.string().date().optional(),
  bodegaId: z.coerce.number().int().positive().optional(),
  elegibleProforma: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(20),
})

export type MovimientoCreateBody = z.infer<typeof movimientoCreateSchema>
export type MovimientoUpdateBody = z.infer<typeof movimientoUpdateSchema>
export type MovimientoDetalleBody = z.infer<typeof movimientoDetalleCreateSchema>

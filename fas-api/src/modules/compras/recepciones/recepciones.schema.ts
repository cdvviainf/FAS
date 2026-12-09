import { z } from 'zod'
import { parseFechaIso } from '../../../shared/fecha-chile.js'

// Fecha de la Recepción (D1, 2026-12-08): 'YYYY-MM-DD', calendario real.
const fechaRecepcionSchema = z
  .string()
  .refine((v) => parseFechaIso(v) !== null, 'Fecha de recepción inválida (use AAAA-MM-DD)')
  .transform((v) => parseFechaIso(v)!)

export const recepcionCreateSchema = z
  .object({
    ordenCompraId: z.number().int().positive().optional().nullable(),
    // Sin OC, el origen es siempre PROCESO (2026-10-01: se eliminó CONSIGNACION).
    // Con OC el origen es COMPRA, sin importar este campo.
    esProceso: z.boolean().optional(),
    // Instructivos de Embalaje seleccionados para esta Recepción (2026-09-01)
    // — solo tiene sentido en modo PROCESO. La comparación de características
    // contra su detalle es una advertencia aceptable/rechazable, no un
    // bloqueo (2026-09-02, ver recepciones.motor.ts).
    instructivoIds: z.array(z.number().int().positive()).optional(),
    plantaId: z.number().int().positive('La planta es requerida'),
    direccionPlantaId: z.number().int().positive('La dirección de la planta es requerida'),
    templateCargaId: z.number().int().positive().optional().nullable(),
    observaciones: z.string().max(2000).trim().optional().nullable(),
    // Default: hoy en Chile (lo fija el service).
    fechaRecepcion: fechaRecepcionSchema.optional(),
    // Temporada (2026-11-16): no viaja en el body — con OC, la de la OC; de
    // Proceso, la del selector superior. Pallets/Stock la copian.
  })
  .refine((data) => !(data.ordenCompraId != null && data.esProceso), {
    message: 'Una Recepción con Orden de Compra no puede marcarse como Proceso',
    path: ['esProceso'],
  })
  // Toda Recepción debe tener Orden de Compra o ser de Proceso (ya no existe
  // Consignación / carga libre sin OC).
  .refine((data) => data.ordenCompraId != null || data.esProceso, {
    message: 'Una Recepción debe tener una Orden de Compra o ser de Proceso',
    path: ['ordenCompraId'],
  })
  .refine((data) => !data.esProceso || (data.instructivoIds && data.instructivoIds.length > 0), {
    message: 'Debes seleccionar al menos un Instructivo de Embalaje para una Recepción de Proceso',
    path: ['instructivoIds'],
  })
  .refine((data) => data.esProceso || !data.instructivoIds || data.instructivoIds.length === 0, {
    message: 'Solo una Recepción de Proceso puede tener Instructivos de Embalaje asociados',
    path: ['instructivoIds'],
  })

export const recepcionUpdateSchema = z.object({
  plantaId: z.number().int().positive().optional(),
  direccionPlantaId: z.number().int().positive().optional(),
  templateCargaId: z.number().int().positive().optional().nullable(),
  observaciones: z.string().max(2000).trim().optional().nullable(),
  fechaRecepcion: fechaRecepcionSchema.optional(),
})

// Opciones de planta para la cabecera (D14, carga-asistida/fas-integracion.md
// §5.2 paso 4): según la OC o los Instructivos elegidos.
export const opcionesPlantaQuerySchema = z
  .object({
    ordenCompraId: z.coerce.number().int().positive().optional(),
    // Lista separada por coma: ?instructivoIds=1,2,3
    instructivoIds: z
      .string()
      .regex(/^\d+(,\d+)*$/, 'instructivoIds: lista de ids separados por coma')
      .transform((v) => [...new Set(v.split(',').map(Number))])
      .optional(),
  })
  .refine((q) => q.ordenCompraId != null || (q.instructivoIds?.length ?? 0) > 0, {
    message: 'Indique la Orden de Compra o los Instructivos',
  })

export const recepcionParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const recepcionAdjuntoParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  adjuntoId: z.coerce.number().int().positive(),
})

export const recepcionListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  plantaId: z.coerce.number().int().positive().optional(),
  origen: z.enum(['COMPRA', 'PROCESO']).optional(),
  estado: z.enum(['CARGADA', 'VALIDADA', 'RECHAZADA']).optional(),
  temporadaId: z.coerce.number().int().positive().optional(),
  // Filtro por especie del listado (2026-12-09).
  especieId: z.coerce.number().int().positive().optional(),
  // Buscador estándar (2026-12-09): N° del documento + entidad asociada por código/nombre.
  q: z.string().trim().min(1).max(200).optional(),
})

// Descarga del formato base guiado por la OC (2026-10-14): template + OC +
// cantidad de filas a pre-generar.
export const formatoBaseOcQuerySchema = z.object({
  templateCargaId: z.coerce.number().int().positive(),
  ordenCompraId: z.coerce.number().int().positive(),
  filas: z.coerce.number().int().min(1).max(10000).default(1),
  // Planta de la Recepción (2026-10-14): si también es PACKING, precarga su CSP.
  plantaId: z.coerce.number().int().positive().optional(),
})

export type RecepcionCreateBody = z.infer<typeof recepcionCreateSchema>
export type RecepcionUpdateBody = z.infer<typeof recepcionUpdateSchema>

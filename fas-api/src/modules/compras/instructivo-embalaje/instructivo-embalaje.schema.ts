import { z } from 'zod'
import { parCalidadSchema } from '../../../shared/calidades-permitidas.js'

const instructivoEmbalajeDetalleSchema = z.object({
  articuloId: z.number().int().positive('El artículo de embalaje es requerido'),
  // Mercado a nivel de línea (2026-10-14, supersede grupoMercadoId).
  mercadoId: z.number().int().positive('El mercado es requerido'),
  especieId: z.number().int().positive('La especie es requerida'),
  variedadId: z.number().int().positive('La variedad es requerida'),
  variedadRotuladaId: z.number().int().positive().optional().nullable(),
  categoriaId: z.number().int().positive('La categoría es requerida'),
  calibreIds: z.array(z.number().int().positive()).min(1, 'Selecciona al menos un calibre'),
  // Requerido (2026-10-13): la cantidad de cajas por pallet sale del mantenedor
  // CajasPorPallet (embalaje + tipo de pallet); sin tipo de pallet no hay cifra.
  tipoPalletId: z.number().int().positive('El tipo de pallet es requerido'),
  alturaId: z.number().int().positive('La altura de pallet es requerida'),
  // Marca (Etiqueta) editable por línea (2026-10-05).
  etiquetaId: z.number().int().positive().optional().nullable(),
  cantidadPallets: z.number().int().positive('La cantidad de pallets debe ser mayor a 0'),
  cajasPorPallet: z.number().int().positive('Las cajas por pallet deben ser mayor a 0'),
  cajas: z.number().int().positive('Las cajas deben ser mayor a 0'),
  observaciones: z.string().max(5000).trim().optional().nullable(),
})

export const instructivoEmbalajeCreateSchema = z.object({
  entidadProductorId: z.number().int().positive('El productor es requerido'),
  // Exportador (2026-10-05) — Entidad tipo EXPORTADORA, opcional.
  exportadorId: z.number().int().positive().optional().nullable(),
  fechaInicioPrograma: z.coerce.date({ message: 'La fecha de inicio de programa es requerida' }),
  // Temporada (2026-11-16): NO viaja en el body — la fija el selector superior
  // (cabecera X-Temporada-Id) al crear y no se cambia después.
  observaciones: z.string().max(5000).trim().optional().nullable(),
  // Calidades permitidas = pares (NotaCalidad, NotaCondicion).
  calidadesPermitidas: z.array(parCalidadSchema).optional(),
  detalle: z.array(instructivoEmbalajeDetalleSchema).min(1, 'El instructivo debe tener al menos una línea'),
})

// El Instructivo no tiene estado propio (compras.md §4.1) — el PATCH acepta
// reemplazar el encabezado y/o el detalle completo en cualquier momento.
// Debe traer al menos un campo: un body vacío no representa ningún cambio.
export const instructivoEmbalajeUpdateSchema = z
  .object({
    entidadProductorId: z.number().int().positive('El productor es requerido').optional(),
    exportadorId: z.number().int().positive().optional().nullable(),
    fechaInicioPrograma: z.coerce.date().optional(),
    observaciones: z.string().max(5000).trim().optional().nullable(),
    calidadesPermitidas: z.array(parCalidadSchema).optional(),
    detalle: z.array(instructivoEmbalajeDetalleSchema).min(1, 'El instructivo debe tener al menos una línea').optional(),
  })
  .refine(
    (data) =>
      data.entidadProductorId !== undefined ||
      data.exportadorId !== undefined ||
      data.fechaInicioPrograma !== undefined ||
      data.observaciones !== undefined ||
      data.calidadesPermitidas !== undefined ||
      data.detalle !== undefined,
    { message: 'Debe incluir al menos un campo a actualizar' },
  )

export const instructivoEmbalajeParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const instructivoEmbalajeListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  entidadProductorId: z.coerce.number().int().positive().optional(),
  temporadaId: z.coerce.number().int().positive().optional(),
  // 2026-11-30: true = excluir los vinculados a una Orden de Compra (selector
  // de la Recepción de Proceso). Enum explícito: z.coerce.boolean('false') = true.
  sinOrdenCompra: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  // Filtro por especie del listado (2026-12-09).
  especieId: z.coerce.number().int().positive().optional(),
  // Buscador estándar (2026-12-09): N° del documento + entidad asociada por código/nombre.
  q: z.string().trim().min(1).max(200).optional(),
})

export type InstructivoEmbalajeCreateBody = z.infer<typeof instructivoEmbalajeCreateSchema>
export type InstructivoEmbalajeUpdateBody = z.infer<typeof instructivoEmbalajeUpdateSchema>

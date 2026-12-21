import { z } from 'zod'

export const palletUpdateSchema = z.object({
  notaCalidadId: z.number().int().positive().nullable().optional(),
  notaCondicionId: z.number().int().positive().nullable().optional(),
  completo: z.boolean().optional(),
})

// Asignación masiva (2026-12-14): una Nota de Calidad y/o Condición a todos los
// pallets filtrados en Calificación de Pallets. undefined = no tocar esa nota;
// null = quitarla. Debe venir al menos una de las dos.
export const palletsNotasMasivasSchema = z
  .object({
    palletIds: z
      .array(z.number().int().positive())
      .min(1, 'No hay pallets para actualizar')
      .max(5000, 'Demasiados pallets en una sola asignación (máx. 5000)')
      .refine((ids) => new Set(ids).size === ids.length, { message: 'Hay pallets repetidos' }),
    notaCalidadId: z.number().int().positive().nullable().optional(),
    notaCondicionId: z.number().int().positive().nullable().optional(),
  })
  .refine((b) => b.notaCalidadId !== undefined || b.notaCondicionId !== undefined, {
    message: 'Indica la Nota de Calidad y/o la Nota de Condición a asignar',
  })

export type PalletsNotasMasivasBody = z.infer<typeof palletsNotasMasivasSchema>

export const palletParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

// Edición de Stock (2026-09-28, permiso OPER_STOCK_EDICION): editar las
// características del lote (pallet + sus líneas: cambiar, agregar, eliminar).
// Solo pallets libres (no reservados ni despachados).
const loteLineaSchema = z.object({
  id: z.number().int().positive().optional(), // existente; ausente = línea nueva
  especieId: z.number().int().positive(),
  variedadId: z.number().int().positive(),
  categoriaId: z.number().int().positive(),
  articuloId: z.number().int().positive(),
  calibreId: z.number().int().positive(),
  cajas: z.number().int().positive(),
  fechaEmbalaje: z.coerce.date().nullable().optional(),
  etiquetaId: z.number().int().positive().nullable().optional(),
  packingId: z.number().int().positive().nullable().optional(),
  // CSG = Predio del productor (2026-11-19): elegible en la edición.
  predioId: z.number().int().positive().nullable().optional(),
})

export const loteEditarSchema = z.object({
  // Folio del pallet (N° de Pallet, 2026-11-19): editable desde Edición de Stock.
  numeroPallet: z.string().trim().min(1, 'El folio es obligatorio').max(50, 'El folio admite hasta 50 caracteres').optional(),
  productorId: z.number().int().positive().optional(),
  notaCalidadId: z.number().int().positive().nullable().optional(),
  notaCondicionId: z.number().int().positive().nullable().optional(),
  completo: z.boolean().optional(),
  // Datos de despacho por pallet (2026-12-20, empresas.md "Fase 2"): null = borrar.
  numeroGuiaDespacho: z.string().trim().max(50).nullable().optional(),
  emisorGuiaId: z.number().int().positive().nullable().optional(),
  termografo: z.string().trim().max(100).nullable().optional(),
  temperatura: z.number().min(-50, 'La temperatura debe estar entre -50 y 50 °C').max(50, 'La temperatura debe estar entre -50 y 50 °C').nullable().optional(),
  lineas: z.array(loteLineaSchema).min(1, 'El lote debe tener al menos una línea'),
})

export type PalletUpdateBody = z.infer<typeof palletUpdateSchema>
export type LoteEditarBody = z.infer<typeof loteEditarSchema>

// Listado de Stock / Pallets (2026-11-06): filtro opcional por temporada,
// heredada de la Recepción del pallet.
export const stockListQuerySchema = z.object({
  temporadaId: z.coerce.number().int().positive().optional(),
})

export const productorParamsSchema = z.object({
  productorId: z.coerce.number().int().positive(),
})

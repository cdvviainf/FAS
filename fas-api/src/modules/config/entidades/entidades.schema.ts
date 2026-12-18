import { z } from 'zod'
import { TipoEntidad } from '@prisma/client'

// ─── Enum values ──────────────────────────────────────────────────────────────

const tipoEntidadValues = Object.values(TipoEntidad) as [TipoEntidad, ...TipoEntidad[]]

// ─── Entidad ──────────────────────────────────────────────────────────────────

// Datos del Packing propio de un Productor (2026-12-17): Nombre, Nombre SAG y CSP.
const packingPropioSchema = z.object({
  descripcion: z.string().min(1, 'El nombre del packing es requerido').max(200).trim(),
  nombreSag: z.string().min(1, 'El nombre SAG del packing es requerido').max(200).trim(),
  csp: z.string().min(1, 'El CSP del packing es requerido').max(50).trim(),
})

export const entidadCreateSchema = z.object({
  codigo: z.string().min(1, 'El código es requerido').max(50).trim(),
  descripcion: z.string().min(1, 'La descripción es requerida').max(200).trim(),
  descripcionExtranjera: z.string().max(200).trim().optional(),
  razonSocial: z.string().min(1, 'La razón social es requerida').max(200).trim(),
  giro: z.string().max(200).trim().optional(),
  identificador: z.string().max(20).trim().optional(),
  paisId: z.number().int().positive('El país es requerido'),
  email: z.string().email('Email inválido').max(200).trim().optional(),
  telefono: z.string().max(50).trim().optional(),
  codigoExterno: z.string().max(50).trim().optional(),
  // Obligatoriedad condicional por tipo en el service: CSP y Nombre SAG solo
  // para PACKING (2026-12-17); TAXID para CLIENTE_EXTRANJERO.
  csp: z.string().max(50).trim().optional(),
  nombreSag: z.string().max(200).trim().optional(),
  // Productor que es su propio Packing (2026-12-17): con tipos PRODUCTOR +
  // PACKING se crea una Entidad Packing APARTE (mismo RUT) con estos datos,
  // asociada al Productor; el Productor queda sin el tipo PACKING ni CSP.
  packingPropio: packingPropioSchema.optional(),
  taxId: z.string().max(50).trim().optional(),
  activo: z.boolean().default(true),
  tipos: z.array(z.enum(tipoEntidadValues)).min(1, 'Debe tener al menos un tipo'),
  // Cliente Extranjero (2026-11-05, rev.): OTRAS entidades que actúan como su
  // Notify / Consignatario, en orden (el Cierre preselecciona el primero). El
  // propio cliente actúa como tal si tiene el tipo NOTIFY/CONSIGNATARIO.
  notifyIds: z.array(z.number().int().positive()).optional(),
  consignatarioIds: z.array(z.number().int().positive()).optional(),
})

export const entidadUpdateSchema = z.object({
  codigo: z.string().min(1).max(50).trim().optional(),
  descripcion: z.string().min(1).max(200).trim().optional(),
  descripcionExtranjera: z.string().max(200).trim().nullable().optional(),
  razonSocial: z.string().min(1).max(200).trim().optional(),
  giro: z.string().max(200).trim().nullable().optional(),
  identificador: z.string().max(20).trim().nullable().optional(),
  paisId: z.number().int().positive().optional(),
  email: z.string().email('Email inválido').max(200).trim().nullable().optional(),
  telefono: z.string().max(50).trim().nullable().optional(),
  codigoExterno: z.string().max(50).trim().nullable().optional(),
  csp: z.string().max(50).trim().nullable().optional(),
  nombreSag: z.string().max(200).trim().nullable().optional(),
  packingPropio: packingPropioSchema.optional(),
  taxId: z.string().max(50).trim().nullable().optional(),
  activo: z.boolean().optional(),
  tipos: z.array(z.enum(tipoEntidadValues)).min(1).optional(),
  notifyIds: z.array(z.number().int().positive()).optional(),
  consignatarioIds: z.array(z.number().int().positive()).optional(),
})

// ─── Dirección ────────────────────────────────────────────────────────────────

export const direccionCreateSchema = z.object({
  codigo: z.string().min(1, 'El código es requerido').max(50).trim(),
  descripcion: z.string().min(1, 'La descripción es requerida').max(200).trim(),
  paisId: z.number().int().positive('El país es requerido'),
  comunaId: z.number().int().positive().nullable().optional(), // null = sin comuna (país distinto de Chile)
  direccion: z.string().min(1, 'La dirección es requerida').max(300).trim(),
  esPorDefecto: z.boolean().default(false),
  latitud: z.number().min(-90).max(90).nullable().optional(),
  longitud: z.number().min(-180).max(180).nullable().optional(),
  // Puerto asociado (opcional) — usado para elegir la dirección del agente de
  // aduana según el puerto de zarpe en la Guía de Despacho de exportación.
  puertoId: z.number().int().positive().nullable().optional(),
})

export const direccionUpdateSchema = z.object({
  codigo: z.string().min(1).max(50).trim().optional(),
  descripcion: z.string().min(1).max(200).trim().optional(),
  paisId: z.number().int().positive().optional(),
  comunaId: z.number().int().positive().nullable().optional(),
  direccion: z.string().min(1).max(300).trim().optional(),
  esPorDefecto: z.boolean().optional(),
  latitud: z.number().min(-90).max(90).nullable().optional(),
  longitud: z.number().min(-180).max(180).nullable().optional(),
  puertoId: z.number().int().positive().nullable().optional(),
})

// ─── Contacto ─────────────────────────────────────────────────────────────────

export const contactoCreateSchema = z.object({
  codigo: z.string().min(1, 'El código es requerido').max(50).trim(),
  nombre: z.string().min(1, 'El nombre es requerido').max(200).trim(),
  rut: z.string().max(20).trim().optional(),
  whatsapp: z.string().max(50).trim().optional(),
  email: z.string().email('Email inválido').max(200).trim().optional(),
  telefono: z.string().max(50).trim().optional(),
  tipo: z.string().max(100).trim().optional(),
  esRepresentanteLegal: z.boolean().default(false),
  // Comprador del Cliente (el Cierre preselecciona el primero).
  esComprador: z.boolean().default(false),
  esDocumental: z.boolean().default(false),
})

export const contactoUpdateSchema = z.object({
  codigo: z.string().min(1).max(50).trim().optional(),
  nombre: z.string().min(1).max(200).trim().optional(),
  rut: z.string().max(20).trim().nullable().optional(),
  whatsapp: z.string().max(50).trim().nullable().optional(),
  email: z.string().email('Email inválido').max(200).trim().nullable().optional(),
  telefono: z.string().max(50).trim().nullable().optional(),
  tipo: z.string().max(100).trim().nullable().optional(),
  esRepresentanteLegal: z.boolean().optional(),
  esComprador: z.boolean().optional(),
  esDocumental: z.boolean().optional(),
})

// ─── Params y Query ───────────────────────────────────────────────────────────

export const entidadIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const entidadDireccionParamSchema = z.object({
  id: z.coerce.number().int().positive(),
  dirId: z.coerce.number().int().positive(),
})

export const entidadContactoParamSchema = z.object({
  id: z.coerce.number().int().positive(),
  conId: z.coerce.number().int().positive(),
})

export const entidadListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(500).default(20),
  q: z.string().trim().optional(),
  tipo: z.enum(tipoEntidadValues).optional(),
  activo: z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined
      return v === 'true' ? true : v === 'false' ? false : undefined
    }),
  // Orden del listado: JSON [{id,desc}] (formato de useDataTable).
  sort: z.string().optional(),
})

// ─── Tipos inferidos ──────────────────────────────────────────────────────────

export type EntidadCreateInput = z.infer<typeof entidadCreateSchema>
export type EntidadUpdateInput = z.infer<typeof entidadUpdateSchema>
export type DireccionCreateInput = z.infer<typeof direccionCreateSchema>
export type DireccionUpdateInput = z.infer<typeof direccionUpdateSchema>
// esComprador opcional en el tipo: los consumidores que llaman al service sin
// pasar por Zod (loaders, tests) lo omiten → false.
export type ContactoCreateInput = Omit<z.infer<typeof contactoCreateSchema>, 'esComprador' | 'esDocumental'> & { esComprador?: boolean; esDocumental?: boolean }
export type ContactoUpdateInput = z.infer<typeof contactoUpdateSchema>
export type EntidadListQuery = z.infer<typeof entidadListQuerySchema>

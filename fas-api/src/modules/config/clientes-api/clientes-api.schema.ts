import { z } from 'zod'
import { CODIGOS_ENDPOINT, MAESTROS_EXTERNOS } from '../../externo/externo.catalogo.js'

// Clientes de la API Externa administrados desde Configuración → Integraciones
// (Docs/api-externa.md §3.3).

const permisos = {
  endpoints: z.array(z.enum(CODIGOS_ENDPOINT)).max(CODIGOS_ENDPOINT.length),
  maestros: z.array(z.enum(MAESTROS_EXTERNOS)).max(MAESTROS_EXTERNOS.length),
}

export const clienteApiCreateSchema = z.object({
  nombre: z.string().trim().min(3, 'El nombre es requerido').max(100),
  usuarioId: z.string().min(1, 'El usuario FAS responsable es requerido'),
  expiraEn: z.iso.date().nullable().optional(),
  ...permisos,
})

export const clienteApiUpdateSchema = z.object({
  nombre: z.string().trim().min(3).max(100).optional(),
  usuarioId: z.string().min(1).optional(),
  expiraEn: z.iso.date().nullable().optional(),
  activo: z.boolean().optional(),
  endpoints: permisos.endpoints.optional(),
  maestros: permisos.maestros.optional(),
})

export const clienteApiParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export type ClienteApiCreateBody = z.infer<typeof clienteApiCreateSchema>
export type ClienteApiUpdateBody = z.infer<typeof clienteApiUpdateSchema>

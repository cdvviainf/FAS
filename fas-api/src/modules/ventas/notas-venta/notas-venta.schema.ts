import { z } from 'zod'
import { listaEstadosSchema, incluirEliminadosSchema } from '../../../shared/estados-listado.js'

export const notaVentaCreateSchema = z.object({
  fecha: z.coerce.date(),
  // Temporada (2026-11-16): NO viaja en el body — la fija el selector superior
  // (cabecera X-Temporada-Id) al crear y no se cambia después.
  // Exportación / Nacional (2026-10-06). Opcional en el body: si se omite, el
  // default del modelo (EXPORTACION) aplica.
  tipoVenta: z.enum(['EXPORTACION', 'NACIONAL']).optional(),
  clienteId: z.number().int().positive('El cliente es requerido'),
  // Exportador (Entidad tipo EXPORTADORA, opcional). La UI lo precarga con el
  // exportador por defecto (la EXPORTADORA de la empresa activa, "Agrosan").
  exportadorId: z.number().int().positive().optional().nullable(),
  compradorContactoId: z.number().int().positive().optional().nullable(),
  notifyId: z.number().int().positive().optional().nullable(),
  consignatarioId: z.number().int().positive().optional().nullable(),
  tipoEmbarqueId: z.number().int().positive('El tipo de embarque es requerido'),
  mercadoId: z.number().int().positive('El mercado es requerido'),
  paisDestinoId: z.number().int().positive('El país destino es requerido'),
  puertoDestinoId: z.number().int().positive().optional().nullable(),
  direccionId: z.number().int().positive().optional().nullable(),
  direccionDetalle: z.string().max(300).trim().optional().nullable(),
  modalidadVentaId: z.number().int().positive().optional().nullable(),
  clausulaVentaId: z.number().int().positive().optional().nullable(),
  tipoFleteId: z.number().int().positive().optional().nullable(),
  // Se propone como valor por defecto al generar cada Embarque (editable ahí).
  tipoBlId: z.number().int().positive().optional().nullable(),
  condicionPagoId: z.number().int().positive().optional().nullable(),
  // Forma de pago (2026-11-06, PDF Cierre v2).
  formaPagoId: z.number().int().positive().optional().nullable(),
  monedaId: z.number().int().positive('La moneda es requerida'),
  observaciones: z.string().max(1000).trim().optional().nullable(),
  // Contrato naviero (solo informativo): AGROSAN_AGL (por defecto) o CLIENTE.
  contratoNaviero: z.enum(['AGROSAN_AGL', 'CLIENTE']).optional().default('AGROSAN_AGL'),
  // Responsable de venta (2026-11-05). Si se omite al crear, el service usa el
  // usuario digitador.
  responsableVentaId: z.string().min(1).optional().nullable(),
})

export const notaVentaUpdateSchema = notaVentaCreateSchema.partial()

export const notaVentaDetalleCreateSchema = z.object({
  fechaCompromiso: z.coerce.date(),
  especieId: z.number().int().positive('La especie es requerida'),
  // Varias variedades por línea (2026-12-14): lista, o variedadesTodas = true
  // ("Todas", dinámico — cualquier variedad de la especie). Con "Todas" la
  // lista se ignora.
  variedadIds: z.array(z.number().int().positive()).optional().default([]),
  variedadesTodas: z.boolean().optional().default(false),
  articuloId: z.number().int().positive('El artículo de embalaje es requerido'),
  // Etiqueta (Marca) de la línea: opcional en el request — si el artículo tiene
  // etiqueta FIJA se resuelve en el service; si es DINÁMICA debe venir elegida.
  // Mismo patrón que OrdenCompraLinea.etiquetaId.
  etiquetaId: z.number().int().positive().optional().nullable(),
  categoriaId: z.number().int().positive().optional().nullable(),
  // Requerido (2026-10-13): la cantidad de cajas por pallet sale del mantenedor
  // CajasPorPallet (embalaje + tipo de pallet); sin tipo de pallet no hay cifra.
  tipoPalletId: z.number().int().positive('El tipo de pallet es requerido'),
  cantidadPallets: z.number().int().positive('La cantidad de pallets debe ser mayor a 0'),
  cajasPorPallet: z.number().int().positive('Las cajas por pallet deben ser mayor a 0'),
  cajas: z.number().int().positive('Las cajas deben ser mayor a 0'),
  precio: z.number().positive('El valor por caja debe ser mayor a 0'),
  calibreIds: z.array(z.number().int().positive()).min(1, 'Selecciona al menos un calibre'),
  // Presentación de calibres en el PDF (sin efecto funcional).
  calibreModo: z.enum(['ESPECIFICOS', 'RANGO']).optional().default('ESPECIFICOS'),
  // Calidad / Condición "hasta" por línea (2026-11-09, antes en el encabezado):
  // admite todo lo de orden <= al elegido. null = sin restricción.
  notaCalidadHastaId: z.number().int().positive().optional().nullable(),
  notaCondicionHastaId: z.number().int().positive().optional().nullable(),
})

export const notaVentaDetalleUpdateSchema = notaVentaDetalleCreateSchema

export const notaVentaParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const notaVentaDetalleParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  detalleId: z.coerce.number().int().positive(),
})

export const notaVentaListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(500).default(20),
  clienteId: z.coerce.number().int().positive().optional(),
  temporadaId: z.coerce.number().int().positive().optional(),
  // Filtro por especie del listado (2026-12-09).
  especieId: z.coerce.number().int().positive().optional(),
  // Buscador estándar (2026-12-09): N° del documento + entidad asociada por código/nombre.
  q: z.string().trim().min(1).max(200).optional(),
  // Estado OC calculado del listado (PENDIENTE/COMPLETA, 2026-12-09).
  // Multiselect + "Eliminado" (2026-12-10): `?estadoOc=PENDIENTE,ELIMINADO`.
  estadoOc: listaEstadosSchema(['PENDIENTE', 'COMPLETA'] as const),
  // Listado: sin filtro de estado incluye también los Cierres eliminados.
  incluirEliminados: incluirEliminadosSchema,
})

// GET de detalle: `?incluirEliminado=true` permite ver un Cierre eliminado (solo vista, 2026-12-10).
export const notaVentaGetQuerySchema = z.object({ incluirEliminado: incluirEliminadosSchema })

export type NotaVentaCreateBody = z.infer<typeof notaVentaCreateSchema>
export type NotaVentaUpdateBody = z.infer<typeof notaVentaUpdateSchema>
export type NotaVentaDetalleCreateBody = z.infer<typeof notaVentaDetalleCreateSchema>
export type NotaVentaDetalleUpdateBody = z.infer<typeof notaVentaDetalleUpdateSchema>

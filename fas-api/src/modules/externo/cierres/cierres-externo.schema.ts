import { z } from 'zod'

// PUT de Cierre Comercial por la API Externa (Docs/api-externa.md §4.2).
// Referencias por `id` de GET /api/externo/maestros/{maestro}.

const id = () => z.number().int().positive()
const idOpcional = () => z.number().int().positive().nullable().optional()

export const cierreExternoParamsSchema = z.object({
  codigoExterno: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,50}$/, 'codigoExterno: 1 a 50 caracteres [A-Za-z0-9._-]')
    .describe('Código del Cierre en el sistema externo (único por empresa)'),
})

export const cierreExternoLineaSchema = z.object({
  fechaCompromiso: z.iso.date().describe('YYYY-MM-DD'),
  especieId: id().describe('maestro especies'),
  // Varias variedades (2026-12-14). variedadId (una sola) se mantiene por
  // compatibilidad: se usa si no vienen variedadIds ni variedadesTodas.
  variedadId: idOpcional().describe('maestro variedades (de la especie) — LEGADO: una sola variedad; preferir variedadIds'),
  variedadIds: z.array(id()).optional().describe('maestro variedades (de la especie); una o más'),
  variedadesTodas: z.boolean().optional().describe('true = Todas las variedades de la especie (ignora variedadIds)'),
  articuloId: id().describe('maestro embalajes'),
  etiquetaId: idOpcional().describe('Una de las etiquetaIds del embalaje; omitible si el embalaje tiene una sola'),
  categoriaId: idOpcional().describe('maestro categorias (de la especie)'),
  tipoPalletId: id().describe('maestro tipos-pallet'),
  cantidadPallets: z.number().int().positive(),
  cajasPorPallet: z.number().int().positive(),
  cajas: z.number().int().positive(),
  precio: z
    .string()
    .regex(/^\d{1,10}(\.\d{1,4})?$/, 'precio: decimal positivo como string, hasta 4 decimales')
    .refine((v) => Number(v) > 0, 'El precio debe ser mayor a 0')
    .describe('Valor por caja en la moneda del Cierre, string decimal (ej. "18.5000")'),
  calibreIds: z.array(id()).min(1, 'Indica al menos un calibre').describe('maestro calibres (de la especie)'),
  calibreModo: z.enum(['ESPECIFICOS', 'RANGO']).default('ESPECIFICOS').describe('Presentación de calibres en el PDF'),
  notaCalidadHastaId: idOpcional().describe('maestro notas-calidad'),
  notaCondicionHastaId: idOpcional().describe('maestro notas-condicion'),
})

export const cierreExternoBodySchema = z.object({
  fecha: z.iso.date().describe('YYYY-MM-DD'),
  tipoVenta: z.enum(['EXPORTACION', 'NACIONAL']).default('EXPORTACION'),
  clienteId: id().describe('maestro clientes'),
  exportadorId: idOpcional().describe('maestro exportadores; si se omite, la exportadora de la empresa'),
  consignatarioId: idOpcional().describe('maestro consignatarios (asociado al cliente)'),
  notifyId: idOpcional().describe('maestro notifies (asociado al cliente)'),
  tipoEmbarqueId: id().describe('maestro tipos-embarque'),
  mercadoId: id().describe('maestro mercados'),
  paisDestinoId: id().describe('maestro paises'),
  puertoDestinoId: idOpcional().describe('maestro puertos (del país y tipo de embarque)'),
  monedaId: id().describe('maestro monedas'),
  clausulaVentaId: idOpcional().describe('maestro clausulas-venta'),
  condicionPagoId: idOpcional().describe('maestro condiciones-pago'),
  formaPagoId: idOpcional().describe('maestro formas-pago'),
  contratoNaviero: z.enum(['AGROSAN_AGL', 'CLIENTE']).default('AGROSAN_AGL'),
  observaciones: z.string().trim().max(1000).nullable().optional(),
  detalles: z.array(cierreExternoLineaSchema).min(1, 'El Cierre debe tener al menos una línea').max(200),
})

export const cierreExternoResponseSchema = z.object({
  data: z.object({
    id: z.number().int().describe('Id interno FAS del Cierre'),
    folio: z.number().int().describe('Folio correlativo del Cierre en la empresa'),
    codigoExterno: z.string(),
    temporadaId: z.number().int(),
    creado: z.boolean().describe('true si el PUT creó el Cierre; false si lo reemplazó'),
    detalles: z.array(
      z.object({
        id: z.number().int(),
        especieId: z.number().int(),
        variedadesTodas: z.boolean(),
        variedadIds: z.array(z.number().int()).describe('vacío si variedadesTodas'),
        variedadId: z.number().int().nullable().describe('LEGADO: la variedad si la línea tiene exactamente una; si no, null'),
        articuloId: z.number().int(),
        etiquetaId: z.number().int().nullable(),
        cantidadPallets: z.number().int(),
        cajas: z.number().int(),
        precio: z.string(),
        calibreIds: z.array(z.number().int()),
      }),
    ),
  }),
})

export type CierreExternoBody = z.infer<typeof cierreExternoBodySchema>

import { z } from 'zod'

// Payload de la Solicitud de Inspección en PDF — snapshot del *pedido* de
// inspección (quién, cuándo, dónde, qué alcance, quién va), NO el informe de
// resultados por caja (defectos/madurez/fotos) de Docs/calidad.md, que es
// otro documento aún no construido (decisión de Christian, ver el ciclo que
// aprobó este alcance). Sin control de copia — ver instructivo-embalaje.schema.ts.
export const solicitudInspeccionPdfPayloadSchema = z.object({
  // Imagen de la especie para la banda de la cabecera corporativa (2026-11-08).
  especieImagenDataUri: z.string().nullable().optional(),
  empresa: z.object({
    razonSocial: z.string(),
    rut: z.string().nullable(),
    direccion: z.string().nullable(),
    logoDataUri: z.string().nullable(),
  }),
  codigo: z.string(), // SI-{codTemporada}-{NNNN}
  fecha: z.string(), // ISO — fecha de creación de la Solicitud
  estado: z.string(), // label ya resuelto (ver LABELS en el resolver)
  fechaHoraVisita: z.string().nullable(), // ISO con hora; null si aún no se fijó la visita
  tipoInspeccion: z.string().nullable(), // label ya resuelto (Producto Terminado / Proceso)
  productor: z.object({
    razonSocial: z.string(),
    rut: z.string().nullable(),
    direccion: z.string().nullable(),
    contacto: z.string().nullable(),
  }),
  // Planta y dirección de la visita (2026-11-30, aditivo — v4+): la dirección de
  // la visita es la de la planta. Las versiones previas siguen usando productor.direccion.
  planta: z.string().nullable().optional(),
  direccionVisita: z.string().nullable().optional(),
  mercado: z.string().nullable(),
  cliente: z.string().nullable(),
  fechaDespacho: z.string().nullable(), // ISO
  paises: z.array(z.string()),
  // Detalle de producto por línea (2026-10-27): especie + embalaje + variedad +
  // categorías/calibres/calidades + cantidad de pallets. Labels/listas ya resueltos.
  lineas: z.array(z.object({
    especie: z.string(),
    embalaje: z.string(),
    variedad: z.string(),
    categorias: z.array(z.string()),
    calibres: z.array(z.string()),
    calidadesPermitidas: z.string().nullable(),
    cantidadPallets: z.number().int().nullable(),
    // Resultado del cierre por línea (2026-11-03): label del veredicto + textos
    // ya formateados de defectos e indicadores de madurez. null/[]= pendiente.
    estadoCierre: z.string().nullable(),
    defectos: z.array(z.string()),
    madurez: z.array(z.string()),
    // v3 (2026-11-10): mismo contenido, estructurado para listarlo uno por fila.
    defectosDetalle: z.array(z.object({ grupo: z.string(), defecto: z.string(), valor: z.string() })).optional(),
    // grupo (2026-11-30, opcional/aditivo): 'MADUREZ' | 'OTRAS' (ej. Temperatura).
    madurezDetalle: z.array(z.object({ indicador: z.string(), valor: z.string(), grupo: z.string().optional() })).optional(),
  })),
  // "Servicio Tercero" que asiste a la visita (v3, 2026-11-10). null = no hay.
  servicioTercero: z.string().nullable().optional(),
  asignados: z.array(z.object({
    nombre: z.string(),
    funcion: z.string(), // label ya resuelto
  })),
  observaciones: z.string().nullable(),
  usuarioSolicitante: z.string(),
  // Solo con datos si la Solicitud ya tiene un veredicto (estado
  // APROBADA/RECHAZADA/OBJETADA) — null mientras sigue PENDIENTE/NOTIFICADA.
  cierre: z.object({
    resultado: z.string(), // label ya resuelto
    comentarios: z.string().nullable(),
    fecha: z.string().nullable(), // ISO
    // Resultado general histórico (defectos/madurez de cierre a nivel solicitud,
    // sin línea). Textos ya formateados. [] si no hay históricos.
    historico: z.array(z.string()),
  }).nullable(),
})

export type SolicitudInspeccionPdfPayload = z.infer<typeof solicitudInspeccionPdfPayloadSchema>

import { z } from 'zod'
import { listaEstadosSchema, incluirEliminadosSchema } from '../../../shared/estados-listado.js'

// numeroInstructivo ya no se ingresa manualmente (2026-08-13, ventas.md
// R10 — supersesión): se calcula en el service a partir del folio de la NV
// y el prefijo configurado para su Tipo de Embarque.
// gestorLogisticoId (2026-09-07, ventas.md §4.3 — generaliza el hardcode a
// AGL360): obligatorio, se elige junto con el resto de datos al generar el
// Embarque. Si el gestor tiene una Integración API activa vinculada, se
// intenta la reserva automática (igual que antes); si no, el Embarque nace
// directo en modo manual (reservaManual=true).
export const embarqueCreateSchema = z.object({
  notaVentaId: z.number().int().positive('El Cierre Comercial es requerido'),
  gestorLogisticoId: z.number().int().positive('El Gestor Logístico es requerido'),
  forzarSinReserva: z.boolean().optional(),
})

// Datos de "Información base de la reserva" por contenedor (2026-09-30): el
// frontend ya resuelve la opción "mismo valor para todos" — si el usuario la
// marca, manda el mismo objeto replicado `cantidad` veces, así el backend no
// necesita distinguir los dos casos.
const datosContenedorSchema = z.object({
  temperatura: z.number().int().min(-99).max(99).optional().nullable(),
  cbm: z.number().int().min(0).max(1_000_000).optional().nullable(),
  tipoContenedorId: z.number().int().positive().optional().nullable(),
})

// Generación múltiple (2026-09-28): una reserva/Embarque por contenedor.
export const embarquesMultiplesSchema = embarqueCreateSchema.extend({
  cantidad: z.number().int().min(1).max(100),
  // Si viene, debe tener exactamente `cantidad` elementos (uno por contenedor
  // a crear, en orden) — se valida en el service (depende de `cantidad`).
  contenedores: z.array(datosContenedorSchema).optional(),
})

export const estimacionContenedoresQuerySchema = z.object({
  notaVentaId: z.coerce.number().int().positive(),
})

// "Dejar Manual" (2026-09-07): sin body — solo marca el Embarque como
// reservaManual=true tras un fallo de la integración automática.
export const dejarReservaManualSchema = z.object({})

// Guardar datos de booking manual — mismo shape que SolicitudReserva
// (numeroBooking/nave/numeroContenedor/fechaZarpe), tipeados a mano en vez
// de recibidos por webhook. Al menos un campo debe venir con valor (guardar
// "todo vacío" no tiene sentido). `naviera` salió de acá (2026-09-21): pasó
// a ser `navieraId` (Entidad seleccionable) en datosInstructivoSchema,
// compartido con el Instructivo de Embarque en vez de vivir solo en la
// reserva manual. `fechaRetiroPlanta` salió del formulario (2026-09-22,
// decisión de negocio Christian) — sin reemplazo.
export const datosReservaManualSchema = z
  .object({
    numeroBooking: z.string().trim().max(100).optional().nullable(),
    nave: z.string().trim().max(150).optional().nullable(),
    numeroContenedor: z.string().trim().max(50).optional().nullable(),
    fechaZarpe: z.coerce.date().optional().nullable(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined && v !== null && v !== ''), {
    message: 'Debes ingresar al menos un dato de la reserva',
  })

// Sello/precinto del contenedor — campo operacional editable en AMBOS modos de
// reserva (manual y AGL360), por eso tiene su propio endpoint y no va en
// datosReservaManualSchema (que solo aplica a reserva manual). Sin `.refine`:
// `null`/vacío es válido y limpia el sello.
export const actualizarSelloSchema = z.object({
  numeroSello: z.string().trim().max(50).nullable(),
})

// Información base de la reserva (2026-09-28): datos propios del Embarque que
// se capturan en la pestaña de reserva. Los derivados de la NV (Tipo de
// Embarque, Especie, Consignatario) NO se editan acá — se muestran de la Nota
// de Venta. Excepción (2026-12-07): el Puerto de Destino se copia del Cierre
// al generar el Embarque y se corrige acá — el del Embarque es el oficial.
export const datosReservaBaseSchema = z
  .object({
    fechaCompromiso: z.coerce.date().optional().nullable(),
    temperatura: z.number().int().min(-99).max(99).optional().nullable(),
    cbm: z.number().int().min(0).max(1_000_000).optional().nullable(),
    tipoContenedorId: z.number().int().positive().optional().nullable(),
    puertoDestinoId: z.number().int().positive().optional().nullable(),
    // País de Destino oficial (2026-12-07). No se puede dejar vacío (el Cierre lo exige).
    paisDestinoId: z.number().int().positive().optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'Debes ingresar al menos un dato de la reserva',
  })

// Partes y condiciones comerciales del Embarque (2026-12-07) — heredadas del
// Cierre, editables acá aunque el Cierre esté cerrado o bloqueado por R4.
export const datosComercialesSchema = z
  .object({
    exportadorId: z.number().int().positive().optional().nullable(),
    consignatarioId: z.number().int().positive().optional().nullable(),
    notifyId: z.number().int().positive().optional().nullable(),
    clausulaVentaId: z.number().int().positive().optional().nullable(),
    modalidadVentaId: z.number().int().positive().optional().nullable(),
    tipoFleteId: z.number().int().positive().optional().nullable(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'Debes indicar al menos un dato comercial',
  })

// Un rango de stacking (ventas.md R11, 2026-09-22) — el conjunto completo se
// reemplaza en cada guardado (ver embarques.repository.ts), nunca un rango
// individual.
const stackingRangoSchema = z
  .object({
    desde: z.coerce.date(),
    hasta: z.coerce.date(),
  })
  .refine((r) => r.hasta > r.desde, { message: 'La fecha/hora "hasta" debe ser posterior a "desde"', path: ['hasta'] })

// Datos del Instructivo de Embarque compartidos por todo el Embarque
// (2026-09-21, ventas.md R11 + gap analysis) — independiente de
// reservaManual, editables siempre desde la pestaña "Generar Instructivos".
export const datosInstructivoSchema = z
  .object({
    puertoZarpeId: z.number().int().positive().optional().nullable(),
    voyageNumber: z.string().trim().max(100).optional().nullable(),
    deposito: z.string().trim().max(150).optional().nullable(),
    awbBl: z.string().trim().max(100).optional().nullable(),
    numeroDus: z.string().trim().max(50).optional().nullable(),
    fechaEnvioDocumentos: z.coerce.date().optional().nullable(),
    cutoffDate: z.coerce.date().optional().nullable(),
    tipoBultos: z.string().trim().max(150).optional().nullable(),
    agenteAduanaId: z.number().int().positive().optional().nullable(),
    embarcadorId: z.number().int().positive().optional().nullable(),
    navieraId: z.number().int().positive().optional().nullable(),
    fechaArribo: z.coerce.date().optional().nullable(),
    stackingRangos: z.array(stackingRangoSchema).optional(),
    observacionesInstructivo: z.string().trim().max(1000).optional().nullable(),
  })
  // FAS-IE-QA-003 (QA ronda 1): antes exigía al menos un valor NO-nulo, lo
  // que impedía volver a dejar el bloque completo en vacío tras haber
  // guardado algo — el frontend siempre manda las 9 llaves (con `null` para
  // "vacío"), así que solo se exige que el payload traiga alguna propiedad
  // (mismo criterio que instructivoHijoUpdateSchema).
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'Debes ingresar al menos un dato del Instructivo',
  })

// Edición de un InstructivoHijo (hitos por planta — ventas.md R11): la
// pertenencia (embarqueId/plantaId/secuencia/codigo) es siempre derivada,
// nunca editable a mano.
export const instructivoHijoUpdateSchema = z
  .object({
    fechaCargaPlanta: z.coerce.date().optional().nullable(),
    observaciones: z.string().trim().max(500).optional().nullable(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'Debes ingresar al menos un dato del instructivo',
  })

export const instructivoHijoParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  instructivoId: z.coerce.number().int().positive(),
})

// Webhook AGL360 -> FAS (Docs/webhook-fas.md, contrato real 2026-09-07):
// notifica que una SolicitudServicio creada por la API se aprobó y generó
// una OrdenServicio. Sin sesión de usuario — autenticado por firma HMAC
// (ver embarques.routes.ts/auth-guard.ts). No trae `empresaId` (el body es
// 100% de AGL360, no lo diseñamos nosotros) — se deriva de
// `referencia_externa`, que FAS genera con el formato determinístico
// `AGL-{empresaId}-{notaVentaId}` (ver embarques.service.ts).
// `evento` es literal porque hoy "orden.creada" es el único evento que
// existe — si AGL360 agrega uno nuevo, este schema debe actualizarse a
// propósito (falla explícita en vez de aceptar silenciosamente algo no
// contemplado).
export const aglWebhookConfirmarSchema = z.object({
  evento: z.literal('orden.creada'),
  idOrdenServicio: z.number().int().positive(),
  idSolicitudServicio: z.number().int().positive(),
  referencia_externa: z.string().min(1),
  estadoOrden: z.string().min(1),
})

export const embarqueParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

// Subida del Excel de Packing List (compras.md §9.3, cierra EP-QA-003) —
// templateCargaId viaja como query param (mismo criterio que ?commit=true en
// carga-maestros.controller.ts), el archivo va en el body multipart.
export const packingListUploadQuerySchema = z.object({
  templateCargaId: z.coerce.number().int().positive('El Template de Carga es requerido'),
})

// Packing parcializado (2026-09-28): N archivos por Embarque — descarga/borrado
// de uno específico.
export const packingListDescargaQuerySchema = z.object({
  packingListId: z.coerce.number().int().positive().optional(),
})

export const packingListParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  packingListId: z.coerce.number().int().positive(),
})

// Edición de un Reclamo (IMP-QA-R1-019, reclamos.md §6) — anidado bajo el
// Embarque: :id es el Embarque, :reclamoId el Reclamo.
export const embarqueReclamoParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  reclamoId: z.coerce.number().int().positive(),
})

// Estado combinado del listado (2026-09-30): Reserva (Pendiente/Solicitada/
// Confirmada) hasta que se despacha, momento en que pasa a reflejar el
// despacho en vez de la reserva — ver resolverEstadoEmbarque en el service.
export const ESTADOS_EMBARQUE_LISTADO = ['PENDIENTE', 'SOLICITADA', 'CONFIRMADA', 'DESPACHADO', 'DESPACHO_ANULADO'] as const

// GET de detalle: `?incluirEliminado=true` permite ver un Embarque eliminado (solo vista, 2026-12-10).
export const embarqueGetQuerySchema = z.object({ incluirEliminado: incluirEliminadosSchema })

export const embarqueListQuerySchema = z.object({
  notaVentaId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(500).default(20),
  // Multiselect + "Eliminado" (2026-12-10): `?estado=PENDIENTE,ELIMINADO`.
  estado: listaEstadosSchema(ESTADOS_EMBARQUE_LISTADO),
  // Listado: sin filtro de estado incluye también los Embarques eliminados.
  incluirEliminados: incluirEliminadosSchema,
  // Temporada (2026-11-06): el Embarque la hereda de su Cierre Comercial.
  temporadaId: z.coerce.number().int().positive().optional(),
  // JSON [{ id, desc }] (formato TanStack) — mismo patrón que los mantenedores.
  sort: z.string().optional(),
  // Filtro por especie del listado (2026-12-09).
  especieId: z.coerce.number().int().positive().optional(),
  // Buscador estándar (2026-12-09): N° del documento + entidad asociada por código/nombre.
  q: z.string().trim().min(1).max(200).optional(),
})

// Selección de Pallets (ventas.md R8/R9) — reserva en bloque.
export const reservarPalletsSchema = z.object({
  palletIds: z.array(z.number().int().positive()).min(1, 'Debes seleccionar al menos un pallet'),
})

export const embarquePalletParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  palletId: z.coerce.number().int().positive(),
})

// Emisión de la Guía de Despacho (DTE 52) — datos de transporte del popup
// (ventas, 2026-10-09). IndTraslado: catálogo SII (1=Venta, 2=Ventas por
// efectuar, 3=Consignación, 4=Entrega gratuita, 5=Traslado interno, 6=Otros,
// 7=Devolución...). Los campos de transporte/direcciones son opcionales a
// nivel de tipo, pero la norma exige completarlos para una guía válida.
export const emitirGuiaDespachoSchema = z.object({
  indTraslado: z.number().int().min(1).max(9),
  transporteId: z.number().int().positive().optional().nullable(),
  // Chofer chileno (default true): el RUT solo se exige si es chileno.
  choferChileno: z.boolean().optional().default(true),
  choferRut: z.string().trim().max(20).optional().nullable(),
  choferNombre: z.string().trim().max(200).optional().nullable(),
  patenteCamion: z.string().trim().max(20).optional().nullable(),
  patenteRemolque: z.string().trim().max(20).optional().nullable(),
  // Origen = dirección de una planta del Embarque: se envían los IDs y el
  // service valida + deriva DirOrigen/CmnaOrigen server-side (no confía en el
  // texto libre). Los campos de texto quedan informativos/legacy.
  instructivoHijoId: z.number().int().positive().optional().nullable(),
  direccionOrigenId: z.number().int().positive().optional().nullable(),
  dirOrigen: z.string().trim().max(300).optional().nullable(),
  comunaOrigen: z.string().trim().max(100).optional().nullable(),
  dirDestino: z.string().trim().max(300).optional().nullable(),
  comunaDestino: z.string().trim().max(100).optional().nullable(),
})

export type EmitirGuiaDespachoInput = z.infer<typeof emitirGuiaDespachoSchema>

export type EmbarqueCreateBody = z.infer<typeof embarqueCreateSchema>
export type ReservarPalletsBody = z.infer<typeof reservarPalletsSchema>
export type AglWebhookConfirmarBody = z.infer<typeof aglWebhookConfirmarSchema>
export type DatosReservaManualBody = z.infer<typeof datosReservaManualSchema>
export type DatosReservaBaseBody = z.infer<typeof datosReservaBaseSchema>
export type DatosInstructivoBody = z.infer<typeof datosInstructivoSchema>
export type InstructivoHijoUpdateBody = z.infer<typeof instructivoHijoUpdateSchema>

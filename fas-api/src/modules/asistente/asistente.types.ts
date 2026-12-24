import type {
  AccionManifiesto,
  Respuesta,
  RespuestaAccion,
  RespuestaAccionOProcesando,
  ValoresParametros,
} from '@agtechlive/contrato-asistente'

// Contrato interno de las acciones que FAS publica al Asistente
// (fas-integracion.md §5.3; contrato en viain-ia servicio-asistente.md §4.2).

export type ContextoAccion = {
  userId: string
  empresaId: number
  /** Temporada del usuario para el Asistente o, si no tiene, la predeterminada de la empresa (R5); null si no hay. */
  temporadaId: number | null
}

export type Adjunto = { nombre: string; mime: string; contenido: Uint8Array }

export type SolicitudProponerAccion = {
  parametros: ValoresParametros
  textoOriginal: string
  claveIdempotencia: string
  adjuntos: Adjunto[]
}

/** Resultado de proponer/estado: 202 si la acción sigue procesando (§9.3). */
export type ResultadoProponer = { status: 200 | 202; respuesta: RespuestaAccionOProcesando }

export interface AccionAsistente {
  manifiesto: AccionManifiesto
  /** Permiso que la acción exige al usuario (el mismo que en la web). */
  permiso: { item: string; nivel: 'LECTURA' | 'TOTAL' }
  /** ¿La acción está habilitada en la empresa? (ej. integración configurada). Default: sí. */
  disponible?(ctx: ContextoAccion): Promise<boolean>
  proponer(ctx: ContextoAccion, s: SolicitudProponerAccion): Promise<ResultadoProponer>
  responder(ctx: ContextoAccion, refSistema: string, respuesta: Respuesta, claveIdempotencia: string, adjuntos: Adjunto[]): Promise<RespuestaAccion>
  ejecutar(ctx: ContextoAccion, refSistema: string, aceptarAdvertencias: boolean, claveIdempotencia: string): Promise<RespuestaAccion>
  descartar(ctx: ContextoAccion, refSistema: string): Promise<void>
  /** Solo acciones `asincronica`. */
  estado?(ctx: ContextoAccion, refSistema: string): Promise<ResultadoProponer>
}

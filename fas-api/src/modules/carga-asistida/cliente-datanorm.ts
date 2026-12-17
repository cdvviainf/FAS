import { ClienteDataNorm } from '@agtechlive/data-norm'
import * as integracionesRepo from '../config/integraciones/integraciones.repository.js'
import { getEmpresaIdActual } from '../../lib/empresa-context.js'
import { CLAVE_PERFIL_RECEPCION } from './perfil-recepcion.js'

// Configuración de DataNorm por empresa (Docs/carga-asistida/fas-integracion.md
// §9.1): Configuración → Integraciones, código EXTRACCION. Funciona como
// interruptor: sin integración activa, la carga asistida no aparece.
//   url                   → Integracion.url (ej. https://datanorm-qa.agtech.live)
//   API_KEY (sensible)    → API key de la Aplicación "fas" en DataNorm
//   SECRETO_WEBHOOK (sens.) → secreto con que DataNorm firma los webhooks (X-Firma)
//   PERFIL                → perfil de revisión (default fas-recepcion)
// Los valores son los mismos en todas las empresas (una sola Aplicación); la
// separación es el espacio fas-empresa-{empresaId}.

export const CODIGO_INTEGRACION = 'EXTRACCION'

export interface ConfigExtraccion {
  url: string
  apiKey: string
  secretoWebhook: string
  perfil: string
}

export async function obtenerConfigExtraccion(): Promise<ConfigExtraccion | null> {
  const integracion = await integracionesRepo.getIntegracionActivaPorCodigo(CODIGO_INTEGRACION)
  if (!integracion?.url) return null
  const [apiKey, secretoWebhook, perfil] = await Promise.all([
    integracionesRepo.getValorParametro(CODIGO_INTEGRACION, 'API_KEY'),
    integracionesRepo.getValorParametro(CODIGO_INTEGRACION, 'SECRETO_WEBHOOK'),
    integracionesRepo.getValorParametro(CODIGO_INTEGRACION, 'PERFIL'),
  ])
  if (!apiKey || !secretoWebhook) return null
  return { url: integracion.url.replace(/\/+$/, ''), apiKey, secretoWebhook, perfil: perfil?.trim() || CLAVE_PERFIL_RECEPCION }
}

export function espacioDeEmpresa(empresaId: number = getEmpresaIdActual()!): string {
  return `fas-empresa-${empresaId}`
}

// Fábrica reemplazable: los tests usan un cliente falso de DataNorm (fixtures),
// nunca la instancia real.
type FabricaCliente = (config: ConfigExtraccion) => Pick<
  ClienteDataNorm,
  | 'crearSesionRevision'
  | 'obtenerSesionRevision'
  | 'obtenerExtraccion'
  | 'crearExtraccion' // Asistente (Etapa 2): extracción directa
  | 'enviarFeedback' // Asistente (Etapa 2): feedback tras cargar
  | 'obtenerColumnas' // Asistente: columnas no encontradas (DataNorm 1.R11)
  | 'emparejarColumnas'
  | 'cancelarSesionRevision'
  | 'reabrirSesionRevision'
  | 'listarFormatos'
  | 'cambiarEstadoFormato'
  | 'listarAlias'
  | 'cambiarEstadoAlias'
  | 'obtenerUso'
>

let fabrica: FabricaCliente = (config) => new ClienteDataNorm({ urlBase: config.url, apiKey: config.apiKey, timeoutMs: 20_000 })

export function clienteDataNorm(config: ConfigExtraccion) {
  return fabrica(config)
}

export function setFabricaClienteDataNorm(f: FabricaCliente | null) {
  fabrica = f ?? ((config) => new ClienteDataNorm({ urlBase: config.url, apiKey: config.apiKey, timeoutMs: 20_000 }))
}

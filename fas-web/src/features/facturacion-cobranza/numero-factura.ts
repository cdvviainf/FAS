import type { DocumentoPendiente } from './types'

// N° de la factura en Cobranza (2026-12-14): el folio SII cuando lo tiene; si
// no, el N° de la Proforma de origen; el código interno como último recurso.
export function numeroFactura(doc: DocumentoPendiente): { principal: string; secundario: string | null } {
  if (doc.folio != null) return { principal: `N° ${doc.folio}`, secundario: doc.proformaCodigo ?? doc.codigo }
  if (doc.proformaCodigo) return { principal: doc.proformaCodigo, secundario: 'Proforma' }
  return { principal: doc.codigo, secundario: null }
}

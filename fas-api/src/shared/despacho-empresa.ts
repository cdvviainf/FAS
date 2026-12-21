// Modo de despacho por empresa (2026-12-20, Docs/empresas.md "Fase 2").
// Lógica pura. En modo RECEPCION los datos de despacho por pallet llegan en la
// Recepción (template mixto RECEPCION_DESPACHO); cada uno es obligatorio u
// opcional según la empresa.

export const MODOS_DESPACHO = ['PACKING_LIST', 'RECEPCION'] as const
export type ModoDespachoEmpresa = (typeof MODOS_DESPACHO)[number]

/** Datos de despacho por pallet (mismas claves que los campos del template). */
export const DATOS_DESPACHO = ['NUMERO_GUIA', 'EMISOR_GUIA', 'TERMOGRAFO', 'TEMPERATURA'] as const
export type DatoDespacho = (typeof DATOS_DESPACHO)[number]

export const ETIQUETAS_DATO_DESPACHO: Record<DatoDespacho, string> = {
  NUMERO_GUIA: 'N° Guía de Despacho',
  EMISOR_GUIA: 'Emisor de la Guía',
  TERMOGRAFO: 'Termógrafo',
  TEMPERATURA: 'Temperatura (°C)',
}

export interface ConfigDespacho {
  modo: ModoDespachoEmpresa
  obligatorios: ReadonlySet<DatoDespacho>
}

export const CONFIG_DESPACHO_POR_DEFECTO: ConfigDespacho = { modo: 'PACKING_LIST', obligatorios: new Set() }

export function esDatoDespacho(v: string): v is DatoDespacho {
  return (DATOS_DESPACHO as readonly string[]).includes(v)
}

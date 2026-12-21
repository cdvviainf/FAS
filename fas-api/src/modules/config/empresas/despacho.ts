import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { CONFIG_DESPACHO_POR_DEFECTO, esDatoDespacho, type ConfigDespacho } from '../../../shared/despacho-empresa.js'
import { getConfigDespacho } from './empresas.repository.js'

// Configuración de despacho efectiva (2026-12-20, Docs/empresas.md "Fase 2")
// de la empresa indicada o de la del request. Sin empresa → por defecto
// (PACKING_LIST, sin obligatorios).
export async function obtenerConfigDespacho(empresaId?: number | null): Promise<ConfigDespacho> {
  const id = empresaId ?? getEmpresaIdActual()
  if (id == null) return CONFIG_DESPACHO_POR_DEFECTO
  const empresa = await getConfigDespacho(id)
  if (!empresa) return CONFIG_DESPACHO_POR_DEFECTO
  return { modo: empresa.modoDespacho, obligatorios: new Set(empresa.datosDespachoObligatorios.filter(esDatoDespacho)) }
}

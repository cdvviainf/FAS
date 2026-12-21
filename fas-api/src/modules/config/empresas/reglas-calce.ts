import { getEmpresaIdActual } from '../../../lib/empresa-context.js'
import { REGLAS_CALCE_POR_DEFECTO, reglasDesdeFilas, type ReglasCalce } from '../../../shared/reglas-calce.js'
import { getReglasCalce } from './empresas.repository.js'

// Reglas de validación efectivas (2026-12-20, Docs/empresas.md "Reglas de
// validación") de la empresa indicada o, si no se indica, de la del request.
// Fuera de un request sin empresa → por defecto (todo activo).
export async function obtenerReglasCalce(empresaId?: number | null): Promise<ReglasCalce> {
  const id = empresaId ?? getEmpresaIdActual()
  if (id == null) return REGLAS_CALCE_POR_DEFECTO
  return reglasDesdeFilas(await getReglasCalce(id))
}

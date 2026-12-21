'use client'

import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

// Reglas de validación por empresa (2026-12-20, Docs/empresas.md "Reglas de
// validación"): la API devuelve los campos INACTIVOS de la empresa activa como
// "VALIDACION.CAMPO". El backend es la autoridad; esto solo permite que la UI
// muestre lo mismo que valida (p. ej. el calce OC ↔ Cierre). Mientras carga o
// si falla, todo se considera activo (criterio más estricto, como antes).
export function useReglasCalce() {
  const query = useQuery({
    queryKey: ['reglas-calce-actual'],
    queryFn: (): Promise<{ inactivos: string[] }> => api.get('config/reglas-calce').json(),
    staleTime: 5 * 60_000,
  })
  const inactivos = new Set(query.data?.inactivos ?? [])
  return {
    cargado: query.isSuccess,
    activo: (validacion: string, campo: string) => !inactivos.has(`${validacion}.${campo}`),
  }
}

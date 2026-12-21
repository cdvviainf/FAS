'use client'

import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export type ModoDespacho = 'PACKING_LIST' | 'RECEPCION'

// Modo de despacho de la empresa activa (2026-12-20, Docs/empresas.md "Fase
// 2"). PACKING_LIST = lo de siempre; RECEPCION = los datos de despacho llegan
// en la Recepción (template mixto), no se exige Packing List y la Guía del
// Embarque queda desactivada. El backend es la autoridad.
export function useConfigDespacho() {
  const query = useQuery({
    queryKey: ['config-despacho-actual'],
    queryFn: (): Promise<{ modoDespacho: ModoDespacho; datosDespachoObligatorios: string[] }> =>
      api.get('config/despacho').json(),
    staleTime: 5 * 60_000,
  })
  return {
    cargado: query.isSuccess,
    modo: query.data?.modoDespacho ?? ('PACKING_LIST' as ModoDespacho),
    obligatorios: query.data?.datosDespachoObligatorios ?? [],
  }
}

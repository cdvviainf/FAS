'use client'

import MantenedorListing from '@/components/shared/mantenedor-simple/mantenedor-listing'
import {
  CaracteristicaMadurezFormSheet,
  GRUPO_CONFIG,
  type CaracteristicaMadurezItem,
  type GrupoCaracteristica,
} from './caracteristica-madurez-form-sheet'
import { caracteristicaMadurezExtraColumns } from './caracteristica-madurez-columns'

// Una pantalla por grupo (2026-12-03): Indicadores de Madurez / Otros Indicadores.
export function CaracteristicaMadurezListingClient({ grupo }: { grupo: GrupoCaracteristica }) {
  return (
    <MantenedorListing
      recurso={GRUPO_CONFIG[grupo].recurso}
      titulo={GRUPO_CONFIG[grupo].titulo}
      extraColumns={caracteristicaMadurezExtraColumns}
      renderEditSheet={({ item, open, onOpenChange }) => (
        <CaracteristicaMadurezFormSheet
          grupo={grupo}
          item={item as unknown as CaracteristicaMadurezItem}
          open={open}
          onOpenChange={onOpenChange}
        />
      )}
    />
  )
}

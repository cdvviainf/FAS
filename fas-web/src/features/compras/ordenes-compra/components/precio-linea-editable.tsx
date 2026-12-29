'use client'

// Precio de una línea de la OC editable directamente en la grilla (2026-12-29),
// en cualquier estado de la OC (también Recepcionada). Se bloqueará cuando
// exista el módulo de recepción de facturas de compra asociado a la OC.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { formatMonto } from '@/lib/format'
import { ordenesCompraKeys } from '../queries'
import { ordenesCompraService } from '../service'
import type { OrdenCompraDetalle } from '../types'

interface Props {
  ordenCompraId: number
  lineaId: number
  precio: number
  unidad: 'cj' | 'kg'
  decimales: number
  editable: boolean
  /** OC-REC-002: avisa al formulario mientras el precio se guarda (bloquea "Editar" de la línea). */
  onGuardandoChange?: (lineaId: number, guardando: boolean) => void
}

export function PrecioLineaEditable({ ordenCompraId, lineaId, precio, unidad, decimales, editable, onGuardandoChange }: Props) {
  const queryClient = useQueryClient()
  const [valor, setValor] = useState(String(precio))
  // Si el precio confirmado cambia (recarga del detalle), se sincroniza durante
  // el render en vez de en un efecto (react-hooks/set-state-in-effect).
  const [precioPrevio, setPrecioPrevio] = useState(precio)
  if (precioPrevio !== precio) {
    setPrecioPrevio(precio)
    setValor(String(precio))
  }

  const mutation = useMutation({
    mutationFn: (nuevo: number) => ordenesCompraService.actualizarPrecioLinea(ordenCompraId, lineaId, nuevo),
    onMutate: () => onGuardandoChange?.(lineaId, true),
    onSuccess: async ({ data: lineaActualizada }) => {
      toast.success('Precio actualizado')
      // OC-REC-002: la caché del detalle refleja el precio confirmado ANTES de
      // volver a habilitar "Editar", así el formulario de línea nunca se abre
      // con el precio anterior.
      queryClient.setQueryData<{ data: OrdenCompraDetalle }>(ordenesCompraKeys.detail(ordenCompraId), (old) =>
        old ? { ...old, data: { ...old.data, lineas: old.data.lineas.map((l) => (l.id === lineaId ? { ...l, ...lineaActualizada } : l)) } } : old,
      )
      await queryClient.invalidateQueries({ queryKey: ordenesCompraKeys.detail(ordenCompraId) })
    },
    onError: (e: Error) => {
      toast.error(e.message || 'Error al actualizar el precio')
      setValor(String(precio))
    },
    onSettled: () => onGuardandoChange?.(lineaId, false),
  })

  if (!editable) {
    return <>${formatMonto(precio, decimales)}/{unidad}</>
  }

  function guardar() {
    const nuevo = Number(valor)
    if (valor.trim() === '' || Number.isNaN(nuevo) || nuevo < 0) {
      toast.error('El precio debe ser un número mayor o igual a 0')
      setValor(String(precio))
      return
    }
    if (nuevo === precio) return
    // Síncrono, antes de que llegue el clic que provocó el blur (OC-REC-002).
    onGuardandoChange?.(lineaId, true)
    mutation.mutate(nuevo)
  }

  return (
    <div className='flex items-center gap-1'>
      <span>$</span>
      <Input
        type='number'
        min={0}
        step={decimales > 0 ? '0.01' : '1'}
        value={valor}
        disabled={mutation.isPending}
        onChange={(e) => setValor(e.target.value)}
        onBlur={guardar}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            ;(e.target as HTMLInputElement).blur()
          }
          if (e.key === 'Escape') setValor(String(precio))
        }}
        className='h-8 w-24 text-right'
        aria-label='Precio de la línea'
      />
      <span>/{unidad}</span>
    </div>
  )
}

'use client'

// Asignación masiva de notas (2026-12-14): una Nota de Calidad y/o Condición a
// TODOS los pallets que cumplen los filtros activos de Calificación de Pallets.
// Solo se ofrecen notas válidas para todas las especies de esos pallets y no
// bloqueadas; el backend lo revalida y aplica todo o nada.

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { gestionPalletsService } from '../service'

const MANTENER = '__MANTENER__'
const QUITAR = '__QUITAR__'

interface NotaOpcion {
  id: number
  descripcion: string
  bloqueado: boolean
  especies: { especieId: number }[]
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  palletIds: number[]
  especieIds: number[]
  notasCalidad: NotaOpcion[]
  notasCondicion: NotaOpcion[]
  onAplicado: (palletIds: number[]) => void
}

// Notas no bloqueadas que aplican a TODAS las especies de los pallets.
function notasComunes(notas: NotaOpcion[], especieIds: number[]) {
  return notas.filter((n) => !n.bloqueado && especieIds.every((e) => n.especies.some((x) => x.especieId === e)))
}

function aValor(v: string): number | null | undefined {
  if (v === MANTENER) return undefined
  if (v === QUITAR) return null
  return Number(v)
}

export function AsignarNotasMasivoDialog({ open, onOpenChange, palletIds, especieIds, notasCalidad, notasCondicion, onAplicado }: Props) {
  const [calidad, setCalidad] = useState(MANTENER)
  const [condicion, setCondicion] = useState(MANTENER)

  const opcionesCalidad = notasComunes(notasCalidad, especieIds)
  const opcionesCondicion = notasComunes(notasCondicion, especieIds)
  const sinCambios = calidad === MANTENER && condicion === MANTENER

  const mutation = useMutation({
    mutationFn: () =>
      gestionPalletsService.asignarNotasMasivo({
        palletIds,
        ...(aValor(calidad) !== undefined ? { notaCalidadId: aValor(calidad) } : {}),
        ...(aValor(condicion) !== undefined ? { notaCondicionId: aValor(condicion) } : {}),
      }),
    onSuccess: (res) => {
      toast.success(`Notas asignadas a ${res.data.actualizados} pallet(s)`)
      onAplicado(palletIds)
      onOpenChange(false)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al asignar las notas'),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>Asignar notas a los pallets filtrados</DialogTitle>
          <DialogDescription>
            Se aplicará a los <strong>{palletIds.length}</strong> pallet(s) que cumplen los filtros actuales. La nota es
            del pallet completo: si un pallet tiene otras líneas fuera del filtro, también quedan con esta nota.
          </DialogDescription>
        </DialogHeader>

        <div className='space-y-4 py-2'>
          <div className='space-y-1.5'>
            <Label>Nota Calidad</Label>
            <Select value={calidad} onValueChange={setCalidad}>
              <SelectTrigger className='w-full'><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={MANTENER}>No cambiar</SelectItem>
                <SelectItem value={QUITAR}>Quitar nota</SelectItem>
                {opcionesCalidad.map((n) => (
                  <SelectItem key={n.id} value={String(n.id)}>{n.descripcion}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1.5'>
            <Label>Nota Condición</Label>
            <Select value={condicion} onValueChange={setCondicion}>
              <SelectTrigger className='w-full'><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={MANTENER}>No cambiar</SelectItem>
                <SelectItem value={QUITAR}>Quitar nota</SelectItem>
                {opcionesCondicion.map((n) => (
                  <SelectItem key={n.id} value={String(n.id)}>{n.descripcion}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {especieIds.length > 1 && (
            <p className='text-xs text-muted-foreground'>
              Los pallets filtrados son de varias especies: solo se ofrecen las notas válidas para todas ellas.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)} disabled={mutation.isPending}>Cerrar</Button>
          <Button onClick={() => mutation.mutate()} disabled={sinCambios} isLoading={mutation.isPending}>
            Asignar a {palletIds.length} pallet(s)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

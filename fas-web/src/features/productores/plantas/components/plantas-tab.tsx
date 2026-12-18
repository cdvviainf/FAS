'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { SelectMultiple } from '@/components/shared/select-multiple'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { entidadesService } from '@/features/entidades/service'
import { plantasHabitualesKeys, plantasHabitualesService } from '../service'

// Plantas habituales del Productor (D14): relación editable que acota y sugiere
// la planta en la cabecera de la Recepción.
export function PlantasTab({ entidadId }: { entidadId: number }) {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir('PROD_FICHA')
  const [seleccion, setSeleccion] = useState<number[] | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: plantasHabitualesKeys.productor(entidadId),
    queryFn: () => plantasHabitualesService.list(entidadId),
  })
  const { data: plantasData } = useQuery({
    queryKey: ['entidades-plantas-options'],
    queryFn: () => entidadesService.list({ tipo: 'PLANTA', limit: 500, activo: true }),
    staleTime: 60_000,
  })

  const actuales = (data?.data ?? []).map((p) => p.id)
  const seleccionadas = seleccion ?? actuales
  const cambio = seleccion !== null && (seleccion.length !== actuales.length || seleccion.some((id) => !actuales.includes(id)))

  // Opciones: plantas activas + las ya asociadas (aunque hoy estén inactivas).
  const opciones = new Map<number, string>()
  for (const p of plantasData?.data ?? []) opciones.set(p.id, p.descripcion)
  for (const p of data?.data ?? []) if (!opciones.has(p.id)) opciones.set(p.id, `${p.descripcion}${p.activo ? '' : ' (inactiva)'}`)

  const guardar = useMutation({
    mutationFn: () => plantasHabitualesService.replace(entidadId, seleccionadas),
    onSuccess: () => {
      toast.success('Plantas habituales actualizadas')
      setSeleccion(null)
      queryClient.invalidateQueries({ queryKey: plantasHabitualesKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudieron guardar las plantas habituales'),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Plantas habituales</CardTitle>
        <CardDescription>
          Plantas donde se recepciona la fruta de este productor. Se ofrecen primero (y la propia, si el productor
          también es planta) al crear una Recepción.
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        {isLoading ? (
          <p className='text-sm text-muted-foreground'>Cargando…</p>
        ) : (
          <SelectMultiple
            options={[...opciones].map(([id, label]) => ({ id, label }))}
            selectedIds={seleccionadas}
            onChange={setSeleccion}
            placeholder='Agregar planta...'
            buscable
            disabled={!puedeEscribir || guardar.isPending}
          />
        )}
        {puedeEscribir && (
          <div className='flex justify-end gap-2'>
            <Button variant='outline' disabled={!cambio || guardar.isPending} onClick={() => setSeleccion(null)}>
              Deshacer
            </Button>
            <Button disabled={!cambio} isLoading={guardar.isPending} onClick={() => guardar.mutate()}>
              <Icons.check className='mr-1 h-4 w-4' /> Guardar
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

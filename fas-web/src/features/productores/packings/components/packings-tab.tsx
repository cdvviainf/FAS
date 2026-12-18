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
import { packingsProductorKeys, packingsProductorService } from '../service'

// Packings del Productor (2026-12-17, "tal como Plantas"): relación editable que
// sugiere y acota el Packing de las líneas en la carga de stock de la Recepción.
// Las listas muestran el Nombre del packing (no el del productor) y su CSP.
export function PackingsTab({ entidadId }: { entidadId: number }) {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir('PROD_FICHA')
  const [seleccion, setSeleccion] = useState<number[] | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: packingsProductorKeys.productor(entidadId),
    queryFn: () => packingsProductorService.list(entidadId),
  })
  const { data: packingsData } = useQuery({
    queryKey: ['entidades-packing-options'],
    queryFn: () => entidadesService.list({ tipo: 'PACKING', limit: 500, activo: true }),
    staleTime: 60_000,
  })

  const actuales = (data?.data ?? []).map((p) => p.id)
  const seleccionadas = seleccion ?? actuales
  const cambio = seleccion !== null && (seleccion.length !== actuales.length || seleccion.some((id) => !actuales.includes(id)))

  // Opciones: packings activos + los ya asociados (aunque hoy estén inactivos).
  const opciones = new Map<number, string>()
  for (const p of packingsData?.data ?? []) opciones.set(p.id, p.descripcion)
  for (const p of data?.data ?? []) {
    const rotulo = p.csp ? `${p.descripcion} (CSP ${p.csp})` : p.descripcion
    opciones.set(p.id, `${rotulo}${p.activo ? '' : ' (inactivo)'}`)
  }

  const guardar = useMutation({
    mutationFn: () => packingsProductorService.replace(entidadId, seleccionadas),
    onSuccess: () => {
      toast.success('Packings del productor actualizados')
      setSeleccion(null)
      queryClient.invalidateQueries({ queryKey: packingsProductorKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudieron guardar los packings del productor'),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Packings</CardTitle>
        <CardDescription>
          Packings donde se embala la fruta de este productor. Si tiene alguno, al cargar el stock de una Recepción
          el Packing de cada línea se elige solo entre estos (y si es uno solo, se sugiere). Para que el productor sea
          su propio packing, márcalo como Packing en su entidad: se crea un Packing aparte con el mismo RUT.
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
            placeholder='Agregar packing...'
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

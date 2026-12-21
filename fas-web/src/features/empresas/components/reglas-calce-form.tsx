'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { empresasService } from '../service'
import { empresasKeys } from '../queries'
import type { ReglaCalceValidacion } from '../types'

const ITEM = 'CONFIG_EMPRESAS'

// Reglas de validación por empresa (2026-12-20, Docs/empresas.md): por cada
// validación entre documentos, qué campos se comparan. Especie y Artículo se
// validan siempre (marcados y bloqueados). Lo que se desmarca deja de
// compararse en esa validación; el resto mantiene su criterio.
export function ReglasCalceForm({ empresaId }: { empresaId: number }) {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir(ITEM)
  const { data, isLoading, isError } = useQuery({
    queryKey: empresasKeys.reglasCalce(empresaId),
    queryFn: () => empresasService.getReglasCalce(empresaId),
  })
  // Cambios locales: "VALIDACION.CAMPO" → activo.
  const [cambios, setCambios] = useState<Record<string, boolean>>({})

  const mutation = useMutation({
    mutationFn: (reglas: ReglaCalceValidacion[]) =>
      empresasService.updateReglasCalce(
        empresaId,
        reglas.flatMap((v) =>
          v.campos
            .filter((c) => !c.fijo)
            .map((c) => ({ validacion: v.validacion, campo: c.campo, activo: cambios[`${v.validacion}.${c.campo}`] ?? c.activo })),
        ),
      ),
    onSuccess: (actualizado) => {
      toast.success('Reglas de validación guardadas')
      setCambios({})
      queryClient.setQueryData(empresasKeys.reglasCalce(empresaId), actualizado)
      // La empresa editada puede ser la activa: las pantallas releen sus reglas.
      queryClient.invalidateQueries({ queryKey: ['reglas-calce-actual'] })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudieron guardar las reglas'),
  })

  if (isLoading) return <p className='text-muted-foreground text-sm'>Cargando reglas…</p>
  if (isError || !data) return <p className='text-destructive text-sm'>No se pudieron cargar las reglas de validación.</p>

  const hayCambios = Object.keys(cambios).length > 0

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-base'>Reglas de validación</CardTitle>
        <CardDescription>
          Campos que se comparan en cada validación entre documentos. Un campo desmarcado deja de validarse en esa
          validación. Especie y Artículo se validan siempre.
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-5'>
        {data.map((v) => (
          <div key={v.validacion} className='space-y-2'>
            <p className='text-sm font-medium'>{v.descripcion}</p>
            <div className='flex flex-wrap gap-x-6 gap-y-2'>
              {v.campos.map((c) => {
                const clave = `${v.validacion}.${c.campo}`
                const activo = cambios[clave] ?? c.activo
                return (
                  <label key={clave} className='flex items-center gap-2 text-sm'>
                    <Checkbox
                      checked={activo}
                      disabled={c.fijo || !puedeEscribir || mutation.isPending}
                      onCheckedChange={(val) =>
                        setCambios((prev) => {
                          const next = { ...prev }
                          if (Boolean(val) === c.activo) delete next[clave]
                          else next[clave] = Boolean(val)
                          return next
                        })
                      }
                    />
                    <span className={c.fijo ? 'text-muted-foreground' : undefined}>{c.etiqueta}</span>
                  </label>
                )
              })}
            </div>
          </div>
        ))}
        {puedeEscribir && (
          <div className='flex justify-end gap-2'>
            <Button type='button' variant='outline' disabled={!hayCambios || mutation.isPending} onClick={() => setCambios({})}>
              Descartar
            </Button>
            <Button type='button' disabled={!hayCambios || mutation.isPending} onClick={() => mutation.mutate(data)}>
              Guardar reglas
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

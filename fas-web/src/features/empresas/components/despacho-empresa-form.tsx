'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { empresasService } from '../service'
import { empresasKeys } from '../queries'
import type { EmpresaDetalle } from '../types'

const ITEM = 'CONFIG_EMPRESAS'

type Modo = 'PACKING_LIST' | 'RECEPCION'

const DATOS: { clave: string; etiqueta: string }[] = [
  { clave: 'NUMERO_GUIA', etiqueta: 'N° Guía de Despacho' },
  { clave: 'EMISOR_GUIA', etiqueta: 'Emisor de la Guía' },
  { clave: 'TERMOGRAFO', etiqueta: 'Termógrafo' },
  { clave: 'TEMPERATURA', etiqueta: 'Temperatura (°C)' },
]

// Modo de despacho por empresa (2026-12-20, Docs/empresas.md "Fase 2").
export function DespachoEmpresaForm({ empresa }: { empresa: EmpresaDetalle }) {
  const queryClient = useQueryClient()
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [modo, setModo] = useState<Modo>(empresa.modoDespacho ?? 'PACKING_LIST')
  const [obligatorios, setObligatorios] = useState<string[]>(empresa.datosDespachoObligatorios ?? [])

  const mutation = useMutation({
    mutationFn: () => empresasService.updateDespacho(empresa.id, { modoDespacho: modo, datosDespachoObligatorios: obligatorios }),
    onSuccess: () => {
      toast.success('Configuración de despacho guardada')
      queryClient.invalidateQueries({ queryKey: empresasKeys.detail(empresa.id) })
      // La empresa editada puede ser la activa: las pantallas releen el modo.
      queryClient.invalidateQueries({ queryKey: ['config-despacho-actual'] })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo guardar la configuración de despacho'),
  })

  const soloLectura = !puedeEscribir || mutation.isPending

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-base'>Despacho</CardTitle>
        <CardDescription>
          Con Packing List: el despacho exige el Packing List conciliado (lo habitual). Con datos de la Recepción: los
          datos de despacho de cada pallet se cargan en la Recepción con un template Recepción + Despacho, no se exige
          Packing List y la Guía de Despacho del Embarque queda desactivada.
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-5'>
        <div className='space-y-2'>
          <Label>Modo de despacho</Label>
          <Select value={modo} onValueChange={(v) => setModo(v as Modo)} disabled={soloLectura}>
            <SelectTrigger className='w-full sm:w-80'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='PACKING_LIST'>Con Packing List</SelectItem>
              <SelectItem value='RECEPCION'>Con datos de la Recepción (sin Packing List)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {modo === 'RECEPCION' && (
          <div className='space-y-2'>
            <Label>Datos de despacho obligatorios al cargar la Recepción</Label>
            <p className='text-muted-foreground text-xs'>Los no marcados son opcionales.</p>
            <div className='flex flex-wrap gap-x-6 gap-y-2'>
              {DATOS.map((d) => (
                <label key={d.clave} className='flex items-center gap-2 text-sm'>
                  <Checkbox
                    checked={obligatorios.includes(d.clave)}
                    disabled={soloLectura}
                    onCheckedChange={(val) =>
                      setObligatorios((prev) => (val ? [...new Set([...prev, d.clave])] : prev.filter((x) => x !== d.clave)))
                    }
                  />
                  {d.etiqueta}
                </label>
              ))}
            </div>
          </div>
        )}

        {puedeEscribir && (
          <div className='flex justify-end'>
            <Button type='button' disabled={mutation.isPending} onClick={() => mutation.mutate()}>
              Guardar despacho
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

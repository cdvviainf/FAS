'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Combobox } from '@/components/ui/combobox'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { embarquesService } from '../service'
import { embarquesKeys } from '../queries'
import type { EmbarqueDetalle } from '../types'

// Partes y condiciones comerciales del Embarque (2026-12-07): se copian desde
// el Cierre al generar el Embarque y se corrigen acá — en el Cierre pueden
// quedar "A la orden" / "Por definir" y bloquearse después. Los del Embarque son
// los oficiales para su documentación (Instructivo, Packing List, Proforma,
// Factura DTE 110, Guía 52, reserva AGL360).

const ITEM = 'VENTAS_EMBARQUES'
const NINGUNO = '__NINGUNO__'

type Campo = 'exportadorId' | 'consignatarioId' | 'notifyId' | 'clausulaVentaId' | 'modalidadVentaId' | 'tipoFleteId'
type Opcion = { id: number; label: string }

const aTexto = (id: number | null | undefined) => (id != null ? String(id) : NINGUNO)
const aId = (v: string) => (v === NINGUNO || v === '' ? null : Number(v))

export function DatosComercialesCard({ embarque }: { embarque: EmbarqueDetalle }) {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const queryClient = useQueryClient()

  const [valores, setValores] = useState<Record<Campo, string>>({
    exportadorId: aTexto(embarque.exportadorId),
    consignatarioId: aTexto(embarque.consignatarioId),
    notifyId: aTexto(embarque.notifyId),
    clausulaVentaId: aTexto(embarque.clausulaVentaId),
    modalidadVentaId: aTexto(embarque.modalidadVentaId),
    tipoFleteId: aTexto(embarque.tipoFleteId),
  })
  const set = (campo: Campo) => (v: string) => setValores((s) => ({ ...s, [campo]: v || NINGUNO }))

  const { data: opcionesData, isError } = useQuery({
    queryKey: ['embarques', 'opciones-comerciales', embarque.id],
    queryFn: () => embarquesService.opcionesComerciales(embarque.id),
    staleTime: 60_000,
  })
  const op = opcionesData?.data

  const guardar = useMutation({
    mutationFn: () =>
      embarquesService.guardarDatosComerciales(embarque.id, {
        exportadorId: aId(valores.exportadorId),
        consignatarioId: aId(valores.consignatarioId),
        notifyId: aId(valores.notifyId),
        clausulaVentaId: aId(valores.clausulaVentaId),
        modalidadVentaId: aId(valores.modalidadVentaId),
        tipoFleteId: aId(valores.tipoFleteId),
      }),
    onSuccess: () => {
      toast.success('Partes y condiciones comerciales guardadas')
      queryClient.invalidateQueries({ queryKey: embarquesKeys.detail(embarque.id) })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al guardar'),
  })

  const entidad = (e: { id: number; razonSocial: string; descripcion: string }): Opcion => ({
    id: e.id,
    label: e.razonSocial || e.descripcion,
  })
  const mant = (m: { id: number; descripcion: string }): Opcion => ({ id: m.id, label: m.descripcion })

  // Opciones + "Sin definir" + el valor vigente aunque ya no esté en la lista
  // (ej. un Notify que salió de la ficha del cliente) para no perderlo al guardar.
  function opciones(lista: Opcion[], vigente: Opcion | null): { value: string; label: string }[] {
    const base = lista.map((o) => ({ value: String(o.id), label: o.label }))
    if (vigente && !base.some((o) => o.value === String(vigente.id))) {
      base.unshift({ value: String(vigente.id), label: `${vigente.label} (no vigente en la lista)` })
    }
    return [{ value: NINGUNO, label: '— Sin definir —' }, ...base]
  }

  const esNacional = embarque.notaVenta.tipoVenta === 'NACIONAL'
  const campos: Array<{
    campo: Campo
    label: string
    opciones: { value: string; label: string }[]
    ayuda?: string
  }> = [
    {
      campo: 'exportadorId',
      label: 'Exportador',
      opciones: opciones((op?.exportadores ?? []).map(entidad), embarque.exportador ? entidad(embarque.exportador) : null),
      ayuda: esNacional ? 'Venta nacional: en el Instructivo el exportador es el cliente.' : undefined,
    },
    {
      campo: 'consignatarioId',
      label: 'Consignatario',
      opciones: opciones((op?.consignatarios ?? []).map(entidad), embarque.consignatario ? entidad(embarque.consignatario) : null),
      ayuda: 'Del cliente del Cierre (su ficha).',
    },
    {
      campo: 'notifyId',
      label: 'Notify',
      opciones: opciones((op?.notifies ?? []).map(entidad), embarque.notify ? entidad(embarque.notify) : null),
      ayuda: 'Del cliente del Cierre (su ficha).',
    },
    {
      campo: 'clausulaVentaId',
      label: 'Cláusula de Venta (Incoterm)',
      opciones: opciones((op?.clausulasVenta ?? []).map(mant), embarque.clausulaVenta ? mant(embarque.clausulaVenta) : null),
      ayuda: 'Define si la Proforma/Factura exigen Flete y Seguro.',
    },
    {
      campo: 'modalidadVentaId',
      label: 'Modalidad de Venta',
      opciones: opciones((op?.modalidadesVenta ?? []).map(mant), embarque.modalidadVenta ? mant(embarque.modalidadVenta) : null),
    },
    {
      campo: 'tipoFleteId',
      label: 'Tipo de Flete',
      opciones: opciones((op?.tiposFlete ?? []).map(mant), embarque.tipoFlete ? mant(embarque.tipoFlete) : null),
    },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-sm'>Partes y condiciones comerciales</CardTitle>
        <p className='text-muted-foreground text-xs'>
          Copiadas del Cierre Comercial al generar el Embarque. Se pueden completar o corregir acá aunque el Cierre esté
          cerrado; los del Embarque son los oficiales para toda su documentación.
        </p>
      </CardHeader>
      <CardContent className='space-y-4'>
        {isError && <p className='text-destructive text-xs'>No se pudieron cargar las opciones.</p>}
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'>
          {campos.map((c) => (
            <div key={c.campo} className='space-y-1.5'>
              <Label>{c.label}</Label>
              <Combobox
                value={valores[c.campo]}
                onChange={set(c.campo)}
                placeholder='Seleccionar...'
                searchPlaceholder='Buscar...'
                options={c.opciones}
                disabled={!puedeEscribir}
              />
              {c.ayuda && <p className='text-muted-foreground text-xs'>{c.ayuda}</p>}
            </div>
          ))}
        </div>
        {puedeEscribir && (
          <Button onClick={() => guardar.mutate()} isLoading={guardar.isPending} size='sm'>
            <Icons.check className='mr-1 h-4 w-4' /> Guardar partes y condiciones
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

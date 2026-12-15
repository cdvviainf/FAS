'use client'

import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'next/navigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { embarqueDetailOptions } from '../queries'
import { SeleccionarPalletsTab } from './seleccionar-pallets-tab'
import { DespacharTab } from './despachar-tab'
import { SolicitudReservaTab } from './solicitud-reserva-tab'
import { ReclamosTab } from './reclamos-tab'
import { GenerarInstructivosTab } from './generar-instructivos-tab'
import { ReservaInfoBaseCard } from './reserva-info-base-card'
import { Icons } from '@/components/icons'
import { formatFechaCorta } from '@/lib/format'
import { BotonVerPdf } from '@/features/documentos/components/boton-ver-pdf'

export function EmbarqueDetailClient({ embarqueId }: { embarqueId: number }) {
  const searchParams = useSearchParams()
  const tabInicial = searchParams.get('tab') ?? 'espacio'

  const { data, isPending } = useQuery(embarqueDetailOptions(embarqueId))

  if (isPending || !data?.data) return <p className='text-sm text-muted-foreground'>Cargando...</p>
  const embarque = data.data

  // Embarque eliminado (2026-12-10): solo vista en pantalla. Se elimina solo
  // si no tenía pallets, reserva, instructivos, despacho ni documentos, así que
  // no hay pestañas operativas que mostrar: encabezado + información base, todo
  // deshabilitado.
  if (embarque.eliminadoEn) {
    return (
      <div className='max-w-[70rem] space-y-4'>
        <div>
          <h2 className='text-xl font-semibold'>Embarque {embarque.numeroInstructivo}</h2>
          <div className='flex items-center gap-2'>
            <p className='text-sm text-muted-foreground'>Cierre Comercial Folio {embarque.notaVenta.folio}</p>
            <BotonVerPdf tipo='cierre-comercial' id={embarque.notaVenta.id} titulo={`Cierre Comercial ${embarque.notaVenta.folio}`} etiqueta='Ver Cierre' />
          </div>
        </div>
        <div className='flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm'>
          <Icons.trash className='h-4 w-4 shrink-0' />
          <span>
            Este Embarque fue eliminado el {formatFechaCorta(embarque.eliminadoEn)}. Lo ves en modo solo lectura.
          </span>
        </div>
        <fieldset disabled className='m-0 border-0 p-0'>
          <ReservaInfoBaseCard embarque={embarque} />
        </fieldset>
      </div>
    )
  }

  return (
    // max-w-4xl (56rem) + 25% = max-w-[70rem] — vistas del Instructivo con
    // más campos de los que caben cómodamente en el ancho original.
    <div className='max-w-[70rem] space-y-4'>
      <div>
        <h2 className='text-xl font-semibold'>Embarque {embarque.numeroInstructivo}</h2>
        <div className='flex items-center gap-2'>
          <p className='text-sm text-muted-foreground'>Cierre Comercial Folio {embarque.notaVenta.folio}</p>
          <BotonVerPdf tipo='cierre-comercial' id={embarque.notaVenta.id} titulo={`Cierre Comercial ${embarque.notaVenta.folio}`} etiqueta='Ver Cierre' />
        </div>
      </div>

      <Tabs defaultValue={tabInicial}>
        <TabsList>
          <TabsTrigger value='espacio'>Solicitud de Reserva</TabsTrigger>
          <TabsTrigger value='pallets'>Seleccionar Pallets</TabsTrigger>
          <TabsTrigger value='instructivos'>Generar Instructivos</TabsTrigger>
          <TabsTrigger value='despacho'>Despachar</TabsTrigger>
          <TabsTrigger value='reclamos'>Reclamos</TabsTrigger>
        </TabsList>
        <TabsContent value='espacio'>
          <SolicitudReservaTab embarque={embarque} />
        </TabsContent>
        <TabsContent value='pallets'>
          <SeleccionarPalletsTab embarque={embarque} />
        </TabsContent>
        <TabsContent value='instructivos'>
          <GenerarInstructivosTab embarque={embarque} />
        </TabsContent>
        <TabsContent value='despacho'>
          <DespacharTab embarque={embarque} />
        </TabsContent>
        <TabsContent value='reclamos'>
          <ReclamosTab embarque={embarque} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

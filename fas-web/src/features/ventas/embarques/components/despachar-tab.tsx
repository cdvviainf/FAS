'use client'

import { useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { isHTTPError } from 'ky'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { templatesCargaService } from '@/features/templates-carga/service'
import { embarquesService } from '../service'
import { embarquesKeys } from '../queries'
import { estaDespachado } from '../types'
import type { EmbarqueDetalle } from '../types'
import { GuiaDespachoSection } from './guia-despacho-section'
import { useConfigDespacho } from '@/hooks/use-config-despacho'

const ITEM = 'VENTAS_EMBARQUES'
const ACCEPT_PACKING_LIST = '.xlsx'

// Mismo criterio que recepcion-form.tsx: el motor junta TODAS las
// diferencias de la etapa que abortó en `error.details.diferencias`, un
// toast de una línea no alcanza.
function diferenciasDelError(err: unknown): string[] {
  if (!isHTTPError(err)) return []
  const data = err.data as { error?: { details?: { diferencias?: unknown } } } | undefined
  const diferencias = data?.error?.details?.diferencias
  return Array.isArray(diferencias) ? diferencias.filter((d): d is string => typeof d === 'string') : []
}

// "Anular Despacho" (2026-09-22, decisión de negocio Christian) — soft
// delete de la confirmación: no desvincula pallets (siguen reservados/
// seleccionados), pero borra los Instructivos por Planta y la reconciliación
// de Packing List vigente (ambos derivados de un despacho que ya no es
// válido). Confirmación explícita porque, aunque no toca los pallets, sí
// tiene efecto real y visible en otras dos pestañas.
function AnularDespachoDialog({
  embarque,
  open,
  onOpenChange,
}: {
  embarque: EmbarqueDetalle
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => embarquesService.anularDespacho(embarque.id),
    onSuccess: () => {
      toast.success('Despacho anulado')
      queryClient.invalidateQueries({ queryKey: embarquesKeys.detail(embarque.id) })
      onOpenChange(false)
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo anular el despacho'),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>Anular Despacho</DialogTitle>
          <DialogDescription>
            Los {embarque.pallets.length} pallet{embarque.pallets.length === 1 ? '' : 's'} de este Embarque
            seguirán reservados/seleccionados — no se devuelven al stock automáticamente. Se eliminarán los
            Instructivos por Planta generados y la reconciliación de Packing List vigente; deberás rehacerlos
            antes de volver a despachar.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type='button' variant='outline' onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type='button' variant='destructive' isLoading={mutation.isPending} onClick={() => mutation.mutate()}>
            <Icons.xCircle className='mr-1 h-4 w-4' /> Anular Despacho
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function DespacharTab({ embarque }: { embarque: EmbarqueDetalle }) {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const { modo: modoDespacho } = useConfigDespacho()
  const sinPackingList = modoDespacho === 'RECEPCION'
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [templateCargaId, setTemplateCargaId] = useState<string>('')
  const [erroresCarga, setErroresCarga] = useState<{ mensaje: string; diferencias: string[] } | null>(null)
  const [anulando, setAnulando] = useState(false)

  const despachado = estaDespachado(embarque)

  const { data: templatesData } = useQuery({
    queryKey: ['templates-carga', 'PACKING_LIST'],
    queryFn: () => templatesCargaService.list({ tipo: 'PACKING_LIST' }),
    enabled: !despachado,
  })
  const templates = templatesData?.data ?? []

  const invalidar = () => queryClient.invalidateQueries({ queryKey: embarquesKeys.detail(embarque.id) })

  const subirPackingListMutation = useMutation({
    mutationFn: (archivo: File) => embarquesService.subirPackingList(embarque.id, Number(templateCargaId), archivo),
    onSuccess: (res) => {
      setErroresCarga(null)
      invalidar()
      toast[res.data.estado === 'OK' ? 'success' : 'warning'](
        res.data.estado === 'OK' ? 'Packing List reconciliado sin diferencias' : 'El Packing List tiene discrepancias — revísalas abajo',
      )
    },
    onError: (e: Error) => {
      const diferencias = diferenciasDelError(e)
      if (diferencias.length > 0) {
        setErroresCarga({ mensaje: e.message, diferencias })
      } else {
        toast.error(e.message || 'Error al subir el Packing List')
      }
    },
  })

  const despacharMutation = useMutation({
    mutationFn: () => embarquesService.despachar(embarque.id),
    onSuccess: () => {
      toast.success('Despacho confirmado')
      invalidar()
    },
    onError: (e: Error) => toast.error(e.message || 'Error al confirmar el despacho'),
  })

  const eliminarPackingListMutation = useMutation({
    mutationFn: (packingListId: number) => embarquesService.eliminarPackingList(embarque.id, packingListId),
    onSuccess: () => {
      toast.success('Archivo de Packing List eliminado')
      invalidar()
    },
    onError: (e: Error) => toast.error(e.message || 'Error al eliminar el archivo'),
  })

  function agregarArchivo(files: FileList | null) {
    if (!files || files.length === 0) return
    const f = files[0]
    if (inputRef.current) inputRef.current.value = ''
    if (!templateCargaId) {
      toast.error('Elige un Template de Carga antes de subir el archivo')
      return
    }
    setErroresCarga(null)
    subirPackingListMutation.mutate(f)
  }

  if (despachado) {
    return (
      <div className='space-y-4'>
        <div className='space-y-2 rounded-md border border-dashed p-6 text-center'>
          <Badge>Despachado</Badge>
          <p className='text-muted-foreground text-sm'>
            Confirmado el {new Date(embarque.despachadoEn!).toLocaleString('es-CL')}
            {embarque.despachadoPor ? ` — ${embarque.despachadoPor}` : ''}
          </p>
          {puedeEscribir && (
            <Button type='button' variant='outline' size='sm' onClick={() => setAnulando(true)}>
              <Icons.xCircle className='mr-1 h-4 w-4' /> Anular Despacho
            </Button>
          )}
        </div>
        {/* Modo RECEPCION (2026-12-20): sin Guía de Despacho del Embarque. */}
        {!sinPackingList && <GuiaDespachoSection embarqueId={embarque.id} />}
        {embarque.packingLists.map((pl) => (
          <div key={pl.id} className='flex items-center gap-2 rounded-md border p-3 text-sm'>
            <Icons.paperclip className='text-muted-foreground h-4 w-4 shrink-0' />
            <button
              type='button'
              onClick={() => embarquesService.descargarPackingList(embarque.id, pl.id, pl.nombreArchivo).catch((err: Error) => toast.error(err.message || 'No se pudo descargar el Packing List'))}
              className='underline underline-offset-2'
            >
              {pl.nombreArchivo}
            </button>
            <span className='text-muted-foreground text-xs'>
              {pl.numerosPallet.length} pallets — reconciliado
              {pl.termografos.length > 0 ? ` · Termógrafo: ${pl.termografos.join(', ')}` : ''}
            </span>
          </div>
        ))}
        <AnularDespachoDialog embarque={embarque} open={anulando} onOpenChange={setAnulando} />
      </div>
    )
  }

  const cobertura = embarque.packingListCobertura
  // Modo RECEPCION (2026-12-20, empresas.md "Fase 2"): no se exige Packing
  // List; el backend valida que cada pallet traiga los datos obligatorios.
  const puedeDespachar = sinPackingList || cobertura.completo

  return (
    <div className='space-y-4'>
      {embarque.despachoAnuladoEn && (
        <p className='text-muted-foreground rounded-md border border-dashed p-3 text-center text-xs'>
          Despacho anulado el {new Date(embarque.despachoAnuladoEn).toLocaleString('es-CL')}
          {embarque.despachoAnuladoPor ? ` — ${embarque.despachoAnuladoPor}` : ''} — reconcilia el Packing List de
          nuevo antes de volver a despachar.
        </p>
      )}
      <div className='space-y-3 rounded-md border p-6'>
        <p className='text-muted-foreground text-center text-sm'>
          {embarque.pallets.length} pallet{embarque.pallets.length === 1 ? '' : 's'} reservado
          {embarque.pallets.length === 1 ? '' : 's'} a este Embarque.
        </p>
        {sinPackingList && (
          <p className='text-muted-foreground text-center text-xs'>
            Esta empresa despacha con los datos de la Recepción: no se exige Packing List. Al confirmar se verifica que
            cada pallet tenga los datos de despacho obligatorios.
          </p>
        )}
        {puedeEscribir && !sinPackingList && (
          <div className='space-y-2'>
            <Label>Packing List</Label>
            <p className='text-muted-foreground text-xs'>
              Sube el/los Excel de Packing List de la planta para reconciliar los pallets antes de despachar. Puedes
              cargar varios archivos parciales; el despacho se habilita cuando entre todos cubren los pallets reservados
              (todo o nada, compras.md §9.3).
            </p>
            <div className='flex flex-wrap items-center gap-2'>
              <Select value={templateCargaId} onValueChange={setTemplateCargaId}>
                <SelectTrigger className='w-64'>
                  <SelectValue placeholder='Template de Carga' />
                </SelectTrigger>
                <SelectContent>
                  {templates.map((t) => (
                    <SelectItem key={t.id} value={String(t.id)}>
                      {t.codigo} — {t.descripcion}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <input
                ref={inputRef}
                type='file'
                accept={ACCEPT_PACKING_LIST}
                className='hidden'
                onChange={(e) => agregarArchivo(e.target.files)}
              />
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={!templateCargaId || subirPackingListMutation.isPending}
                isLoading={subirPackingListMutation.isPending}
                onClick={() => inputRef.current?.click()}
              >
                <Icons.upload className='mr-1 h-4 w-4' /> Subir Excel
              </Button>
              {/* Formato base para ingresar el Packing List: baja el Excel del
                  template seleccionado para llenarlo y subirlo (2026-10-27).
                  Desde 2026-12-03 viene GUIADO por los pallets reservados: sin
                  N° de pallet, cajas ni fecha; especie, variedad, categoría,
                  calibre, artículo, productor y etiqueta precargados si hay un
                  solo valor, o con lista desplegable si hay varios. */}
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={!templateCargaId}
                title='Descarga el Excel del template: precarga los datos que se repiten en todos los pallets del embarque y limita los demás a los valores posibles'
                onClick={() => {
                  const t = templates.find((x) => x.id === Number(templateCargaId))
                  if (!t) { toast.error('Selecciona un Template de Carga'); return }
                  // Formato específico del embarque: guiado por los pallets
                  // reservados; la columna Emisor trae el dropdown de
                  // productores/plantas del embarque + la empresa.
                  embarquesService
                    .descargarFormatoPackingList(embarque.id, t.id, `formato-packing-list-${embarque.numeroInstructivo || t.codigo}.xlsx`)
                    .catch((e: Error) => toast.error(e.message || 'No se pudo descargar el formato base'))
                }}
              >
                <Icons.download className='mr-1 h-4 w-4' /> Descargar formato base
              </Button>
            </div>
            <p className='text-muted-foreground text-xs'>Solo .xlsx. Máx. 10 MB.</p>
          </div>
        )}

        {erroresCarga && (
          <div className='space-y-1.5 rounded-md border border-destructive/40 bg-destructive/5 p-3'>
            <p className='text-destructive text-sm font-medium'>{erroresCarga.mensaje}</p>
            <ul className='list-disc space-y-0.5 pl-4 text-xs text-destructive/90'>
              {erroresCarga.diferencias.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </div>
        )}

        {embarque.packingLists.length > 0 && (
          <div className='space-y-2'>
            <div className='flex items-center justify-between text-xs'>
              <span className='text-muted-foreground'>
                Cobertura: {cobertura.cubiertos} / {cobertura.totalReservados} pallets ({embarque.packingLists.length} archivo
                {embarque.packingLists.length === 1 ? '' : 's'})
              </span>
              {cobertura.completo ? (
                <span className='font-medium text-emerald-700'>Completo</span>
              ) : (
                <span className='font-medium text-amber-700'>Incompleto</span>
              )}
            </div>
            {embarque.packingLists.map((pl) => {
              const ok = pl.estado === 'OK'
              return (
                <div
                  key={pl.id}
                  className={`space-y-1.5 rounded-md border p-3 ${ok ? 'border-emerald-600/40 bg-emerald-600/5' : 'border-amber-600/40 bg-amber-600/5'}`}
                >
                  <div className='flex items-center gap-2'>
                    {ok ? (
                      <Icons.check className='h-4 w-4 shrink-0 text-emerald-600' />
                    ) : (
                      <Icons.alertCircle className='h-4 w-4 shrink-0 text-amber-600' />
                    )}
                    <button
                      type='button'
                      onClick={() => embarquesService.descargarPackingList(embarque.id, pl.id, pl.nombreArchivo).catch((err: Error) => toast.error(err.message || 'No se pudo descargar el Packing List'))}
                      className='text-sm underline underline-offset-2'
                    >
                      {pl.nombreArchivo}
                    </button>
                    <span className='text-muted-foreground text-xs'>
                      {pl.numerosPallet.length} pallet{pl.numerosPallet.length === 1 ? '' : 's'} · {new Date(pl.cargadoEn).toLocaleString('es-CL')}
                      {pl.termografos.length > 0 ? ` · Termógrafo: ${pl.termografos.join(', ')}` : ''}
                    </span>
                    {puedeEscribir && !despachado && (
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='ml-auto h-7 w-7'
                        onClick={() => eliminarPackingListMutation.mutate(pl.id)}
                        disabled={eliminarPackingListMutation.isPending}
                      >
                        <Icons.trash className='h-4 w-4' />
                      </Button>
                    )}
                  </div>
                  {ok ? (
                    <p className='text-xs text-emerald-700'>Sin discrepancias en los pallets de este archivo.</p>
                  ) : (
                    <ul className='list-disc space-y-0.5 pl-4 text-xs text-amber-800'>
                      {pl.discrepancias.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {puedeEscribir && (
          <div className='flex justify-center'>
            <Button
              type='button'
              onClick={() => despacharMutation.mutate()}
              disabled={embarque.pallets.length === 0 || !puedeDespachar || despacharMutation.isPending}
              isLoading={despacharMutation.isPending}
            >
              <Icons.check className='mr-1 h-4 w-4' /> Confirmar Despacho
            </Button>
          </div>
        )}
        {!puedeDespachar && (
          <p className='text-muted-foreground text-center text-xs'>
            {cobertura.hayDiscrepancia
              ? 'Hay archivos con discrepancias — corrígelos antes de despachar.'
              : 'El Packing List aún no cubre todos los pallets reservados — carga el/los archivo(s) restante(s).'}
          </p>
        )}
      </div>
    </div>
  )
}

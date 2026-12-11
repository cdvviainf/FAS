'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { abrirRevision, type PantallaRevision } from '@agtechlive/data-norm/navegador'
import { isHTTPError } from 'ky'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Icons } from '@/components/icons'
import { recepcionesKeys } from '@/features/compras/recepciones/queries'
import { cargaAsistidaKeys, cargaAsistidaService, type SesionCarga } from '../service'
import { ResultadoSesion } from './resultado-sesion'

// Ventana de carga asistida (Docs/carga-asistida/fas-integracion.md §5.2 paso 5):
// un diálogo casi a pantalla completa sobre la Recepción, con un encabezado de
// FAS y la pantalla de revisión de DataNorm (iframe vía abrirRevision). FAS no
// construye la grilla: el usuario sube el archivo, corrige y confirma allá.
// "Guardar y salir" (DataNorm 0.8.0) deja la revisión guardada 7 días: la
// ventana se cierra y la Recepción ofrece "Continuar revisión" (reabre la misma
// revisión con un token nuevo; el backend llama reabrirSesionRevision).

type Fase = 'ABRIENDO' | 'REVISION' | 'CARGANDO' | 'FIN' | 'ERROR_APERTURA' | 'REVISION_NO_EDITABLE'

function codigoError(e: unknown): string | undefined {
  return isHTTPError(e) ? (e.data as { error?: { code?: string } } | undefined)?.error?.code : undefined
}

function fechaHora(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : ''
}

interface Props {
  recepcionId: number
  resumenCabecera: string
  open: boolean
  onClose: () => void
}

export function CargaAsistidaVentana({ recepcionId, resumenCabecera, open, onClose }: Props) {
  const queryClient = useQueryClient()
  const contenedorRef = useRef<HTMLDivElement>(null)
  const pantallaRef = useRef<PantallaRevision | null>(null)
  const [fase, setFase] = useState<Fase>('ABRIENDO')
  const [sesionId, setSesionId] = useState<number | null>(null)
  const [errorApertura, setErrorApertura] = useState<string | null>(null)
  // Cada "Reintentar" / "Cargar de nuevo" vuelve a pedir la apertura.
  const [intento, setIntento] = useState(0)
  // onClose del padre puede cambiar en cada render: se lee desde un ref para
  // no reabrir la sesión de DataNorm por eso.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  // Abre (o retoma) la sesión y monta la pantalla de DataNorm al abrir la ventana.
  useEffect(() => {
    if (!open) return
    let cancelado = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFase('ABRIENDO')
    setErrorApertura(null)
    cargaAsistidaService
      .abrir(recepcionId)
      .then(({ data }) => {
        if (cancelado || !contenedorRef.current) return
        setSesionId(data.sesion.id)
        setFase('REVISION')
        pantallaRef.current = abrirRevision({
          url: data.url,
          token: data.token,
          contenedor: contenedorRef.current,
          alturaMinima: 560,
          onConfirmado: () => {
            setFase('CARGANDO')
          },
          onGuardado: () => {
            // "Guardar y salir": el avance queda en DataNorm (7 días sin
            // confirmar). La sesión sigue EN_REVISION en FAS.
            pantallaRef.current?.cerrar()
            pantallaRef.current = null
            const hasta = fechaHora(data.sesion.revisionVenceEn)
            toast.success(`Revisión guardada${hasta ? ` (vigente hasta el ${hasta})` : ''}. Puede continuarla desde la Recepción.`)
            queryClient.invalidateQueries({ queryKey: cargaAsistidaKeys.sesiones(recepcionId) })
            onCloseRef.current()
          },
          onCancelado: () => {
            cargaAsistidaService
              .descartar(data.sesion.id)
              .catch(() => undefined)
              .finally(() => {
                queryClient.invalidateQueries({ queryKey: cargaAsistidaKeys.sesiones(recepcionId) })
                onCloseRef.current()
              })
          },
        })
      })
      .catch((e: Error) => {
        if (cancelado) return
        setErrorApertura(e.message || 'No se pudo abrir la carga asistida')
        // La revisión guardada venció o fue cancelada: la sesión quedó
        // descartada y se ofrece volver a subir el archivo.
        setFase(codigoError(e) === 'REVISION_NO_EDITABLE' ? 'REVISION_NO_EDITABLE' : 'ERROR_APERTURA')
        queryClient.invalidateQueries({ queryKey: cargaAsistidaKeys.sesiones(recepcionId) })
      })
    return () => {
      cancelado = true
      pantallaRef.current?.cerrar()
      pantallaRef.current = null
    }
  }, [open, recepcionId, queryClient, intento])

  // Tras confirmar en DataNorm, FAS carga las líneas en segundo plano: se
  // consulta el estado de la sesión hasta CARGADA o ERROR.
  const { data: sesionData } = useQuery({
    queryKey: cargaAsistidaKeys.sesion(sesionId ?? 0),
    queryFn: () => cargaAsistidaService.obtenerSesion(sesionId!),
    enabled: open && fase === 'CARGANDO' && sesionId != null,
    refetchInterval: (q) => {
      const estado = q.state.data?.data.estado
      return estado === 'CARGADA' || estado === 'ERROR' || estado === 'DESCARTADA' ? false : 2000
    },
  })
  const sesion: SesionCarga | undefined = sesionData?.data

  useEffect(() => {
    if (fase !== 'CARGANDO' || !sesion) return
    if (sesion.estado === 'CARGADA') {
      toast.success(`Líneas cargadas (${sesion.codigo})`)
      queryClient.invalidateQueries({ queryKey: recepcionesKeys.all })
      queryClient.invalidateQueries({ queryKey: cargaAsistidaKeys.sesiones(recepcionId) })
      onCloseRef.current()
    } else if (sesion.estado === 'ERROR' || sesion.estado === 'DESCARTADA') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFase('FIN')
      queryClient.invalidateQueries({ queryKey: recepcionesKeys.all })
      queryClient.invalidateQueries({ queryKey: cargaAsistidaKeys.sesiones(recepcionId) })
    }
  }, [fase, sesion, queryClient, recepcionId])

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className='flex h-[92vh] max-w-[96vw] flex-col gap-3 sm:max-w-[96vw]'>
        <DialogHeader>
          <DialogTitle>Carga asistida</DialogTitle>
          <DialogDescription>{resumenCabecera}</DialogDescription>
        </DialogHeader>

        {fase === 'ABRIENDO' && <p className='text-sm text-muted-foreground'>Abriendo la carga asistida…</p>}
        {fase === 'ERROR_APERTURA' && (
          <div className='space-y-3'>
            <p className='text-sm text-destructive'>{errorApertura}</p>
            <div className='flex gap-2'>
              <Button variant='outline' onClick={onClose}>Cerrar</Button>
              <Button onClick={() => setIntento((n) => n + 1)}>Reintentar</Button>
            </div>
          </div>
        )}
        {fase === 'REVISION_NO_EDITABLE' && (
          <div className='space-y-3'>
            <p className='text-sm text-destructive'>{errorApertura}</p>
            <div className='flex gap-2'>
              <Button variant='outline' onClick={onClose}>Cerrar</Button>
              <Button onClick={() => setIntento((n) => n + 1)}>
                <Icons.upload className='mr-1 h-4 w-4' /> Cargar el archivo de nuevo
              </Button>
            </div>
          </div>
        )}
        {fase === 'CARGANDO' && (
          <p className='flex items-center gap-2 text-sm text-muted-foreground'>
            <Icons.spinner className='h-4 w-4 animate-spin' /> Cargando las líneas en la Recepción…
          </p>
        )}
        {fase === 'FIN' && sesion && (
          <div className='space-y-3'>
            <ResultadoSesion sesion={sesion} />
            <Button variant='outline' onClick={onClose}>Cerrar</Button>
          </div>
        )}

        <div
          ref={contenedorRef}
          className={fase === 'REVISION' || fase === 'ABRIENDO' ? 'min-h-0 flex-1 overflow-auto rounded-md border' : 'hidden'}
        />
      </DialogContent>
    </Dialog>
  )
}

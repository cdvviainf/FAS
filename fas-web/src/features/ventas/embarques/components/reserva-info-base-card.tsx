'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Combobox } from '@/components/ui/combobox'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { createMantenedorService } from '@/features/mantenedor-simple/service'
import { semanaISO } from '@/lib/format'
import { embarquesService } from '../service'
import { embarquesKeys } from '../queries'
import type { EmbarqueDetalle } from '../types'

const ITEM = 'VENTAS_EMBARQUES'
const NINGUNO = '__NINGUNO__'
const tiposContenedorService = createMantenedorService('tipos-contenedor')
const puertosService = createMantenedorService('puertos')
const paisesService = createMantenedorService('paises')

function especiesDistintas(embarque: EmbarqueDetalle): string {
  const set = new Set(embarque.notaVenta.detalles.map((d) => d.especie.descripcion))
  return set.size > 0 ? [...set].join(', ') : '—'
}

export function ReservaInfoBaseCard({ embarque }: { embarque: EmbarqueDetalle }) {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const queryClient = useQueryClient()

  const [fechaCompromiso, setFechaCompromiso] = useState(embarque.fechaCompromiso ? embarque.fechaCompromiso.slice(0, 10) : '')
  const [temperatura, setTemperatura] = useState(embarque.temperatura != null ? String(embarque.temperatura) : '')
  const [cbm, setCbm] = useState(embarque.cbm != null ? String(embarque.cbm) : '')
  const [tipoContenedorId, setTipoContenedorId] = useState<string>(
    embarque.tipoContenedorId != null ? String(embarque.tipoContenedorId) : NINGUNO,
  )
  // País y Puerto de Destino (2026-12-07): nacen copiados del Cierre y se
  // corrigen acá; los del Embarque son los oficiales para toda la documentación.
  const [paisDestinoId, setPaisDestinoId] = useState<string>(
    String(embarque.paisDestinoId ?? embarque.notaVenta.paisDestino?.id ?? ''),
  )
  const [puertoDestinoId, setPuertoDestinoId] = useState<string>(
    embarque.puertoDestinoId != null ? String(embarque.puertoDestinoId) : NINGUNO,
  )
  const paisCierre = embarque.notaVenta.paisDestino
  const puertoCierre = embarque.notaVenta.puertoDestino
  const paisDifiere = paisDestinoId !== '' && (paisCierre?.id ?? null) !== Number(paisDestinoId)
  const puertoDifiere = (puertoCierre?.id ?? null) !== (puertoDestinoId !== NINGUNO ? Number(puertoDestinoId) : null)
  const cambiarPais = (v: string) => {
    if (v === paisDestinoId) return
    setPaisDestinoId(v)
    // El puerto depende del país: al cambiar el país hay que elegirlo de nuevo.
    setPuertoDestinoId(NINGUNO)
  }

  // Tipo de Contenedor (2026-11-26): reemplaza al Tipo de BL, que se define en
  // el Cierre Comercial. Para AGL360 se traduce vía Integraciones.
  const { data: tiposContenedor } = useQuery({
    queryKey: ['tipos-contenedor-options'],
    queryFn: () => tiposContenedorService.list({ limit: 200 }),
    staleTime: 5 * 60_000,
  })
  const { data: paises, isError: errorPaises } = useQuery({
    queryKey: ['paises-options-embarque'],
    queryFn: () => paisesService.list({ limit: 500 }),
    staleTime: 5 * 60_000,
  })
  const opcionesPais = (paises?.data ?? []).map((p) => ({ value: String(p.id), label: p.descripcion }))
  // El país vigente siempre debe poder mostrarse, aunque no venga en la lista.
  const paisVigente = embarque.paisDestino ?? paisCierre
  if (paisVigente && !opcionesPais.some((o) => o.value === String(paisVigente.id))) {
    opcionesPais.unshift({ value: String(paisVigente.id), label: paisVigente.descripcion })
  }

  // Puertos del País de Destino elegido (mismo criterio que el Cierre).
  const { data: puertos, isError: errorPuertos } = useQuery({
    queryKey: ['puertos-options-embarque', paisDestinoId],
    queryFn: () => puertosService.list({ limit: 500, paisId: Number(paisDestinoId) }),
    staleTime: 60_000,
    enabled: paisDestinoId !== '',
  })
  const opcionesPuerto = [...(puertos?.data ?? [])]
  // El puerto vigente siempre debe poder mostrarse si es del país elegido.
  if (
    embarque.puertoDestino &&
    String(embarque.paisDestinoId ?? '') === paisDestinoId &&
    !opcionesPuerto.some((p) => p.id === embarque.puertoDestino!.id)
  ) {
    opcionesPuerto.unshift(embarque.puertoDestino as (typeof opcionesPuerto)[number])
  }

  const guardar = useMutation({
    mutationFn: () =>
      embarquesService.guardarDatosReservaBase(embarque.id, {
        fechaCompromiso: fechaCompromiso || null,
        temperatura: temperatura !== '' ? Math.trunc(Number(temperatura)) : null,
        cbm: cbm !== '' ? Math.trunc(Number(cbm)) : null,
        tipoContenedorId: tipoContenedorId !== NINGUNO ? Number(tipoContenedorId) : null,
        puertoDestinoId: puertoDestinoId !== NINGUNO ? Number(puertoDestinoId) : null,
        ...(paisDestinoId !== '' ? { paisDestinoId: Number(paisDestinoId) } : {}),
      }),
    onSuccess: () => {
      toast.success('Información de reserva guardada')
      queryClient.invalidateQueries({ queryKey: embarquesKeys.detail(embarque.id) })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al guardar'),
  })

  const semana = semanaISO(fechaCompromiso)

  return (
    <Card>
      <CardHeader><CardTitle className='text-sm'>Información base de la reserva</CardTitle></CardHeader>
      <CardContent className='space-y-4'>
        {/* Derivados de la Nota de Venta (solo lectura) */}
        <div className='grid grid-cols-2 gap-3'>
          <div>
            <p className='text-muted-foreground text-[10.5px] tracking-wide uppercase'>Tipo de Embarque</p>
            <p className='text-sm'>{embarque.notaVenta.tipoEmbarque?.descripcion ?? '—'}</p>
          </div>
          <div>
            <p className='text-muted-foreground text-[10.5px] tracking-wide uppercase'>Especie</p>
            <p className='text-sm'>{especiesDistintas(embarque)}</p>
          </div>
        </div>

        {/* Capturables */}
        <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
          <div className='col-span-2 space-y-1.5'>
            <Label>País de Destino</Label>
            <Combobox
              value={paisDestinoId}
              onChange={cambiarPais}
              placeholder='Seleccionar país...'
              searchPlaceholder='Buscar país...'
              options={opcionesPais}
              disabled={!puedeEscribir}
            />
            {errorPaises && <p className='text-destructive text-xs'>No se pudo cargar la lista de países.</p>}
            <p className='text-muted-foreground text-xs'>
              {paisDifiere
                ? `En el Cierre: ${paisCierre?.descripcion ?? 'sin país'}. Se usará el del Embarque.`
                : 'Copiado del Cierre Comercial.'}
            </p>
          </div>
          <div className='col-span-2 space-y-1.5'>
            <Label>Puerto de Destino</Label>
            <Select value={puertoDestinoId} onValueChange={setPuertoDestinoId} disabled={!puedeEscribir || paisDestinoId === ''}>
              <SelectTrigger><SelectValue placeholder='Seleccionar...' /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NINGUNO}>—</SelectItem>
                {opcionesPuerto.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>{p.descripcion}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errorPuertos && <p className='text-destructive text-xs'>No se pudo cargar la lista de puertos.</p>}
            {!errorPuertos && puertos && puertos.data.length === 0 && (
              <p className='text-destructive text-xs'>El País de Destino no tiene puertos cargados (Configuración → Puertos).</p>
            )}
            <p className='text-muted-foreground text-xs'>
              {puertoDifiere
                ? `En el Cierre: ${puertoCierre?.descripcion ?? 'sin puerto'}. Se usará el del Embarque en toda la documentación.`
                : 'Copiado del Cierre Comercial. El del Embarque es el oficial para toda la documentación.'}
            </p>
          </div>
          <div className='space-y-1.5'>
            <Label>Fecha de compromiso</Label>
            <Input type='date' value={fechaCompromiso} onChange={(e) => setFechaCompromiso(e.target.value)} disabled={!puedeEscribir} />
            {semana != null && <p className='text-muted-foreground text-xs'>Semana {semana}</p>}
          </div>
          <div className='space-y-1.5'>
            <Label>Temperatura (°C)</Label>
            <Input type='number' step='1' value={temperatura} onChange={(e) => setTemperatura(e.target.value)} disabled={!puedeEscribir} />
          </div>
          <div className='space-y-1.5'>
            <Label>CBM</Label>
            <Input type='number' step='1' min={0} value={cbm} onChange={(e) => setCbm(e.target.value)} disabled={!puedeEscribir} />
          </div>
          <div className='space-y-1.5'>
            <Label>Tipo de Contenedor</Label>
            <Select value={tipoContenedorId} onValueChange={setTipoContenedorId} disabled={!puedeEscribir}>
              <SelectTrigger><SelectValue placeholder='Seleccionar...' /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NINGUNO}>—</SelectItem>
                {(tiposContenedor?.data ?? []).map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>{t.descripcion}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {puedeEscribir && (
          <Button onClick={() => guardar.mutate()} isLoading={guardar.isPending} size='sm'>
            <Icons.check className='mr-1 h-4 w-4' /> Guardar información base
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

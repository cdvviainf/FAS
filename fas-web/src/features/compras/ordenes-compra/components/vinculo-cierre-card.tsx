'use client'

// Vínculo línea de OC ↔ línea del Cierre Comercial (2026-12-14).
// Caso real: la OC se arma sin Cierre (líneas a mano) y el Cierre se asocia
// después. Las líneas que calzan exacto con una única línea del Cierre se
// vinculan solas al guardar la cabecera; aquí se vinculan a mano las demás
// (o se corrige un vínculo). Va FUERA del fieldset de solo lectura del form:
// se permite en cualquier estado de la OC, incluida Recepcionada, porque el
// vínculo no cambia fruta, cajas ni precios. El backend valida todo bajo lock.

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatMonto } from '@/lib/format'
import { ordenesCompraKeys } from '../queries'
import { ordenesCompraService } from '../service'
import type { NotaVentaDetalleDisponibilidad, OrdenCompraLineaItem } from '../types'
import { lineaAdmiteVariedad, textoVariedades } from '@/lib/variedades-linea'
import { useReglasCalce } from '@/hooks/use-reglas-calce'

// Mismo criterio que el backend (diferenciasConLineaCierre): coincidencia exacta;
// la variedad debe estar entre las de la línea del Cierre (o ser "Todas").
// Reglas por empresa (2026-12-20): un campo inactivo en OC_CIERRE no se compara.
function calzaConCierre(
  l: OrdenCompraLineaItem,
  d: NotaVentaDetalleDisponibilidad,
  activo: (validacion: string, campo: string) => boolean,
): boolean {
  const calibresCierre = new Set(d.calibres.map((c) => c.calibre.id))
  return (
    l.especieId === d.especieId &&
    (!activo('OC_CIERRE', 'VARIEDAD') || lineaAdmiteVariedad(d, l.variedadId)) &&
    (!activo('OC_CIERRE', 'CATEGORIA') || (d.categoriaId != null && l.categoriaId === d.categoriaId)) &&
    l.articuloId === d.articuloId &&
    (!activo('OC_CIERRE', 'TIPO_PALLET') || l.tipoPalletId === d.tipoPalletId) &&
    (!activo('OC_CIERRE', 'CALIBRE') || l.calibres.every((c) => calibresCierre.has(c.calibre.id)))
  )
}

function describirDetalle(d: NotaVentaDetalleDisponibilidad): string {
  return `${textoVariedades(d)} · ${d.articulo.codigo} · ${d.categoria?.descripcion ?? '—'} (${formatMonto(d.cajasDisponibles, 0)} cj disp.)`
}

interface Props {
  ordenCompraId: number
  notaVentaId: number
  lineas: OrdenCompraLineaItem[]
  detallesCierre: NotaVentaDetalleDisponibilidad[]
  puedeEditar: boolean
}

export function VinculoCierreCard({ ordenCompraId, notaVentaId, lineas, detallesCierre, puedeEditar }: Props) {
  const queryClient = useQueryClient()
  const { activo } = useReglasCalce()
  const [seleccion, setSeleccion] = useState<Record<number, string>>({})

  const mutation = useMutation({
    mutationFn: ({ lineaId, notaVentaDetalleId }: { lineaId: number; notaVentaDetalleId: number | null }) =>
      ordenesCompraService.vincularLineaCierre(ordenCompraId, lineaId, notaVentaDetalleId),
    onSuccess: (_r, vars) => {
      toast.success(vars.notaVentaDetalleId == null ? 'Línea desvinculada del Cierre' : 'Línea vinculada al Cierre')
      setSeleccion((s) => {
        const next = { ...s }
        delete next[vars.lineaId]
        return next
      })
      queryClient.invalidateQueries({ queryKey: ordenesCompraKeys.detail(ordenCompraId) })
      queryClient.invalidateQueries({ queryKey: ['disponibilidad-cierre', notaVentaId] })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo actualizar el vínculo'),
  })

  const detallePorId = new Map(detallesCierre.map((d) => [d.id, d]))
  const sinVincular = lineas.filter((l) => l.notaVentaDetalleId == null).length

  return (
    <Card>
      <CardHeader>
        <CardTitle className='flex items-center gap-2'>
          Vínculo con el Cierre Comercial
          {sinVincular > 0 && <Badge variant='destructive'>{sinVincular} sin vincular</Badge>}
        </CardTitle>
        <p className='text-xs text-muted-foreground'>
          Una línea cuenta como cubierta en el Cierre (Estado OC) solo si está vinculada a una línea del Cierre. Solo se
          ofrecen las líneas del Cierre que coinciden exacto (especie, variedad, categoría, embalaje, tipo de pallet y
          calibres).
        </p>
      </CardHeader>
      <CardContent>
        <div className='overflow-x-auto rounded-md border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Línea de la OC</TableHead>
                <TableHead>Cajas</TableHead>
                <TableHead className='min-w-[320px]'>Línea del Cierre</TableHead>
                <TableHead className='w-32 text-right'>Acción</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lineas.map((l) => {
                const vinculada = l.notaVentaDetalleId != null ? detallePorId.get(l.notaVentaDetalleId) : undefined
                const candidatos = detallesCierre.filter((d) => calzaConCierre(l, d, activo))
                const elegido = seleccion[l.id] ?? (candidatos.length === 1 ? String(candidatos[0].id) : '')
                const pendiente = mutation.isPending && mutation.variables?.lineaId === l.id
                return (
                  <TableRow key={l.id}>
                    <TableCell className='whitespace-nowrap'>
                      <span className='font-medium'>{l.especie.descripcion} / {l.variedad.descripcion}</span>
                      <span className='text-muted-foreground'> · {l.articulo.codigo} · {l.categoria?.descripcion ?? '—'}</span>
                    </TableCell>
                    <TableCell className='whitespace-nowrap text-muted-foreground'>{formatMonto(l.cajas ?? 0, 0)}</TableCell>
                    <TableCell>
                      {l.notaVentaDetalleId != null ? (
                        <span className='text-sm'>
                          <Badge variant='outline' className='mr-2'>Vinculada</Badge>
                          {vinculada ? `${textoVariedades(vinculada)} · ${vinculada.articulo.codigo} · ${vinculada.categoria?.descripcion ?? '—'}` : `Línea #${l.notaVentaDetalleId}`}
                        </span>
                      ) : candidatos.length === 0 ? (
                        <span className='text-sm text-muted-foreground'>Ninguna línea del Cierre coincide con esta línea</span>
                      ) : (
                        <Select
                          value={elegido}
                          onValueChange={(v) => setSeleccion((s) => ({ ...s, [l.id]: v }))}
                          disabled={!puedeEditar}
                        >
                          <SelectTrigger className='w-full'>
                            <SelectValue placeholder='Selecciona la línea del Cierre' />
                          </SelectTrigger>
                          <SelectContent>
                            {candidatos.map((d) => (
                              <SelectItem key={d.id} value={String(d.id)}>{describirDetalle(d)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    <TableCell className='text-right'>
                      {puedeEditar && l.notaVentaDetalleId != null && (
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          isLoading={pendiente}
                          disabled={mutation.isPending}
                          onClick={() => mutation.mutate({ lineaId: l.id, notaVentaDetalleId: null })}
                        >
                          Desvincular
                        </Button>
                      )}
                      {puedeEditar && l.notaVentaDetalleId == null && candidatos.length > 0 && (
                        <Button
                          type='button'
                          variant='secondary'
                          size='sm'
                          isLoading={pendiente}
                          disabled={!elegido || mutation.isPending}
                          onClick={() => mutation.mutate({ lineaId: l.id, notaVentaDetalleId: Number(elegido) })}
                        >
                          Vincular
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}

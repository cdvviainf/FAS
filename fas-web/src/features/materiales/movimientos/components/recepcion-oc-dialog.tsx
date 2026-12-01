'use client'

// Selección de artículos de la Orden de Compra de Materiales para la
// recepción (2026-12-01, materiales.md R22 — parciales + tolerancia). Muestra
// lo pedido / recibido / pendiente por artículo; el usuario marca qué recibe,
// con cantidad sugerida = pendiente y precio de la OC (ambos editables). El
// tope (OC + tolerancia de la empresa) se valida aquí como ayuda y de nuevo
// en el servidor al confirmar el Movimiento, que es la autoridad.

import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { movimientosService } from '../service'
import type { MovimientoDetalleItem } from '../types'

interface FilaSeleccion {
  articuloId: number
  marcado: boolean
  cantidad: string
  precio: string
}

// Acepta coma o punto decimal. '' → NaN (obligatorio en la fila marcada).
function parseDecimal(texto: string): number {
  const t = texto.trim().replace(',', '.')
  if (t === '' || t === '.') return NaN
  return /^\d*\.?\d*$/.test(t) ? Number(t) : NaN
}

function decimales(texto: string): number {
  return texto.split(/[.,]/)[1]?.length ?? 0
}

function formatoNumero(v: string | number): string {
  return Number(v).toLocaleString('es-CL', { maximumFractionDigits: 6 })
}

interface RecepcionOcDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  movimientoId: number
  ordenCompraMaterialId: number
  // Líneas ya cargadas en el borrador: se descuentan de lo sugerido.
  detalleActual: MovimientoDetalleItem[]
  requierePrecio: boolean
  onAgregadas: () => void
}

export function RecepcionOcDialog({
  open,
  onOpenChange,
  movimientoId,
  ordenCompraMaterialId,
  detalleActual,
  requierePrecio,
  onAgregadas,
}: RecepcionOcDialogProps) {
  const { data, isLoading } = useQuery({
    queryKey: ['oc-recepcion', ordenCompraMaterialId],
    queryFn: () => movimientosService.ordenCompraRecepcion(ordenCompraMaterialId),
    enabled: open,
    staleTime: 0,
  })
  const oc = data?.data

  const enBorrador = useMemo(() => {
    const m = new Map<number, number>()
    for (const d of detalleActual) m.set(d.articuloId, (m.get(d.articuloId) ?? 0) + Number(d.cantidad))
    return m
  }, [detalleActual])

  const [filas, setFilas] = useState<FilaSeleccion[]>([])
  const [errores, setErrores] = useState<Record<number, string>>({})

  useEffect(() => {
    if (!open || !oc) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- inicializa la selección con lo pendiente de la OC al abrir el diálogo
    setFilas(oc.articulos.map((a) => {
      const sugerido = Math.max(0, Number(a.pendiente) - (enBorrador.get(a.articuloId) ?? 0))
      return {
        articuloId: a.articuloId,
        marcado: sugerido > 0,
        cantidad: sugerido > 0 ? String(Number(sugerido.toFixed(3))).replace('.', ',') : '',
        precio: String(Number(a.precioUnitario)).replace('.', ','),
      }
    }))
    setErrores({})
  }, [open, oc, enBorrador])

  const agregarMutation = useMutation({
    mutationFn: (lineas: { articuloId: number; cantidad: number; precioUnitario: number | null }[]) =>
      movimientosService.addLineasLote(movimientoId, lineas),
    onSuccess: (res) => {
      toast.success(`${res.data.creadas} línea(s) agregadas desde la Orden de Compra`)
      onAgregadas()
      onOpenChange(false)
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudieron agregar las líneas'),
  })

  function actualizar(articuloId: number, cambio: Partial<FilaSeleccion>) {
    setFilas((fs) => fs.map((f) => (f.articuloId === articuloId ? { ...f, ...cambio } : f)))
  }

  function handleAgregar() {
    if (!oc) return
    const e: Record<number, string> = {}
    const lineas: { articuloId: number; cantidad: number; precioUnitario: number | null }[] = []
    for (const f of filas.filter((x) => x.marcado)) {
      const art = oc.articulos.find((a) => a.articuloId === f.articuloId)!
      const cantidad = parseDecimal(f.cantidad)
      const precio = f.precio.trim() === '' ? null : parseDecimal(f.precio)
      const maximo = Number(art.maximoRecibible) - (enBorrador.get(f.articuloId) ?? 0)
      if (Number.isNaN(cantidad) || cantidad <= 0) e[f.articuloId] = 'Cantidad inválida'
      else if (decimales(f.cantidad) > 3) e[f.articuloId] = 'Cantidad: máximo 3 decimales'
      else if (cantidad > maximo + 1e-9) e[f.articuloId] = `Supera el máximo permitido (${formatoNumero(Math.max(0, maximo))})`
      else if (precio != null && (Number.isNaN(precio) || precio < 0)) e[f.articuloId] = 'Precio inválido'
      else if (precio != null && decimales(f.precio) > 6) e[f.articuloId] = 'Precio: máximo 6 decimales'
      else if (requierePrecio && precio == null) e[f.articuloId] = 'El precio es obligatorio'
      else lineas.push({ articuloId: f.articuloId, cantidad, precioUnitario: precio })
    }
    setErrores(e)
    if (Object.keys(e).length > 0) return
    if (lineas.length === 0) {
      toast.error('Marca al menos un artículo')
      return
    }
    agregarMutation.mutate(lineas)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>Artículos de la Orden de Compra {oc?.numero ?? ''}</DialogTitle>
          <DialogDescription>
            Marca los artículos que recibes y ajusta cantidad y precio. Tolerancia de la empresa: {oc ? `${formatoNumero(oc.toleranciaPct)}%` : '—'}.
          </DialogDescription>
        </DialogHeader>
        {isLoading || !oc ? (
          <p className='text-sm text-muted-foreground'>Cargando…</p>
        ) : (
          <div className='max-h-[60vh] overflow-auto'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='w-8' />
                  <TableHead>Artículo</TableHead>
                  <TableHead className='text-right'>OC</TableHead>
                  <TableHead className='text-right'>Recibido</TableHead>
                  <TableHead className='text-right'>Pendiente</TableHead>
                  <TableHead>Cantidad</TableHead>
                  <TableHead>Precio unitario</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {oc.articulos.map((a) => {
                  const f = filas.find((x) => x.articuloId === a.articuloId)
                  if (!f) return null
                  const borrador = enBorrador.get(a.articuloId) ?? 0
                  return (
                    <TableRow key={a.articuloId}>
                      <TableCell>
                        <Checkbox checked={f.marcado} onCheckedChange={(v) => actualizar(a.articuloId, { marcado: v === true })} />
                      </TableCell>
                      <TableCell>
                        <div>{a.articulo ? `${a.articulo.codigo} — ${a.articulo.descripcion}` : `#${a.articuloId}`}</div>
                        {borrador > 0 && (
                          <div className='text-xs text-muted-foreground'>Ya en este borrador: {formatoNumero(borrador)}</div>
                        )}
                        {errores[a.articuloId] && <div className='text-xs text-destructive'>{errores[a.articuloId]}</div>}
                      </TableCell>
                      <TableCell className='text-right whitespace-nowrap'>{formatoNumero(a.cantidadOc)} {a.articulo?.unidad?.codigo ?? ''}</TableCell>
                      <TableCell className='text-right'>{formatoNumero(a.recibido)}</TableCell>
                      <TableCell className='text-right'>{formatoNumero(a.pendiente)}</TableCell>
                      <TableCell>
                        <Input
                          inputMode='decimal' className='w-28'
                          value={f.cantidad}
                          disabled={!f.marcado}
                          onChange={(e) => actualizar(a.articuloId, { cantidad: e.target.value })}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          inputMode='decimal' className='w-32'
                          value={f.precio}
                          disabled={!f.marcado}
                          onChange={(e) => actualizar(a.articuloId, { precio: e.target.value })}
                        />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)} disabled={agregarMutation.isPending}>Cancelar</Button>
          <Button onClick={handleAgregar} isLoading={agregarMutation.isPending} disabled={!oc}>
            Agregar al movimiento
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

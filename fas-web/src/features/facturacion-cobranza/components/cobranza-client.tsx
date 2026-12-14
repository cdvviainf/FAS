'use client'

import { Fragment, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertModal } from '@/components/modal/alert-modal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Icons } from '@/components/icons'
import { formatFechaCorta, formatMonto } from '@/lib/format'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import {
  carteraResumenOptions,
  clientesOptions,
  documentosPendientesOptions,
  pagosListOptions,
  saldosAFavorOptions,
  cobranzaKeys,
} from '../queries'
import { cobranzaService } from '../service'
import { numeroFactura } from '../numero-factura'
import type { EstadoCobranza, EstadoCuota, EstadoDeuda, SaldoAFavor } from '../types'
import { RegistrarPagoDialog } from './registrar-pago-dialog'
import { AplicarSaldoDialog } from './aplicar-saldo-dialog'

const ITEM = 'VENTAS_COBRANZA'

const ESTADO_BADGE: Record<EstadoCobranza, { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> = {
  SIN_CUOTAS: { label: 'Sin cuotas', variant: 'secondary' },
  PENDIENTE: { label: 'Pendiente', variant: 'outline' },
  PARCIAL: { label: 'Parcial', variant: 'default' },
  PAGADA: { label: 'Pagada', variant: 'default' },
  VENCIDA: { label: 'Vencida', variant: 'destructive' },
}

const ESTADO_CUOTA_BADGE: Record<EstadoCuota, { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> = {
  PENDIENTE: { label: 'Pendiente', variant: 'outline' },
  PARCIAL: { label: 'Parcial', variant: 'default' },
  PAGADA: { label: 'Pagada', variant: 'secondary' },
  VENCIDA: { label: 'Vencida', variant: 'destructive' },
}

const MEDIO_LABEL: Record<string, string> = {
  TRANSFERENCIA: 'Transferencia',
  CHEQUE: 'Cheque',
  EFECTIVO: 'Efectivo',
  OTRO: 'Otro',
}

const ESTADO_DEUDA_BADGE: Record<EstadoDeuda, { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> = {
  AL_DIA: { label: 'Al día', variant: 'secondary' },
  PENDIENTE: { label: 'Pendiente', variant: 'outline' },
  VENCIDA: { label: 'Vencida', variant: 'destructive' },
}

export function CobranzaClient() {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [clienteId, setClienteId] = useState<number>(0)
  const [pagoOpen, setPagoOpen] = useState(false)
  const [saldoAAplicar, setSaldoAAplicar] = useState<SaldoAFavor | null>(null)
  // Facturas de la Cartera abiertas para ver sus cuotas.
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set())
  const toggleAbierta = (clave: string) =>
    setAbiertas((prev) => {
      const next = new Set(prev)
      if (next.has(clave)) next.delete(clave)
      else next.add(clave)
      return next
    })
  // Eliminar saldo a favor (2026-12-14): soft delete del saldo y de su pago de
  // origen; el backend exige que nada se haya aplicado.
  const [saldoAEliminar, setSaldoAEliminar] = useState<{ id: number; etiqueta: string } | null>(null)
  const queryClient = useQueryClient()
  const eliminarMutation = useMutation({
    mutationFn: (saldoId: number) => cobranzaService.eliminarSaldoAFavor(saldoId),
    onSuccess: () => {
      toast.success('Saldo a favor eliminado')
      setSaldoAEliminar(null)
      queryClient.invalidateQueries({ queryKey: cobranzaKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo eliminar el saldo a favor'),
  })

  const { data: clientes } = useQuery(clientesOptions())
  const opcionesCliente = useMemo(
    () => (clientes ?? []).map((c) => ({ value: String(c.id), label: `${c.razonSocial || c.descripcion} (${c.codigo})` })),
    [clientes],
  )
  const clienteNombre = useMemo(() => {
    const c = (clientes ?? []).find((x) => x.id === clienteId)
    return c ? c.razonSocial || c.descripcion : ''
  }, [clientes, clienteId])

  const { data: carteraResp, isPending: carteraLoading } = useQuery(carteraResumenOptions())
  const cartera = carteraResp?.data ?? []

  const { data: docsResp, isPending: docsLoading } = useQuery(documentosPendientesOptions(clienteId))
  const { data: saldosResp } = useQuery(saldosAFavorOptions(clienteId))
  const { data: pagosResp } = useQuery(pagosListOptions({ clienteId, page: 1, limit: 50 }))

  const documentos = docsResp?.data ?? []
  const saldos = saldosResp?.data ?? []
  const pagos = pagosResp?.data ?? []

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div className='min-w-[320px] space-y-1.5'>
          <Label className='text-[10.5px] tracking-wide uppercase'>Cliente</Label>
          <Combobox
            options={opcionesCliente}
            value={clienteId ? String(clienteId) : null}
            onChange={(v) => setClienteId(Number(v))}
            placeholder='Selecciona un cliente'
            searchPlaceholder='Buscar cliente...'
            emptyText='Sin clientes.'
          />
        </div>
        {clienteId > 0 && (
          <div className='flex gap-2'>
            <Button variant='outline' onClick={() => setClienteId(0)}>
              <Icons.chevronLeft className='mr-1 h-4 w-4' />
              Volver a clientes
            </Button>
            {puedeEscribir && (
              <Button onClick={() => setPagoOpen(true)}>
                <Icons.billing className='mr-1 h-4 w-4' />
                Registrar Pago
              </Button>
            )}
          </div>
        )}
      </div>

      {clienteId === 0 ? (
        <div className='space-y-2'>
          <p className='text-muted-foreground text-sm'>
            Cartera por cliente — montos en USD
            {carteraResp?.tipoCambioUsd
              ? ` (dólar observado $${formatMonto(carteraResp.tipoCambioUsd)}${carteraResp.fechaTipoCambio ? ` al ${formatFechaCorta(carteraResp.fechaTipoCambio)}` : ''})`
              : ''}
            . Elige un cliente para ver su detalle (cartera, saldos a favor y pagos).
          </p>
          <div className='overflow-x-auto rounded-md border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead className='text-right'>Facturado</TableHead>
                  <TableHead className='text-right'>Pagado</TableHead>
                  <TableHead className='text-right'>Pendiente</TableHead>
                  <TableHead className='text-right'>Vencido</TableHead>
                  <TableHead className='text-right'>Anticipos</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className='text-right'>Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {carteraLoading ? (
                  <TableRow><TableCell colSpan={8} className='text-muted-foreground py-8 text-center'>Cargando…</TableCell></TableRow>
                ) : cartera.length === 0 ? (
                  <TableRow><TableCell colSpan={8} className='text-muted-foreground py-8 text-center'>No hay cartera con facturas timbradas ni anticipos.</TableCell></TableRow>
                ) : (
                  cartera.map((c) => (
                    <TableRow key={c.clienteId}>
                      <TableCell className='font-medium whitespace-nowrap'>{c.cliente.razonSocial || c.cliente.descripcion}</TableCell>
                      <TableCell className='text-right tabular-nums whitespace-nowrap'>USD {formatMonto(c.facturado)}</TableCell>
                      <TableCell className='text-right tabular-nums whitespace-nowrap'>USD {formatMonto(c.pagado)}</TableCell>
                      <TableCell className='text-right tabular-nums whitespace-nowrap'>USD {formatMonto(c.pendiente)}</TableCell>
                      <TableCell className='text-right tabular-nums whitespace-nowrap'>USD {formatMonto(c.vencido)}</TableCell>
                      <TableCell className='text-right tabular-nums whitespace-nowrap'>USD {formatMonto(c.anticipos ?? 0)}</TableCell>
                      <TableCell><Badge variant={ESTADO_DEUDA_BADGE[c.estado].variant}>{ESTADO_DEUDA_BADGE[c.estado].label}</Badge></TableCell>
                      <TableCell className='text-right'>
                        <Button size='sm' variant='outline' onClick={() => setClienteId(c.clienteId)}>Ver cobranza</Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          {carteraResp?.monedasSinTipoCambio?.length ? (
            <p className='text-muted-foreground text-xs'>
              Monedas sin tipo de cambio automático (excluidas del total): {carteraResp.monedasSinTipoCambio.join(', ')}.
            </p>
          ) : null}
        </div>
      ) : (
        <Tabs defaultValue='cartera' className='space-y-3'>
          <TabsList>
            <TabsTrigger value='cartera'>Cartera</TabsTrigger>
            <TabsTrigger value='saldos'>Saldo a Favor {saldos.length > 0 ? `(${saldos.length})` : ''}</TabsTrigger>
            <TabsTrigger value='pagos'>Pagos {pagos.length > 0 ? `(${pagos.length})` : ''}</TabsTrigger>
          </TabsList>

          {/* ─── Cartera ─── */}
          <TabsContent value='cartera'>
            {docsLoading ? (
              <p className='text-muted-foreground text-sm'>Cargando...</p>
            ) : documentos.length === 0 ? (
              <p className='text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm'>
                Sin facturas con saldo pendiente.
              </p>
            ) : (
              <div className='overflow-x-auto rounded-md border'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className='w-8' />
                      <TableHead>Factura</TableHead>
                      <TableHead>Tipo</TableHead>
                      <TableHead>Moneda</TableHead>
                      <TableHead>Emisión</TableHead>
                      <TableHead className='text-right'>Total</TableHead>
                      <TableHead className='text-right'>Saldo</TableHead>
                      <TableHead>Estado</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {documentos.map((doc) => {
                      const badge = doc.estadoCobranza ? ESTADO_BADGE[doc.estadoCobranza] : null
                      const clave = `${doc.tipoFactura}:${doc.id}`
                      const abierta = abiertas.has(clave)
                      const numero = numeroFactura(doc)
                      return (
                        <Fragment key={clave}>
                          <TableRow className='cursor-pointer' onClick={() => toggleAbierta(clave)}>
                            <TableCell className='w-8 pr-0'>
                              <Icons.chevronRight className={`h-4 w-4 transition-transform ${abierta ? 'rotate-90' : ''}`} />
                            </TableCell>
                            <TableCell className='font-medium whitespace-nowrap'>
                              {numero.principal}
                              {numero.secundario && <span className='text-muted-foreground ml-2 text-xs font-normal'>{numero.secundario}</span>}
                            </TableCell>
                            <TableCell><Badge variant='outline'>{doc.tipoFactura === 'EXPORTACION' ? 'Export' : 'Nacional'}</Badge></TableCell>
                            <TableCell>{doc.moneda.codigo}</TableCell>
                            <TableCell className='text-muted-foreground'>{doc.fechaEmision ? formatFechaCorta(doc.fechaEmision) : '—'}</TableCell>
                            <TableCell className='text-right tabular-nums'>{formatMonto(doc.montoTotal)}</TableCell>
                            <TableCell className='text-right font-medium tabular-nums'>{formatMonto(doc.saldoPendiente)}</TableCell>
                            <TableCell>{badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : '—'}</TableCell>
                          </TableRow>
                          {abierta && (
                            <TableRow className='bg-muted/30 hover:bg-muted/30'>
                              <TableCell />
                              <TableCell colSpan={7} className='py-2'>
                                {doc.cuotas.length === 0 ? (
                                  <p className='text-muted-foreground text-xs'>Sin cuotas.</p>
                                ) : (
                                  <Table>
                                    <TableHeader>
                                      <TableRow>
                                        <TableHead className='h-8 text-xs'>Cuota</TableHead>
                                        <TableHead className='h-8 text-xs'>Vencimiento</TableHead>
                                        <TableHead className='h-8 text-right text-xs'>Monto</TableHead>
                                        <TableHead className='h-8 text-right text-xs'>Pagado</TableHead>
                                        <TableHead className='h-8 text-right text-xs'>Saldo</TableHead>
                                        <TableHead className='h-8 text-xs'>Estado</TableHead>
                                      </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                      {doc.cuotas.map((c) => (
                                        <TableRow key={c.id}>
                                          <TableCell className='text-xs'>{c.numeroCuota} de {doc.cuotas.length}</TableCell>
                                          <TableCell className='text-xs'>{c.fechaVencimiento ? formatFechaCorta(c.fechaVencimiento) : '—'}</TableCell>
                                          <TableCell className='text-right text-xs tabular-nums'>{formatMonto(c.montoCuota)}</TableCell>
                                          <TableCell className='text-right text-xs tabular-nums'>{formatMonto(c.montoPagado)}</TableCell>
                                          <TableCell className='text-right text-xs font-medium tabular-nums'>{formatMonto(c.saldoPendiente)}</TableCell>
                                          <TableCell>
                                            <Badge variant={ESTADO_CUOTA_BADGE[c.estado].variant} className='text-[10px]'>{ESTADO_CUOTA_BADGE[c.estado].label}</Badge>
                                          </TableCell>
                                        </TableRow>
                                      ))}
                                    </TableBody>
                                  </Table>
                                )}
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* ─── Saldo a favor ─── */}
          <TabsContent value='saldos'>
            {saldos.length === 0 ? (
              <p className='text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm'>
                Sin saldos a favor disponibles.
              </p>
            ) : (
              <div className='overflow-x-auto rounded-md border'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Origen</TableHead>
                      <TableHead>Moneda</TableHead>
                      <TableHead className='text-right'>Original</TableHead>
                      <TableHead className='text-right'>Disponible</TableHead>
                      <TableHead className='text-right'>Acción</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {saldos.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className='text-muted-foreground'>{formatFechaCorta(s.fecha)}</TableCell>
                        <TableCell>{s.pagoOrigen ? s.pagoOrigen.codigo : '—'}</TableCell>
                        <TableCell>{s.moneda.codigo}</TableCell>
                        <TableCell className='text-right tabular-nums'>{formatMonto(s.montoOriginal)}</TableCell>
                        <TableCell className='text-right font-medium tabular-nums'>{formatMonto(s.montoDisponible)}</TableCell>
                        <TableCell className='text-right'>
                          {puedeEscribir && (
                            <div className='flex justify-end gap-2'>
                              <Button variant='outline' size='sm' onClick={() => setSaldoAAplicar(s)}>Aplicar</Button>
                              {/* Solo un saldo sin usar (el backend revalida que su pago no se aplicó a facturas). */}
                              {Number(s.montoDisponible) === Number(s.montoOriginal) && (
                                <Button
                                  variant='outline'
                                  size='sm'
                                  className='text-destructive'
                                  onClick={() => setSaldoAEliminar({ id: s.id, etiqueta: `${s.pagoOrigen?.codigo ?? 'Saldo'} · ${s.moneda.codigo} ${formatMonto(s.montoDisponible)}` })}
                                >
                                  Eliminar
                                </Button>
                              )}
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          {/* ─── Pagos ─── */}
          <TabsContent value='pagos'>
            {pagos.length === 0 ? (
              <p className='text-muted-foreground rounded-md border border-dashed p-8 text-center text-sm'>
                Sin pagos registrados.
              </p>
            ) : (
              <div className='overflow-x-auto rounded-md border'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pago</TableHead>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Medio</TableHead>
                      <TableHead>Moneda</TableHead>
                      <TableHead className='text-right'>Monto</TableHead>
                      <TableHead>Aplicado a</TableHead>
                      <TableHead className='text-right'>Acción</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagos.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className='font-medium'>{p.codigo}</TableCell>
                        <TableCell className='text-muted-foreground'>{formatFechaCorta(p.fecha)}</TableCell>
                        <TableCell>{MEDIO_LABEL[p.medioPago] ?? p.medioPago}</TableCell>
                        <TableCell>{p.moneda.codigo}</TableCell>
                        <TableCell className='text-right tabular-nums'>{formatMonto(p.monto)}</TableCell>
                        <TableCell className='text-muted-foreground text-xs'>
                          {p.aplicaciones.length === 0
                            ? (p.saldoAFavorGenerado ? 'Saldo a favor' : '—')
                            : p.aplicaciones
                                .map((a) => a.facturaExportacion?.codigo ?? a.facturaNacional?.codigo ?? '—')
                                .join(', ')}
                          {p.saldoAFavorGenerado && p.aplicaciones.length > 0 ? ' + saldo a favor' : ''}
                        </TableCell>
                        <TableCell className='text-right'>
                          {/* Pago íntegro a saldo a favor y sin usar → se puede eliminar. */}
                          {puedeEscribir &&
                            p.aplicaciones.length === 0 &&
                            p.saldoAFavorGenerado &&
                            Number(p.saldoAFavorGenerado.montoDisponible) === Number(p.saldoAFavorGenerado.montoOriginal) && (
                              <Button
                                variant='outline'
                                size='sm'
                                className='text-destructive'
                                onClick={() => setSaldoAEliminar({ id: p.saldoAFavorGenerado!.id, etiqueta: `${p.codigo} · ${p.moneda.codigo} ${formatMonto(p.monto)}` })}
                              >
                                Eliminar
                              </Button>
                            )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}

      {clienteId > 0 && (
        <RegistrarPagoDialog open={pagoOpen} onOpenChange={setPagoOpen} clienteId={clienteId} clienteNombre={clienteNombre} />
      )}
      <AlertModal
        isOpen={!!saldoAEliminar}
        onClose={() => setSaldoAEliminar(null)}
        onConfirm={() => saldoAEliminar && eliminarMutation.mutate(saldoAEliminar.id)}
        loading={eliminarMutation.isPending}
        title='¿Eliminar el saldo a favor?'
        description={`Se eliminará el pago ${saldoAEliminar?.etiqueta ?? ''} y su saldo a favor. Queda registrado como eliminado (no se borra).`}
      />
      <AplicarSaldoDialog
        open={!!saldoAAplicar}
        onOpenChange={(o) => { if (!o) setSaldoAAplicar(null) }}
        clienteId={clienteId}
        saldo={saldoAAplicar}
      />
    </div>
  )
}

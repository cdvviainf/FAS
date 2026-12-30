'use client'

import { Fragment, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertModal } from '@/components/modal/alert-modal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Icons } from '@/components/icons'
import { formatFechaCorta, formatMonto } from '@/lib/format'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { TIPO_ENTIDAD_LABELS, TIPOS_ENTIDAD_ORDEN, type TipoEntidad } from '@/features/entidades/types'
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
import type { CuotaCartera, EstadoCobranza, EstadoCuota, EstadoDeuda, SaldoAFavor, TipoFacturaCobranza } from '../types'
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

// Fecha Estimada de Pago editable en la tabla de cuotas (2026-12-24). Sin
// permiso de escritura solo se muestra. "Calculada" = vencimiento + días de la
// empresa; al limpiarla vuelve a la calculada.
function FechaEstimadaPagoCell({ tipoFactura, cuota, puedeEscribir }: { tipoFactura: TipoFacturaCobranza; cuota: CuotaCartera; puedeEscribir: boolean }) {
  const queryClient = useQueryClient()
  const valor = cuota.fechaEstimadaPago ? cuota.fechaEstimadaPago.slice(0, 10) : ''
  const mutation = useMutation({
    mutationFn: (fecha: string | null) => cobranzaService.actualizarFechaEstimadaPago(tipoFactura, cuota.id, fecha),
    onSuccess: () => {
      toast.success('Fecha estimada de pago actualizada')
      queryClient.invalidateQueries({ queryKey: cobranzaKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo actualizar la fecha estimada de pago'),
  })
  if (!puedeEscribir) {
    return (
      <span className='text-xs'>
        {valor ? formatFechaCorta(valor) : '—'}
        {cuota.fechaEstimadaPagoManual && <span className='text-muted-foreground ml-1'>(manual)</span>}
      </span>
    )
  }
  return (
    <div className='flex items-center gap-1'>
      <Input
        type='date'
        className='h-7 w-[140px] text-xs'
        defaultValue={valor}
        key={valor}
        disabled={mutation.isPending}
        onBlur={(e) => {
          const nuevo = e.target.value
          if (nuevo === valor) return
          mutation.mutate(nuevo || null)
        }}
        title={cuota.fechaEstimadaPagoManual ? 'Fecha fijada a mano' : 'Calculada: vencimiento + días de la empresa'}
      />
      {cuota.fechaEstimadaPagoManual && (
        <Button
          variant='ghost'
          size='sm'
          className='text-muted-foreground h-7 px-2 text-[11px]'
          disabled={mutation.isPending}
          onClick={() => mutation.mutate(null)}
          title='Volver a la fecha calculada (vencimiento + días de la empresa)'
        >
          Recalcular
        </Button>
      )}
    </div>
  )
}

export function CobranzaClient() {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [clienteId, setClienteId] = useState<number>(0)
  // Filtro por tipo de entidad (2026-12-24): acota la tabla de cartera y el combo de clientes.
  const [tipoEntidad, setTipoEntidad] = useState<TipoEntidad | 'TODOS'>('TODOS')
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

  // Eliminar un pago (2026-12-30): soft delete que reabre el saldo de las
  // facturas a las que se aplicó. El backend rechaza si una factura fue anulada
  // con NC (ese monto ya es saldo a favor) o si su saldo a favor ya se usó.
  const [pagoAEliminar, setPagoAEliminar] = useState<{ id: number; etiqueta: string; facturas: string } | null>(null)
  const eliminarPagoMutation = useMutation({
    mutationFn: (pagoId: number) => cobranzaService.eliminarPago(pagoId),
    onSuccess: ({ data }) => {
      toast.success(`Pago ${data.codigo} eliminado${data.facturasReabiertas > 0 ? ' — saldo de las facturas reabierto' : ''}`)
      setPagoAEliminar(null)
      queryClient.invalidateQueries({ queryKey: cobranzaKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo eliminar el pago'),
  })

  const { data: clientes } = useQuery(clientesOptions())
  const opcionesCliente = useMemo(
    () =>
      (clientes ?? [])
        .filter((c) => tipoEntidad === 'TODOS' || (c.tipos ?? []).includes(tipoEntidad))
        .map((c) => ({ value: String(c.id), label: `${c.razonSocial || c.descripcion} (${c.codigo})` })),
    [clientes, tipoEntidad],
  )
  const clienteNombre = useMemo(() => {
    const c = (clientes ?? []).find((x) => x.id === clienteId)
    return c ? c.razonSocial || c.descripcion : ''
  }, [clientes, clienteId])

  const { data: carteraResp, isPending: carteraLoading } = useQuery(carteraResumenOptions())
  const carteraTotal = useMemo(() => carteraResp?.data ?? [], [carteraResp])
  // Tipos presentes en la cartera y en los clientes, en el orden canónico.
  const tiposDisponibles = useMemo(() => {
    const presentes = new Set<TipoEntidad>()
    for (const c of carteraTotal) for (const t of c.cliente.tipos ?? []) presentes.add(t)
    for (const c of clientes ?? []) for (const t of c.tipos ?? []) presentes.add(t)
    return TIPOS_ENTIDAD_ORDEN.filter((t) => presentes.has(t))
  }, [carteraTotal, clientes])
  const cartera = useMemo(
    () => (tipoEntidad === 'TODOS' ? carteraTotal : carteraTotal.filter((c) => (c.cliente.tipos ?? []).includes(tipoEntidad))),
    [carteraTotal, tipoEntidad],
  )

  const { data: docsResp, isPending: docsLoading } = useQuery(documentosPendientesOptions(clienteId))
  const { data: saldosResp } = useQuery(saldosAFavorOptions(clienteId))
  const { data: pagosResp } = useQuery(pagosListOptions({ clienteId, page: 1, limit: 50 }))

  const documentos = docsResp?.data ?? []
  const saldos = saldosResp?.data ?? []
  const pagos = pagosResp?.data ?? []

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div className='flex flex-wrap items-end gap-3'>
          <div className='min-w-[220px] space-y-1.5'>
            <Label className='text-[10.5px] tracking-wide uppercase'>Tipo de entidad</Label>
            <Select value={tipoEntidad} onValueChange={(v) => setTipoEntidad(v as TipoEntidad | 'TODOS')}>
              <SelectTrigger className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='TODOS'>Todos</SelectItem>
                {tiposDisponibles.map((t) => (
                  <SelectItem key={t} value={t}>{TIPO_ENTIDAD_LABELS[t]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
                  <TableRow><TableCell colSpan={8} className='text-muted-foreground py-8 text-center'>{tipoEntidad === 'TODOS' ? 'No hay cartera con facturas timbradas ni anticipos.' : `No hay cartera para el tipo ${TIPO_ENTIDAD_LABELS[tipoEntidad]}.`}</TableCell></TableRow>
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
                                        <TableHead className='h-8 text-xs'>Fecha estimada de pago</TableHead>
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
                                          <TableCell className='py-1'>
                                            <FechaEstimadaPagoCell tipoFactura={doc.tipoFactura} cuota={c} puedeEscribir={puedeEscribir} />
                                          </TableCell>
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
                        <TableCell>
                          {s.pagoOrigen
                            ? s.pagoOrigen.codigo
                            : s.notaCreditoOrigen
                              ? `Anulación ${s.notaCreditoOrigen.facturaExportacion?.codigo ?? s.notaCreditoOrigen.facturaNacional?.codigo ?? ''} (${s.notaCreditoOrigen.codigo})`
                              : '—'}
                        </TableCell>
                        <TableCell>{s.moneda.codigo}</TableCell>
                        <TableCell className='text-right tabular-nums'>{formatMonto(s.montoOriginal)}</TableCell>
                        <TableCell className='text-right font-medium tabular-nums'>{formatMonto(s.montoDisponible)}</TableCell>
                        <TableCell className='text-right'>
                          {puedeEscribir && (
                            <div className='flex justify-end gap-2'>
                              <Button variant='outline' size='sm' onClick={() => setSaldoAAplicar(s)}>Aplicar</Button>
                              {/* Solo un saldo sin usar (el backend revalida que su pago no se aplicó a facturas). */}
                              {/* El saldo liberado por una NC de anulación no se elimina (CB17). */}
                              {Number(s.montoDisponible) === Number(s.montoOriginal) && !s.notaCreditoOrigen && (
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
                          {/* Eliminar pago (2026-12-30): reabre el saldo de sus facturas; el backend valida. */}
                          {puedeEscribir && (
                            <Button
                              variant='outline'
                              size='sm'
                              className='text-destructive'
                              onClick={() =>
                                setPagoAEliminar({
                                  id: p.id,
                                  etiqueta: `${p.codigo} · ${p.moneda.codigo} ${formatMonto(p.monto)}`,
                                  facturas: p.aplicaciones
                                    .map((a) => a.facturaExportacion?.codigo ?? a.facturaNacional?.codigo ?? '')
                                    .filter(Boolean)
                                    .join(', '),
                                })
                              }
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
      <AlertModal
        isOpen={!!pagoAEliminar}
        onClose={() => setPagoAEliminar(null)}
        onConfirm={() => pagoAEliminar && eliminarPagoMutation.mutate(pagoAEliminar.id)}
        loading={eliminarPagoMutation.isPending}
        title={`¿Está seguro de eliminar el pago ${pagoAEliminar?.etiqueta ?? ''}?`}
        description={
          pagoAEliminar?.facturas
            ? `Se reabrirá el saldo pendiente de ${pagoAEliminar.facturas} por lo que este pago abonó, y se eliminará su saldo a favor si lo generó. El pago queda registrado como eliminado (no se borra).`
            : 'Se eliminará el pago y su saldo a favor. Queda registrado como eliminado (no se borra).'
        }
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

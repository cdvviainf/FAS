'use client'

import { textoEspecies } from '@/components/shared/filtro-especie'
import type { ColumnDef } from '@tanstack/react-table'
import { DataTableColumnHeader } from '@/components/ui/table/data-table-column-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AlertModal } from '@/components/modal/alert-modal'
import { Icons } from '@/components/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { notasVentaService } from '../service'
import { notasVentaKeys } from '../queries'
import { ESTADO_OC_CIERRE_LABELS } from '../types'
import type { NotaVentaListItem, NotaVentaListItemConEstadoOc } from '../types'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { formatFechaCorta } from '@/lib/format'
import { GenerarEmbarqueDialog } from '@/features/ventas/embarques/components/generar-embarque-dialog'
import { documentosService } from '@/features/documentos/service'
import { DocumentoPreviewDialog } from '@/features/documentos/components/documento-preview-dialog'

const ITEM = 'VENTAS_NV'
const ITEM_EMBARQUES = 'VENTAS_EMBARQUES'
const ITEM_REABRIR = 'VENTAS_REABRIR_CIERRE'

// Cierre eliminado (2026-12-10): solo vista en pantalla, como un Cierre cerrado sin permisos.
function NotaVentaEliminadaAction({ notaVenta }: { notaVenta: NotaVentaListItem }) {
  const router = useRouter()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant='ghost' className='h-8 w-8 p-0'>
          <span className='sr-only'>Abrir menú</span>
          <Icons.ellipsis className='h-4 w-4' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        <DropdownMenuLabel>Acciones</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => router.push(`/dashboard/ventas/cierre/${notaVenta.id}`)}>
          <Icons.search className='mr-2 h-4 w-4' />
          Ver detalle
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NotaVentaCellAction({ notaVenta }: { notaVenta: NotaVentaListItem }) {
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [embarqueOpen, setEmbarqueOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [descargando, setDescargando] = useState(false)
  const queryClient = useQueryClient()
  const router = useRouter()
  const puedeEscribir = usePuedeEscribir(ITEM)
  const puedeEscribirEmbarques = usePuedeEscribir(ITEM_EMBARQUES)
  const puedeReabrir = usePuedeEscribir(ITEM_REABRIR)
  const cerrado = notaVenta.cerradoEn != null
  // Edición restringida al creador (2026-11-09): Editar/Cerrar/Eliminar exigen
  // además ser el creador o tener el permiso de usuario "editar Cierres de otros".
  const esEditor = puedeEscribir && notaVenta.puedeEditar !== false

  const cerrarMutation = useMutation({
    mutationFn: () => notasVentaService.cerrar(notaVenta.id),
    onSuccess: () => {
      toast.success('Cierre Comercial bloqueado')
      queryClient.invalidateQueries({ queryKey: notasVentaKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al cerrar el Cierre Comercial'),
  })
  const reabrirMutation = useMutation({
    mutationFn: () => notasVentaService.reabrir(notaVenta.id),
    onSuccess: () => {
      toast.success('Cierre Comercial reabierto')
      queryClient.invalidateQueries({ queryKey: notasVentaKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al reabrir el Cierre Comercial'),
  })

  // Duplicar (2026-11-05): crea un Cierre nuevo (abierto) y navega a él.
  const [duplicarOpen, setDuplicarOpen] = useState(false)
  const duplicarMutation = useMutation({
    mutationFn: () => notasVentaService.duplicar(notaVenta.id),
    onSuccess: (res) => {
      toast.success(`Cierre duplicado — nuevo Folio ${res.data.folio}`)
      setDuplicarOpen(false)
      queryClient.invalidateQueries({ queryKey: notasVentaKeys.all })
      router.push(`/dashboard/ventas/cierre/${res.data.id}`)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al duplicar el Cierre Comercial'),
  })

  async function descargarPdf() {
    setDescargando(true)
    try {
      await documentosService.abrirPdf('cierre-comercial', notaVenta.id)
    } catch {
      toast.error('No se pudo descargar el PDF')
    } finally {
      setDescargando(false)
    }
  }

  const deleteMutation = useMutation({
    mutationFn: () => notasVentaService.remove(notaVenta.id),
    onSuccess: () => {
      toast.success('Cierre Comercial eliminado')
      setDeleteOpen(false)
      queryClient.invalidateQueries({ queryKey: notasVentaKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al eliminar el Cierre Comercial'),
  })

  return (
    <>
      <AlertModal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate()}
        loading={deleteMutation.isPending}
      />
      <AlertModal
        isOpen={duplicarOpen}
        onClose={() => setDuplicarOpen(false)}
        onConfirm={() => duplicarMutation.mutate()}
        loading={duplicarMutation.isPending}
        title={`¿Duplicar el Cierre ${notaVenta.folio}?`}
        description='Se creará un Cierre nuevo (abierto, con fecha de hoy) con el mismo encabezado y líneas. No se copian Embarques ni Órdenes de Compra.'
      />
      <GenerarEmbarqueDialog notaVentaId={notaVenta.id} open={embarqueOpen} onOpenChange={setEmbarqueOpen} />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant='ghost' className='h-8 w-8 p-0'>
            <span className='sr-only'>Abrir menú</span>
            <Icons.ellipsis className='h-4 w-4' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuLabel>Acciones</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => router.push(`/dashboard/ventas/cierre/${notaVenta.id}`)}>
            <Icons.edit className='mr-2 h-4 w-4' />
            {esEditor && !cerrado ? 'Editar' : 'Ver detalle'}
          </DropdownMenuItem>
          {puedeEscribir && (
            <DropdownMenuItem onClick={() => setDuplicarOpen(true)} disabled={duplicarMutation.isPending}>
              <Icons.copy className='mr-2 h-4 w-4' />
              Duplicar
            </DropdownMenuItem>
          )}
          {puedeEscribirEmbarques && (
            <DropdownMenuItem onClick={() => setEmbarqueOpen(true)}>
              <Icons.post className='mr-2 h-4 w-4' />
              Solicitar espacio
            </DropdownMenuItem>
          )}
          {esEditor && !cerrado && (
            <DropdownMenuItem onClick={() => cerrarMutation.mutate()} disabled={cerrarMutation.isPending}>
              <Icons.lock className='mr-2 h-4 w-4' />
              Cerrar (bloquear)
            </DropdownMenuItem>
          )}
          {cerrado && puedeReabrir && (
            <DropdownMenuItem onClick={() => reabrirMutation.mutate()} disabled={reabrirMutation.isPending}>
              <Icons.reopen className='mr-2 h-4 w-4' />
              Reabrir
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setPreviewOpen(true)}>
            <Icons.search className='mr-2 h-4 w-4' />
            Vista previa PDF
          </DropdownMenuItem>
          <DropdownMenuItem onClick={descargarPdf} disabled={descargando}>
            <Icons.download className='mr-2 h-4 w-4' />
            Descargar PDF
          </DropdownMenuItem>
          {esEditor && !cerrado && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setDeleteOpen(true)}
                className='text-destructive focus:text-destructive'
              >
                <Icons.trash className='mr-2 h-4 w-4' />
                Eliminar
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DocumentoPreviewDialog
        tipo='cierre-comercial'
        id={notaVenta.id}
        titulo={`Cierre Comercial ${notaVenta.folio}`}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        puedeEmitir={puedeEscribir}
      />
    </>
  )
}

export const notaVentaColumns: ColumnDef<NotaVentaListItemConEstadoOc>[] = [
  {
    id: 'folio',
    accessorKey: 'folio',
    header: ({ column }) => <DataTableColumnHeader column={column} title='Folio' />,
    cell: ({ row }) => (
      <div className='flex items-center gap-1.5'>
        <span className='font-mono text-sm'>{row.original.folio}</span>
        {row.original.eliminadoEn ? (
          <Badge variant='destructive' className='gap-1 px-1.5 py-0'>
            <Icons.trash className='h-3 w-3' /> Eliminado
          </Badge>
        ) : row.original.cerradoEn && (
          <Badge variant='secondary' className='gap-1 px-1.5 py-0'>
            <Icons.lock className='h-3 w-3' /> Cerrado
          </Badge>
        )}
      </div>
    ),
    size: 130,
  },
  {
    id: 'fecha',
    accessorKey: 'fecha',
    header: ({ column }) => <DataTableColumnHeader column={column} title='Fecha' />,
    cell: ({ cell }) => <span className='text-sm'>{formatFechaCorta(cell.getValue<string>())}</span>,
    size: 110,
  },
  {
    id: 'cliente',
    header: 'Cliente',
    // Una sola línea (2026-12-21), como el resto de los listados.
    cell: ({ row }) => <span className='text-sm'>{row.original.cliente.descripcion}</span>,
  },
  {
    id: 'creadoPor',
    header: 'Creado por',
    cell: ({ row }) => <span className='text-sm text-muted-foreground'>{row.original.creadoPorNombre ?? '—'}</span>,
  },
  {
    id: 'especies',
    header: 'Especie(s)',
    cell: ({ row }) => (
      <span className='text-sm'>{textoEspecies(row.original.especies)}</span>
    ),
    size: 140,
  },
  {
    // Tipo de Venta (2026-12-28), mismo badge que el listado de Embarques.
    id: 'tipoVenta',
    header: 'Venta',
    cell: ({ row }) => {
      const tipo = row.original.tipoVenta
      if (!tipo) return <span className='text-muted-foreground text-xs'>—</span>
      return (
        <Badge variant={tipo === 'EXPORTACION' ? 'default' : 'secondary'}>
          {tipo === 'EXPORTACION' ? 'Exportación' : 'Nacional'}
        </Badge>
      )
    },
    size: 110,
  },
  {
    id: 'mercado',
    header: 'Mercado',
    cell: ({ row }) => <span className='text-sm'>{row.original.mercado.descripcion}</span>,
    size: 140,
  },
  {
    id: 'moneda',
    header: 'Moneda',
    cell: ({ row }) => <span className='text-sm'>{row.original.moneda.codigo}</span>,
    size: 90,
  },
  {
    id: 'estadoOc',
    accessorKey: 'estadoOc',
    header: 'Estado OC',
    cell: ({ row }) =>
      row.original.eliminadoEn ? (
        <Badge variant='destructive'>Eliminado</Badge>
      ) : (
        <Badge variant={row.original.estadoOc === 'COMPLETA' ? 'outline' : 'secondary'}>
          {ESTADO_OC_CIERRE_LABELS[row.original.estadoOc]}
        </Badge>
      ),
    size: 100,
  },
  {
    id: 'resumenReserva',
    header: 'Estado Reserva',
    cell: ({ row }) => {
      const r = row.original.resumenReserva
      if (r.totalEmbarques === 0) return <span className='text-xs text-muted-foreground'>—</span>
      return (
        <div className='space-y-1 text-xs'>
          <p className='text-muted-foreground'>Embarques: {r.totalEmbarques}</p>
          <div className='flex flex-wrap gap-1'>
            {r.solicitadas > 0 && <Badge variant='secondary'>Solicitadas ({r.solicitadas})</Badge>}
            {r.confirmadas > 0 && <Badge variant='outline'>Confirmadas ({r.confirmadas})</Badge>}
            {r.pendientes > 0 && <Badge variant='destructive'>Pendientes ({r.pendientes})</Badge>}
          </div>
        </div>
      )
    },
    size: 160,
  },
  {
    id: 'actions',
    size: 50,
    cell: ({ row }) =>
      row.original.eliminadoEn ? <NotaVentaEliminadaAction notaVenta={row.original} /> : <NotaVentaCellAction notaVenta={row.original} />,
  },
]

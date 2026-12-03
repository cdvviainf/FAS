'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { clientesApiService } from '../service'
import { catalogoClientesApiOptions, clientesApiKeys, clientesApiListOptions } from '../queries'
import type { ClienteApi, ClienteApiConSecreto, EstadoClienteApi } from '../types'
import { ClienteApiFormSheet } from './cliente-api-form-sheet'
import { CredencialesDialog } from './credenciales-dialog'

const ITEM = 'CONFIG_INTEGRACIONES'

const ESTADO_BADGE: Record<EstadoClienteApi, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  ACTIVO: { label: 'Activo', variant: 'default' },
  INACTIVO: { label: 'Inactivo', variant: 'secondary' },
  EXPIRADO: { label: 'Expirado', variant: 'outline' },
  REVOCADO: { label: 'Revocado', variant: 'destructive' },
}

const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : '—')

type Confirmacion = { tipo: 'regenerar' | 'revocar'; cliente: ClienteApi } | null

export function ClientesApiTab() {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const queryClient = useQueryClient()
  const { data, isPending } = useQuery(clientesApiListOptions())
  const { data: catalogoData } = useQuery(catalogoClientesApiOptions())
  const [formOpen, setFormOpen] = useState(false)
  const [editando, setEditando] = useState<ClienteApi | undefined>()
  const [credenciales, setCredenciales] = useState<{ nombre: string; clientId: string; clientSecret: string } | null>(null)
  const [confirmacion, setConfirmacion] = useState<Confirmacion>(null)

  const endpointDe = (codigo: string) => catalogoData?.data.endpoints.find((e) => e.codigo === codigo)

  const mostrarCredenciales = (c: ClienteApiConSecreto) =>
    setCredenciales({ nombre: c.nombre, clientId: c.clientId, clientSecret: c.clientSecret })

  const accion = useMutation({
    mutationFn: async (c: NonNullable<Confirmacion>) =>
      c.tipo === 'regenerar'
        ? { regenerado: (await clientesApiService.regenerarSecreto(c.cliente.id)).data }
        : { revocado: (await clientesApiService.revocar(c.cliente.id)).data },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: clientesApiKeys.all })
      setConfirmacion(null)
      if ('regenerado' in res && res.regenerado) mostrarCredenciales(res.regenerado)
      else toast.success('Cliente API revocado')
    },
    onError: (e: Error) => toast.error(e.message || 'No se pudo completar la acción'),
  })

  const clientes = data?.data ?? []

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-sm text-muted-foreground'>
          Sistemas de terceros que consumen la API Externa con usuario y contraseña. Cada uno tiene sus propios
          endpoints y mantenedores habilitados.
        </p>
        {puedeEscribir && (
          <Button onClick={() => { setEditando(undefined); setFormOpen(true) }}>
            <Icons.add className='mr-2 h-4 w-4' /> Nuevo cliente API
          </Button>
        )}
      </div>

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nombre</TableHead>
              <TableHead>Usuario (client_id)</TableHead>
              <TableHead>Responsable FAS</TableHead>
              <TableHead>Permisos</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Último uso</TableHead>
              <TableHead className='w-10' />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isPending && (
              <TableRow><TableCell colSpan={7} className='text-center text-sm text-muted-foreground'>Cargando...</TableCell></TableRow>
            )}
            {!isPending && clientes.length === 0 && (
              <TableRow><TableCell colSpan={7} className='text-center text-sm text-muted-foreground'>Sin clientes API.</TableCell></TableRow>
            )}
            {clientes.map((c) => {
              const badge = ESTADO_BADGE[c.estado]
              const revocado = c.estado === 'REVOCADO'
              return (
                <TableRow key={c.id}>
                  <TableCell className='font-medium'>
                    {c.nombre}
                    <span className='block text-xs text-muted-foreground'>Creado {fecha(c.creadoEn)} por {c.creadoPorNombre}</span>
                  </TableCell>
                  <TableCell className='font-mono text-xs'>{c.clientId}</TableCell>
                  <TableCell>{c.usuario.nombre}</TableCell>
                  <TableCell>
                    <div className='flex flex-wrap gap-1'>
                      {c.endpoints.map((e) => {
                        const ep = endpointDe(e)
                        return (
                          <Badge key={e} variant='outline' title={ep ? `${ep.metodo} ${ep.ruta}` : e}>
                            {ep?.etiqueta ?? e}
                            {e === 'MAESTROS_GET' && ` (${c.maestros.length})`}
                          </Badge>
                        )
                      })}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                    {c.expiraEn && !revocado && <span className='block text-xs text-muted-foreground'>Expira {fecha(c.expiraEn)}</span>}
                  </TableCell>
                  <TableCell className='text-xs'>{fecha(c.ultimoUsoEn)}</TableCell>
                  <TableCell>
                    {puedeEscribir && !revocado && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant='ghost' size='icon' className='h-8 w-8' aria-label='Acciones'>
                            <Icons.ellipsis className='h-4 w-4' />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align='end'>
                          <DropdownMenuItem onClick={() => { setEditando(c); setFormOpen(true) }}>
                            <Icons.edit className='mr-2 h-4 w-4' /> Editar permisos
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setConfirmacion({ tipo: 'regenerar', cliente: c })}>
                            <Icons.lock className='mr-2 h-4 w-4' /> Regenerar contraseña
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className='text-destructive' onClick={() => setConfirmacion({ tipo: 'revocar', cliente: c })}>
                            <Icons.circleX className='mr-2 h-4 w-4' /> Revocar
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <ClienteApiFormSheet
        item={editando}
        open={formOpen}
        onOpenChange={setFormOpen}
        onCreated={mostrarCredenciales}
      />
      <CredencialesDialog credenciales={credenciales} onClose={() => setCredenciales(null)} />

      <AlertDialog open={!!confirmacion} onOpenChange={(o) => { if (!o) setConfirmacion(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmacion?.tipo === 'regenerar' ? 'Regenerar contraseña' : 'Revocar cliente API'} — {confirmacion?.cliente.nombre}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmacion?.tipo === 'regenerar'
                ? 'Se genera una contraseña nueva. La actual y todos los tokens ya emitidos dejan de funcionar de inmediato: el tercero debe actualizarla.'
                : 'El cliente pierde el acceso de inmediato y de forma definitiva (no se puede reactivar). Para una pausa temporal, desactívalo desde "Editar permisos".'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={accion.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={accion.isPending}
              className={confirmacion?.tipo === 'revocar' ? 'bg-destructive text-white hover:bg-destructive/90' : undefined}
              onClick={(e) => { e.preventDefault(); if (confirmacion) accion.mutate(confirmacion) }}
            >
              {confirmacion?.tipo === 'regenerar' ? 'Regenerar' : 'Revocar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

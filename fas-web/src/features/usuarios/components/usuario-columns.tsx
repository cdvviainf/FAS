'use client'

import { DataTableColumnHeader } from '@/components/ui/table/data-table-column-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { AlertModal } from '@/components/modal/alert-modal'
import { Icons } from '@/components/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ColumnDef } from '@tanstack/react-table'
import { usuariosService } from '../service'
import { usuariosKeys } from '../queries'
import type { Usuario } from '../types'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { ResetPasswordDialog } from './reset-password-dialog'

function UsuarioCellAction({ usuario }: { usuario: Usuario }) {
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [resetPasswordOpen, setResetPasswordOpen] = useState(false)
  const [revocarOpen, setRevocarOpen] = useState(false)
  const queryClient = useQueryClient()
  const router = useRouter()
  const puedeEscribir = usePuedeEscribir('CONFIG_USUARIOS')

  const deleteMutation = useMutation({
    mutationFn: () => usuariosService.remove(usuario.id),
    onSuccess: () => {
      toast.success('Usuario eliminado')
      setDeleteOpen(false)
      queryClient.invalidateQueries({ queryKey: usuariosKeys.all })
    },
    onError: (e: Error) => toast.error(e.message || 'Error al eliminar el usuario'),
  })

  const revocarMutation = useMutation({
    mutationFn: () => usuariosService.revocarAppTerreno(usuario.id),
    onSuccess: (r) => {
      toast.success(r.revocados > 0 ? 'Acceso a la app de terreno revocado' : 'El usuario no tenía acceso vigente a la app de terreno')
      setRevocarOpen(false)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al revocar el acceso'),
  })

  return (
    <>
      <AlertModal
        isOpen={revocarOpen}
        onClose={() => setRevocarOpen(false)}
        onConfirm={() => revocarMutation.mutate()}
        loading={revocarMutation.isPending}
        title='¿Revocar el acceso a la app de terreno?'
        description={`${usuario.nombre} deberá volver a ingresar en la app de terreno. El acceso en curso deja de valer en a lo más 15 minutos.`}
      />

      <AlertModal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate()}
        loading={deleteMutation.isPending}
      />

      <ResetPasswordDialog
        usuario={usuario}
        open={resetPasswordOpen}
        onClose={() => setResetPasswordOpen(false)}
      />

      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant='ghost' className='h-8 w-8 p-0'>
            <span className='sr-only'>Abrir menú</span>
            <Icons.ellipsis className='h-4 w-4' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuLabel>Acciones</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => router.push(`/dashboard/configuracion/usuarios/${usuario.id}`)}>
            <Icons.edit className='mr-2 h-4 w-4' />
            Editar
          </DropdownMenuItem>
          {puedeEscribir && (
            <DropdownMenuItem onClick={() => setResetPasswordOpen(true)}>
              <Icons.lock className='mr-2 h-4 w-4' />
              Restablecer contraseña
            </DropdownMenuItem>
          )}
          {puedeEscribir && (
            <DropdownMenuItem onClick={() => setRevocarOpen(true)}>
              <Icons.close className='mr-2 h-4 w-4' />
              Revocar acceso a la app de terreno
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => setDeleteOpen(true)}
            className='text-destructive focus:text-destructive'
          >
            <Icons.trash className='mr-2 h-4 w-4' />
            Eliminar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

export const usuarioColumns: ColumnDef<Usuario>[] = [
  {
    id: 'nombre',
    accessorKey: 'nombre',
    header: ({ column }) => <DataTableColumnHeader column={column} title='Nombre' />,
    cell: ({ row }) => (
      <div className='flex items-center gap-2'>
        <span className='font-medium'>{row.original.nombre}</span>
      </div>
    ),
  },
  {
    id: 'email',
    accessorKey: 'email',
    header: ({ column }) => <DataTableColumnHeader column={column} title='Email' />,
    cell: ({ cell }) => (
      <span className='text-sm text-muted-foreground font-mono'>{cell.getValue<string>()}</span>
    ),
  },
  {
    id: 'perfil',
    header: 'Perfil',
    cell: ({ row }) => (
      <span className='text-sm'>{row.original.perfil.descripcion}</span>
    ),
  },
  {
    id: 'esResponsableVenta',
    header: 'Responsable de Venta',
    cell: ({ row }) => row.original.esResponsableVenta ? <Badge variant='default'>Sí</Badge> : <span className='text-sm text-muted-foreground'>—</span>,
  },
  {
    id: 'esInspectorCalidad',
    header: 'Inspector Calidad',
    cell: ({ row }) => row.original.esInspectorCalidad ? <Badge variant='default'>Sí</Badge> : <span className='text-sm text-muted-foreground'>—</span>,
  },
  {
    id: 'puedeEditarCierresAjenos',
    header: 'Edita Cierres de otros',
    cell: ({ row }) => row.original.puedeEditarCierresAjenos ? <Badge variant='default'>Sí</Badge> : <span className='text-sm text-muted-foreground'>—</span>,
  },
  {
    id: 'whatsapp',
    accessorKey: 'whatsapp',
    header: 'WhatsApp',
    enableSorting: false,
    cell: ({ cell }) => (
      <span className='text-sm text-muted-foreground'>{cell.getValue<string>() ?? '—'}</span>
    ),
  },
  {
    id: 'actions',
    size: 50,
    cell: ({ row }) => <UsuarioCellAction usuario={row.original} />,
  },
]

'use client'

import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Icons } from '@/components/icons'
import { clientesApiService } from '../service'
import { catalogoClientesApiOptions, clientesApiKeys, usuariosClientesApiOptions } from '../queries'
import type { ClienteApi, ClienteApiConSecreto } from '../types'

interface ClienteApiFormSheetProps {
  item?: ClienteApi
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (cliente: ClienteApiConSecreto) => void
}

export function ClienteApiFormSheet({ item, open, onOpenChange, onCreated }: ClienteApiFormSheetProps) {
  const isEdit = !!item
  const queryClient = useQueryClient()
  const { data: catalogoData } = useQuery({ ...catalogoClientesApiOptions(), enabled: open })
  const { data: usuariosData } = useQuery(usuariosClientesApiOptions(open))
  const catalogo = catalogoData?.data
  const usuarios = usuariosData?.data ?? []

  const [nombre, setNombre] = useState('')
  const [usuarioId, setUsuarioId] = useState<string | null>(null)
  const [expiraEn, setExpiraEn] = useState('')
  const [activo, setActivo] = useState(true)
  const [endpoints, setEndpoints] = useState<string[]>([])
  const [maestros, setMaestros] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setErrors({})
    setNombre(item?.nombre ?? '')
    setUsuarioId(item?.usuario.id ?? null)
    setExpiraEn(item?.expiraEn ? item.expiraEn.slice(0, 10) : '')
    setActivo(item?.activo ?? true)
    setEndpoints(item?.endpoints ?? [])
    setMaestros(item?.maestros ?? [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id])

  const maestrosPorGrupo = useMemo(() => {
    const grupos = new Map<string, NonNullable<typeof catalogo>['maestros']>()
    for (const m of catalogo?.maestros ?? []) grupos.set(m.grupo, [...(grupos.get(m.grupo) ?? []), m])
    return [...grupos.entries()]
  }, [catalogo])

  const leeMaestros = endpoints.includes('MAESTROS_GET')
  // Un permiso que el admin no tiene no se puede AGREGAR, pero si ya estaba
  // otorgado se muestra marcado y se puede quitar.
  const editable = (otorgable: boolean, marcado: boolean) => otorgable || marcado

  function alternar(lista: string[], set: (v: string[]) => void, codigo: string, marcado: boolean) {
    set(marcado ? [...new Set([...lista, codigo])] : lista.filter((c) => c !== codigo))
  }

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        nombre: nombre.trim(),
        usuarioId: usuarioId!,
        expiraEn: expiraEn || null,
        endpoints,
        maestros: leeMaestros ? maestros : [],
      }
      if (isEdit) return { editado: (await clientesApiService.update(item!.id, { ...payload, activo })).data }
      return { creado: (await clientesApiService.create(payload)).data }
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: clientesApiKeys.all })
      toast.success(isEdit ? 'Cliente API actualizado' : 'Cliente API creado')
      onOpenChange(false)
      if ('creado' in res && res.creado) onCreated?.(res.creado)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al guardar el cliente API'),
  })

  function handleSubmit() {
    const e: Record<string, string> = {}
    if (nombre.trim().length < 3) e.nombre = 'El nombre es requerido (mín. 3 caracteres)'
    if (!usuarioId) e.usuarioId = 'El usuario responsable es requerido'
    if (endpoints.length === 0) e.endpoints = 'Habilita al menos un endpoint'
    if (leeMaestros && maestros.length === 0) e.maestros = 'Selecciona al menos un mantenedor'
    setErrors(e)
    if (Object.keys(e).length === 0) mutation.mutate()
  }

  const otorgablesMaestros = (catalogo?.maestros ?? []).filter((m) => m.otorgable).map((m) => m.codigo)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className='flex w-full flex-col sm:max-w-xl'>
        <SheetHeader>
          <SheetTitle>{isEdit ? `Editar cliente API ${item?.nombre}` : 'Nuevo cliente API'}</SheetTitle>
          <SheetDescription>
            Sistema de un tercero que consume la API Externa con usuario y contraseña. Define qué endpoints y qué
            mantenedores tiene disponibles.
          </SheetDescription>
        </SheetHeader>

        <div className='flex-1 space-y-5 overflow-auto px-1 py-2'>
          <div className='space-y-1.5'>
            <Label>Nombre <span className='text-destructive'>*</span></Label>
            <Input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder='ERP Cliente X — producción' />
            {errors.nombre && <p className='text-xs text-destructive'>{errors.nombre}</p>}
          </div>

          <div className='space-y-1.5'>
            <Label>Usuario FAS responsable <span className='text-destructive'>*</span></Label>
            <Combobox
              value={usuarioId}
              onChange={(v) => setUsuarioId(v || null)}
              placeholder='Selecciona un usuario'
              searchPlaceholder='Buscar usuario...'
              options={usuarios.map((u) => ({ value: u.id, label: `${u.nombre} (${u.email})` }))}
            />
            <p className='text-xs text-muted-foreground'>
              Queda como autor y responsable de venta de lo que registre este cliente (p. ej. los Cierres Comerciales).
            </p>
            {errors.usuarioId && <p className='text-xs text-destructive'>{errors.usuarioId}</p>}
          </div>

          <div className='flex flex-wrap items-end gap-6'>
            <div className='space-y-1.5'>
              <Label>Expira el</Label>
              <Input type='date' className='w-44' value={expiraEn} onChange={(e) => setExpiraEn(e.target.value)} />
              <p className='text-xs text-muted-foreground'>Vacío = sin vencimiento.</p>
            </div>
            {isEdit && (
              <div className='flex items-center gap-2 pb-6'>
                <Switch id='activo-cliente-api' checked={activo} onCheckedChange={setActivo} />
                <Label htmlFor='activo-cliente-api'>Activo</Label>
              </div>
            )}
          </div>

          <div className='space-y-2'>
            <Label>Endpoints habilitados <span className='text-destructive'>*</span></Label>
            <div className='space-y-2 rounded-md border p-3'>
              {(catalogo?.endpoints ?? []).map((ep) => {
                const marcado = endpoints.includes(ep.codigo)
                return (
                  <label key={ep.codigo} className='flex items-start gap-2 text-sm'>
                    <Checkbox
                      checked={marcado}
                      disabled={!editable(ep.otorgable, marcado)}
                      onCheckedChange={(v) => alternar(endpoints, setEndpoints, ep.codigo, v === true)}
                      className='mt-0.5'
                    />
                    <span>
                      <span className='font-medium'>{ep.descripcion}</span>
                      <span className='block font-mono text-xs text-muted-foreground'>{ep.metodo} {ep.ruta}</span>
                      {!ep.otorgable && <span className='block text-xs text-muted-foreground'>No tienes este permiso: no puedes otorgarlo.</span>}
                    </span>
                  </label>
                )
              })}
            </div>
            {errors.endpoints && <p className='text-xs text-destructive'>{errors.endpoints}</p>}
          </div>

          {leeMaestros && (
            <div className='space-y-2'>
              <div className='flex items-center justify-between'>
                <Label>Mantenedores disponibles <span className='text-destructive'>*</span></Label>
                <div className='flex gap-1'>
                  <Button type='button' variant='ghost' size='sm' onClick={() => setMaestros([...new Set([...maestros, ...otorgablesMaestros])])}>
                    Todos
                  </Button>
                  <Button type='button' variant='ghost' size='sm' onClick={() => setMaestros([])}>
                    Ninguno
                  </Button>
                </div>
              </div>
              <div className='space-y-3 rounded-md border p-3'>
                {maestrosPorGrupo.map(([grupo, lista]) => (
                  <div key={grupo}>
                    <p className='mb-1.5 text-xs font-medium uppercase text-muted-foreground'>{grupo}</p>
                    <div className='grid grid-cols-1 gap-1.5 sm:grid-cols-2'>
                      {lista.map((m) => {
                        const marcado = maestros.includes(m.codigo)
                        return (
                          <label key={m.codigo} className='flex items-center gap-2 text-sm' title={m.otorgable ? undefined : 'No tienes acceso a este mantenedor'}>
                            <Checkbox
                              checked={marcado}
                              disabled={!editable(m.otorgable, marcado)}
                              onCheckedChange={(v) => alternar(maestros, setMaestros, m.codigo, v === true)}
                            />
                            <span className={m.otorgable ? undefined : 'text-muted-foreground'}>{m.descripcion}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {errors.maestros && <p className='text-xs text-destructive'>{errors.maestros}</p>}
            </div>
          )}
        </div>

        <SheetFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)} disabled={mutation.isPending}>Cancelar</Button>
          <Button onClick={handleSubmit} isLoading={mutation.isPending}>
            <Icons.check className='mr-1 h-4 w-4' /> {isEdit ? 'Guardar cambios' : 'Crear y ver credenciales'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

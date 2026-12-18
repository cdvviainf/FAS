'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { AlertModal } from '@/components/modal/alert-modal'
import { createMantenedorService } from '@/features/mantenedor-simple/service'
import { GeoPasteButton } from '@/components/shared/geo-paste-button'
import { Combobox } from '@/components/ui/combobox'
import { Icons } from '@/components/icons'
import { ComunaQuickCreate } from '@/features/comunas/components/comuna-quick-create'
import { prefijosCodigoService } from '@/features/prefijos-codigo/service'
import { entidadDetailOptions, entidadesKeys, paisesOptions, comunasOptions } from '../queries'
import { entidadesService } from '../service'
import type {
  TipoEntidad,
  EntidadCreateInput,
  DireccionCreateInput,
  ContactoCreateInput,
  DireccionItem,
  ContactoItem,
  RolRelacionCliente,
  EntidadRelacionada,
} from '../types'
import { TIPOS_ENTIDAD_ORDEN, TIPO_ENTIDAD_LABELS } from '../types'

// Mapea cada campo validado a la pestaña donde vive su input, para poder saltar
// automáticamente a la pestaña con el primer error (el formulario está dividido
// en Tabs y un error en una pestaña no activa quedaba invisible para el usuario).
const FIELD_TAB: Record<string, 'entidad' | 'direcciones' | 'contactos'> = {
  codigo: 'entidad',
  descripcion: 'entidad',
  razonSocial: 'entidad',
  paisId: 'entidad',
  tipos: 'entidad',
  notifyIds: 'entidad',
  consignatarioIds: 'entidad',
  email: 'entidad',
  giro: 'entidad',
  identificador: 'entidad',
  csp: 'entidad',
  nombreSag: 'entidad',
  packingDescripcion: 'entidad',
  packingNombreSag: 'entidad',
  packingCsp: 'entidad',
  taxId: 'entidad',
  direcciones: 'direcciones',
  direccionesPorDefecto: 'direcciones',
}

// ─── Validation helpers ───────────────────────────────────────────────────────

function validarRutChileno(rut: string): boolean {
  const clean = rut.replace(/[.\-\s]/g, '').toUpperCase()
  if (!/^\d{7,8}[0-9K]$/.test(clean)) return false
  const body = clean.slice(0, -1)
  const dv = clean.slice(-1)
  let sum = 0
  let mult = 2
  for (let i = body.length - 1; i >= 0; i--) {
    sum += parseInt(body[i]) * mult
    mult = mult === 7 ? 2 : mult + 1
  }
  const expected = 11 - (sum % 11)
  const expectedStr = expected === 11 ? '0' : expected === 10 ? 'K' : String(expected)
  return dv === expectedStr
}

// ─── Dialog de Dirección ──────────────────────────────────────────────────────

interface DireccionDialogProps {
  open: boolean
  initial?: Partial<DireccionCreateInput> & { id?: number }
  // País de la entidad: se predetermina en direcciones nuevas (cambiable).
  defaultPaisId: number | null
  onClose: () => void
  onSave: (data: DireccionCreateInput & { id?: number }) => Promise<void>
  isSaving: boolean
  paises: { id: number; descripcion: string; esPaisNacional: boolean }[]
  comunas: { id: number; descripcion: string }[]
}

function DireccionDialog({ open, initial, defaultPaisId, onClose, onSave, isSaving, paises, comunas }: DireccionDialogProps) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<DireccionCreateInput>({
    codigo: '',
    descripcion: '',
    paisId: defaultPaisId ?? 0,
    comunaId: null,
    direccion: '',
    esPorDefecto: false,
    latitud: null,
    longitud: null,
    puertoId: null,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})

  // Puertos de la empresa activa, para asociar la dirección a un puerto (opcional).
  const { data: puertosData } = useQuery({
    queryKey: ['puertos-options-direccion'],
    queryFn: () => createMantenedorService('puertos').list({ limit: 300 }),
    enabled: open,
    staleTime: 60_000,
  })
  const puertos = puertosData?.data ?? []

  useEffect(() => {
    if (open) {
      setForm({
        codigo: initial?.codigo ?? '',
        descripcion: initial?.descripcion ?? '',
        paisId: initial?.paisId ?? defaultPaisId ?? (paises[0]?.id ?? 0),
        comunaId: initial?.comunaId ?? null,
        direccion: initial?.direccion ?? '',
        esPorDefecto: initial?.esPorDefecto ?? false,
        latitud: initial?.latitud ?? null,
        longitud: initial?.longitud ?? null,
        puertoId: initial?.puertoId ?? null,
      })
      setErrors({})
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // La comuna solo aplica (y se exige) cuando el país seleccionado es el
  // nacional (Chile) — no cuando la entidad/dirección es extranjera.
  const selectedPaisEsChile = paises.find((p) => p.id === form.paisId)?.esPaisNacional ?? false

  function validate(): boolean {
    const e: Record<string, string> = {}
    if (!form.codigo.trim()) e.codigo = 'El código es requerido'
    if (!form.descripcion.trim()) e.descripcion = 'La descripción es requerida'
    if (!form.direccion.trim()) e.direccion = 'La dirección es requerida'
    if (!form.paisId) e.paisId = 'El país es requerido'
    if (selectedPaisEsChile && !form.comunaId) e.comunaId = 'La comuna es requerida para Chile'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function handleSubmit() {
    if (!validate()) return
    await onSave({ ...form, id: initial?.id })
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{initial?.id ? 'Editar Dirección' : 'Nueva Dirección'}</DialogTitle>
        </DialogHeader>
        <div className='grid gap-4 py-2'>
          <div className='grid grid-cols-2 gap-3'>
            <div className='space-y-1.5'>
              <Label>Código <span className='text-destructive'>*</span></Label>
              <Input
                value={form.codigo}
                onChange={(e) => setForm((f) => ({ ...f, codigo: e.target.value }))}
                placeholder='PPAL'
              />
              {errors.codigo && <p className='text-xs text-destructive'>{errors.codigo}</p>}
            </div>
            <div className='space-y-1.5'>
              <Label>País <span className='text-destructive'>*</span></Label>
              <Combobox
                value={form.paisId ? String(form.paisId) : ''}
                onChange={(v) => setForm((f) => ({ ...f, paisId: parseInt(v), comunaId: null }))}
                placeholder='País...'
                searchPlaceholder='Buscar país...'
                options={paises.map((p) => ({ value: String(p.id), label: p.descripcion }))}
              />
              {errors.paisId && <p className='text-xs text-destructive'>{errors.paisId}</p>}
            </div>
          </div>
          <div className='space-y-1.5'>
            <Label>Descripción <span className='text-destructive'>*</span></Label>
            <Input
              value={form.descripcion}
              onChange={(e) => setForm((f) => ({ ...f, descripcion: e.target.value }))}
              placeholder='Ej: Casa matriz, Bodega Norte'
            />
            {errors.descripcion && <p className='text-xs text-destructive'>{errors.descripcion}</p>}
          </div>
          <div className='space-y-1.5'>
            <Label>Dirección <span className='text-destructive'>*</span></Label>
            <Textarea
              rows={3}
              value={form.direccion}
              onChange={(e) => setForm((f) => ({ ...f, direccion: e.target.value }))}
              placeholder='Ej: Av. Los Leones 1234, Providencia'
            />
            {errors.direccion && <p className='text-xs text-destructive'>{errors.direccion}</p>}
          </div>
          {selectedPaisEsChile && (
            <div className='space-y-1.5'>
              <Label>Comuna <span className='text-destructive'>*</span></Label>
              <div className='flex gap-2'>
                <Combobox
                  className='flex-1'
                  value={form.comunaId ? String(form.comunaId) : ''}
                  onChange={(v) => setForm((f) => ({ ...f, comunaId: parseInt(v) }))}
                  placeholder='Seleccionar comuna...'
                  searchPlaceholder='Buscar comuna...'
                  options={comunas.map((c) => ({ value: String(c.id), label: c.descripcion }))}
                />
                <ComunaQuickCreate
                  onCreated={(nuevaComuna) => {
                    queryClient.invalidateQueries({ queryKey: entidadesKeys.comunas })
                    setForm((f) => ({ ...f, comunaId: nuevaComuna.id }))
                  }}
                />
              </div>
              {errors.comunaId && <p className='text-xs text-destructive'>{errors.comunaId}</p>}
            </div>
          )}
          <div className='flex items-center justify-between'>
            <Label className='text-sm font-medium text-muted-foreground'>Coordenadas (opcional)</Label>
            <GeoPasteButton
              onPegado={({ lat, lng }) => setForm((f) => ({ ...f, latitud: lat, longitud: lng }))}
            />
          </div>
          <div className='grid grid-cols-2 gap-3'>
            <div className='space-y-1.5'>
              <Label>Latitud</Label>
              <Input
                type='number'
                step='any'
                value={form.latitud ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, latitud: e.target.value === '' ? null : parseFloat(e.target.value) }))}
                placeholder='-33.4489'
              />
            </div>
            <div className='space-y-1.5'>
              <Label>Longitud</Label>
              <Input
                type='number'
                step='any'
                value={form.longitud ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, longitud: e.target.value === '' ? null : parseFloat(e.target.value) }))}
                placeholder='-70.6693'
              />
            </div>
          </div>
          <p className='text-xs text-muted-foreground -mt-2'>
            Geolocalización opcional. Facilita ubicar el predio en solicitudes de inspección.
          </p>
          <div className='space-y-1.5'>
            <Label>Puerto asociado (opcional)</Label>
            <Select
              value={form.puertoId ? String(form.puertoId) : 'NINGUNO'}
              onValueChange={(v) => setForm((f) => ({ ...f, puertoId: v === 'NINGUNO' ? null : parseInt(v) }))}
            >
              <SelectTrigger><SelectValue placeholder='Sin puerto' /></SelectTrigger>
              <SelectContent>
                <SelectItem value='NINGUNO'>Sin puerto</SelectItem>
                {puertos.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>{p.descripcion}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className='text-xs text-muted-foreground'>
              Para agentes de aduana: a qué puerto corresponde esta dirección. Se usa para elegir la dirección de entrega en la Guía de Despacho de exportación.
            </p>
          </div>
          <div className='flex items-center gap-2'>
            <Switch
              id='esPorDefecto-dir'
              checked={form.esPorDefecto}
              onCheckedChange={(v) => setForm((f) => ({ ...f, esPorDefecto: v }))}
            />
            <Label htmlFor='esPorDefecto-dir'>Dirección por defecto</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={isSaving}>Cancelar</Button>
          <Button onClick={handleSubmit} isLoading={isSaving}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Dialog de Contacto ───────────────────────────────────────────────────────

type ContactoDialogData = ContactoCreateInput & { id?: number }

interface ContactoDialogProps {
  open: boolean
  initial?: Partial<ContactoCreateInput> & { id?: number; rut?: string; whatsapp?: string }
  onClose: () => void
  onSave: (data: ContactoDialogData) => Promise<void>
  isSaving: boolean
}

function ContactoDialog({ open, initial, onClose, onSave, isSaving }: ContactoDialogProps) {
  const [form, setForm] = useState<ContactoCreateInput>({
    codigo: '',
    nombre: '',
    rut: '',
    whatsapp: '',
    email: '',
    telefono: '',
    tipo: '',
    esRepresentanteLegal: false,
    esComprador: false,
    esDocumental: false,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (open) {
      setForm({
        codigo: initial?.codigo ?? '',
        nombre: initial?.nombre ?? '',
        rut: initial?.rut ?? '',
        whatsapp: initial?.whatsapp ?? '',
        email: initial?.email ?? '',
        telefono: initial?.telefono ?? '',
        tipo: initial?.tipo ?? '',
        esRepresentanteLegal: initial?.esRepresentanteLegal ?? false,
        esComprador: initial?.esComprador ?? false,
        esDocumental: initial?.esDocumental ?? false,
      })
      setErrors({})
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  function validate(): boolean {
    const e: Record<string, string> = {}
    if (!form.codigo.trim()) e.codigo = 'El código es requerido'
    if (!form.nombre.trim()) e.nombre = 'El nombre es requerido'
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'Email inválido'
    if (form.esRepresentanteLegal) {
      if (!form.rut?.trim()) {
        e.rut = 'El RUT es requerido para el representante legal'
      } else if (!validarRutChileno(form.rut.trim())) {
        e.rut = 'RUT inválido'
      }
    }
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function handleSubmit() {
    if (!validate()) return
    await onSave({
      codigo: form.codigo.trim(),
      nombre: form.nombre.trim(),
      rut: form.rut?.trim() || undefined,
      whatsapp: form.whatsapp?.trim() || undefined,
      email: form.email?.trim() || undefined,
      telefono: form.telefono?.trim() || undefined,
      tipo: form.tipo?.trim() || undefined,
      esRepresentanteLegal: form.esRepresentanteLegal,
      esComprador: form.esComprador ?? false,
      esDocumental: form.esDocumental ?? false,
      id: initial?.id,
    })
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{initial?.id ? 'Editar Contacto' : 'Nuevo Contacto'}</DialogTitle>
        </DialogHeader>
        <div className='grid gap-4 py-2'>
          <div className='grid grid-cols-2 gap-3'>
            <div className='space-y-1.5'>
              <Label>Código <span className='text-destructive'>*</span></Label>
              <Input
                value={form.codigo}
                onChange={(e) => setForm((f) => ({ ...f, codigo: e.target.value }))}
                placeholder='CONT1'
              />
              {errors.codigo && <p className='text-xs text-destructive'>{errors.codigo}</p>}
            </div>
            <div className='space-y-1.5'>
              <Label>Tipo</Label>
              <Input
                value={form.tipo ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value }))}
                placeholder='Ej: Ventas, Finanzas...'
              />
            </div>
          </div>
          <div className='space-y-1.5'>
            <Label>Nombre <span className='text-destructive'>*</span></Label>
            <Input
              value={form.nombre}
              onChange={(e) => setForm((f) => ({ ...f, nombre: e.target.value }))}
              placeholder='Nombre completo'
            />
            {errors.nombre && <p className='text-xs text-destructive'>{errors.nombre}</p>}
          </div>
          {/* Comprador: el Cierre Comercial preselecciona el primer comprador del cliente. */}
          <div className='flex flex-wrap items-center gap-6'>
            <div className='flex items-center gap-2'>
              <Checkbox
                id='esComprador'
                checked={form.esComprador ?? false}
                onCheckedChange={(v) => setForm((f) => ({ ...f, esComprador: v === true }))}
              />
              <Label htmlFor='esComprador' className='font-normal'>Es comprador</Label>
            </div>
            {/* Documental: el Instructivo de Embarque lo lista bajo la entidad. */}
            <div className='flex items-center gap-2'>
              <Checkbox
                id='esDocumental'
                checked={form.esDocumental ?? false}
                onCheckedChange={(v) => setForm((f) => ({ ...f, esDocumental: v === true }))}
              />
              <Label htmlFor='esDocumental' className='font-normal'>Es contacto documental</Label>
            </div>
          </div>
          <div className='grid grid-cols-2 gap-3'>
            <div className='space-y-1.5'>
              <Label>Teléfono</Label>
              <Input
                value={form.telefono ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, telefono: e.target.value }))}
                placeholder='+56 9 1234 5678'
              />
            </div>
            <div className='space-y-1.5'>
              <Label>WhatsApp</Label>
              <Input
                value={form.whatsapp ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, whatsapp: e.target.value }))}
                placeholder='+56 9 1234 5678'
              />
            </div>
          </div>
          <div className='space-y-1.5'>
            <Label>Email</Label>
            <Input
              type='email'
              value={form.email ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              placeholder='contacto@empresa.cl'
            />
            {errors.email && <p className='text-xs text-destructive'>{errors.email}</p>}
          </div>
          <div className='flex items-center gap-2'>
            <Switch
              id='esRepLegal'
              checked={form.esRepresentanteLegal}
              onCheckedChange={(v) => setForm((f) => ({ ...f, esRepresentanteLegal: v }))}
            />
            <Label htmlFor='esRepLegal'>Es Representante Legal</Label>
          </div>
          {form.esRepresentanteLegal && (
            <div className='space-y-1.5'>
              <Label>RUT <span className='text-destructive'>*</span></Label>
              <Input
                value={form.rut ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, rut: e.target.value }))}
                placeholder='12.345.678-9'
              />
              {errors.rut && <p className='text-xs text-destructive'>{errors.rut}</p>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={isSaving}>Cancelar</Button>
          <Button onClick={handleSubmit} isLoading={isSaving}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Notify / Consignatarios del Cliente Extranjero ──────────────────────────
// (2026-11-05, rev.) El propio cliente actúa como Notify/Consignatario si
// tiene ese tipo marcado (va primero). Aquí se agregan OTRAS entidades; el
// orden es el del Cierre Comercial, que preselecciona el primero.

type RelacionesState = Record<RolRelacionCliente, EntidadRelacionada[]>

const ROL_LABELS: Record<RolRelacionCliente, { singular: string; plural: string }> = {
  CONSIGNATARIO: { singular: 'Consignatario', plural: 'Consignatarios' },
  NOTIFY: { singular: 'Notify', plural: 'Notify' },
}

interface RelacionRolListProps {
  rol: RolRelacionCliente
  selfActua: boolean
  selfLabel: string
  entidadId?: number
  items: EntidadRelacionada[]
  onChange: (items: EntidadRelacionada[]) => void
  error?: string
}

function RelacionRolList({ rol, selfActua, selfLabel, entidadId, items, onChange, error }: RelacionRolListProps) {
  const { data } = useQuery({
    queryKey: ['entidades-relacionables', rol],
    queryFn: () => entidadesService.list({ tipo: rol, activo: true, limit: 500 }),
    staleTime: 60_000,
  })
  const candidatas = (data?.data ?? []).filter((e) => e.id !== entidadId && !items.some((i) => i.id === e.id))
  const label = ROL_LABELS[rol]

  function mover(idx: number, delta: number) {
    const dest = idx + delta
    if (dest < 0 || dest >= items.length) return
    const copia = [...items]
    ;[copia[idx], copia[dest]] = [copia[dest], copia[idx]]
    onChange(copia)
  }

  return (
    <div className='space-y-2'>
      <Label>{label.plural} <span className='text-destructive'>*</span></Label>
      <ol className='space-y-1'>
        {selfActua && (
          <li className='flex items-center justify-between rounded-md border bg-muted/40 px-3 py-1.5 text-sm'>
            <span>
              <span className='text-muted-foreground mr-2'>1.</span>
              {selfLabel || 'Este cliente'} <Badge variant='secondary' className='ml-1 text-xs'>el mismo cliente</Badge>
            </span>
            <span className='text-muted-foreground text-xs'>desmarca el tipo {label.singular} para quitarlo</span>
          </li>
        )}
        {items.map((e, idx) => (
          <li key={e.id} className='flex items-center justify-between rounded-md border px-3 py-1.5 text-sm'>
            <span>
              <span className='text-muted-foreground mr-2'>{idx + (selfActua ? 2 : 1)}.</span>
              {e.codigo} — {e.razonSocial || e.descripcion}
              {(e.activo === false || e.eliminadoEn) && <Badge variant='outline' className='ml-2 text-xs'>inactiva</Badge>}
            </span>
            <span className='flex gap-1'>
              <Button type='button' variant='ghost' size='icon' className='h-7 w-7' disabled={idx === 0} onClick={() => mover(idx, -1)} title='Subir'>
                <Icons.chevronUp className='h-3.5 w-3.5' />
              </Button>
              <Button type='button' variant='ghost' size='icon' className='h-7 w-7' disabled={idx === items.length - 1} onClick={() => mover(idx, 1)} title='Bajar'>
                <Icons.chevronDown className='h-3.5 w-3.5' />
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='h-7 w-7 text-destructive hover:text-destructive'
                onClick={() => onChange(items.filter((x) => x.id !== e.id))}
                title='Quitar'
              >
                <Icons.trash className='h-3.5 w-3.5' />
              </Button>
            </span>
          </li>
        ))}
        {!selfActua && items.length === 0 && (
          <li className='text-muted-foreground text-xs'>Sin {label.plural.toLowerCase()}: agrega al menos uno o marca el tipo {label.singular}.</li>
        )}
      </ol>
      <Combobox
        value=''
        onChange={(v) => {
          const e = candidatas.find((x) => String(x.id) === v)
          if (e) onChange([...items, { id: e.id, codigo: e.codigo, descripcion: e.descripcion, razonSocial: e.razonSocial, tipos: e.tipos }])
        }}
        placeholder={`Agregar ${label.singular.toLowerCase()}...`}
        searchPlaceholder='Buscar entidad...'
        emptyText={`Sin entidades con tipo ${label.singular}`}
        options={candidatas.map((x) => ({ value: String(x.id), label: `${x.codigo} — ${x.razonSocial || x.descripcion}` }))}
      />
      {error && <p className='text-xs text-destructive'>{error}</p>}
    </div>
  )
}

// ─── Tipo de entidad (default base fields) ────────────────────────────────────

interface BaseFields {
  codigo: string
  descripcion: string
  descripcionExtranjera: string
  razonSocial: string
  giro: string
  identificador: string
  paisId: number
  email: string
  telefono: string
  codigoExterno: string
  csp: string
  nombreSag: string
  taxId: string
  activo: boolean
  tipos: TipoEntidad[]
}

// ─── Main Form ────────────────────────────────────────────────────────────────

interface EntidadFormProps {
  entidadId?: number
}

export function EntidadForm({ entidadId }: EntidadFormProps) {
  const isEdit = !!entidadId
  const router = useRouter()
  const queryClient = useQueryClient()

  // ── Base fields ──
  const [fields, setFields] = useState<BaseFields>({
    codigo: '',
    descripcion: '',
    descripcionExtranjera: '',
    razonSocial: '',
    giro: '',
    identificador: '',
    paisId: 0,
    email: '',
    telefono: '',
    codigoExterno: '',
    csp: '',
    nombreSag: '',
    taxId: '',
    activo: true,
    tipos: [],
  })
  // Packing propio de un Productor (2026-12-17): se crea como entidad aparte.
  const [packingPropio, setPackingPropio] = useState({ descripcion: '', nombreSag: '', csp: '' })
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [activeTab, setActiveTab] = useState<'entidad' | 'direcciones' | 'contactos'>('entidad')

  // ── Sub-listas (para create: local state; para edit: desde API) ──
  const [localDirecciones, setLocalDirecciones] = useState<(DireccionCreateInput & { _localId: number })[]>([])
  const [localContactos, setLocalContactos] = useState<(ContactoCreateInput & { _localId: number })[]>([])
  const [relaciones, setRelaciones] = useState<RelacionesState>({ NOTIFY: [], CONSIGNATARIO: [] })
  const [localIdCounter, setLocalIdCounter] = useState(0)

  // ── Dialogs ──
  const [dirDialog, setDirDialog] = useState<{ open: boolean; initial?: Partial<DireccionCreateInput> & { id?: number }; localId?: number }>({ open: false })
  const [conDialog, setConDialog] = useState<{ open: boolean; initial?: Partial<ContactoCreateInput> & { id?: number }; localId?: number }>({ open: false })
  const [deleteDir, setDeleteDir] = useState<{ open: boolean; id?: number; localId?: number }>({ open: false })
  const [deleteCon, setDeleteCon] = useState<{ open: boolean; id?: number; localId?: number }>({ open: false })
  const [savingDir, setSavingDir] = useState(false)
  const [savingCon, setSavingCon] = useState(false)
  const [deletingDir, setDeletingDir] = useState(false)
  const [deletingCon, setDeletingCon] = useState(false)

  // ── Queries ──
  const { data: paisesData } = useQuery(paisesOptions())
  const { data: comunasData } = useQuery(comunasOptions())
  const { data: entidad, isLoading } = useQuery({
    ...entidadDetailOptions(entidadId ?? 0),
    enabled: isEdit,
  })

  const paises = paisesData?.data ?? []
  const comunas = comunasData?.data ?? []
  const paisOrigen = paises.find((p) => p.esPaisNacional)?.id ?? null
  const selectedPaisEsChile = fields.paisId === paisOrigen
  // Packing (compras.md §4.10, 2026-09-21): entidades que existen SOLO para
  // identificar dónde se embaló la fruta rara vez tienen RUT/giro cargados a
  // mano por Agrosan — se exime del RUT/giro obligatorios de Chile y se
  // asume un RUT genérico si no se indica uno (decisión de negocio).
  const esSoloPacking = fields.tipos.length === 1 && fields.tipos[0] === 'PACKING'
  // Packing (2026-12-17): CSP y Nombre SAG solo aplican a Packing (la Planta ya
  // no pide CSP). Un Productor que marca Packing no se vuelve Packing: se crea
  // una Entidad Packing APARTE con su mismo RUT (packingPropio), asociada a él.
  const esPacking = fields.tipos.includes('PACKING')
  const packingAparte = esPacking && fields.tipos.includes('PRODUCTOR')
  const cspRequerido = esPacking && !packingAparte
  const esClienteExtranjero = fields.tipos.includes('CLIENTE_EXTRANJERO')

  // ── Load existing entity ──
  useEffect(() => {
    if (entidad) {
      setFields({
        codigo: entidad.codigo,
        descripcion: entidad.descripcion,
        descripcionExtranjera: entidad.descripcionExtranjera ?? '',
        razonSocial: entidad.razonSocial,
        giro: entidad.giro ?? '',
        identificador: entidad.identificador ?? '',
        paisId: entidad.paisId,
        email: entidad.email ?? '',
        telefono: entidad.telefono ?? '',
        codigoExterno: entidad.codigoExterno ?? '',
        csp: entidad.csp ?? '',
        nombreSag: entidad.nombreSag ?? '',
        taxId: entidad.taxId ?? '',
        activo: entidad.activo,
        tipos: entidad.tipos,
      })
      const rels = entidad.relacionesComoCliente ?? []
      setRelaciones({
        NOTIFY: rels.filter((r) => r.rol === 'NOTIFY').map((r) => r.entidad),
        CONSIGNATARIO: rels.filter((r) => r.rol === 'CONSIGNATARIO').map((r) => r.entidad),
      })
    }
  }, [entidad])

  // ── Sugerencia de código (Prefijos de Código) — solo al crear ──
  const { data: codigoSugerido } = useQuery({
    queryKey: ['prefijo-codigo-siguiente', 'entidad'],
    queryFn: () => prefijosCodigoService.siguienteCodigo('entidad'),
    enabled: !isEdit,
    staleTime: 0,
  })

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!isEdit && codigoSugerido) setFields((f) => ({ ...f, codigo: codigoSugerido }))
  }, [codigoSugerido, isEdit])

  // ── Sugerencia de código para direcciones (Prefijos de Código, modelo
  // 'entidadDireccion'). null si no hay prefijo configurado → código manual.
  // Aplica tanto al crear como al editar (ambos modos agregan direcciones).
  const { data: codigoSugeridoDireccion } = useQuery({
    queryKey: ['prefijo-codigo-siguiente', 'entidadDireccion'],
    queryFn: () => prefijosCodigoService.siguienteCodigo('entidadDireccion'),
    staleTime: 0,
  })

  // ── Set default paisId on create when paises load ──
  useEffect(() => {
    if (!isEdit && !fields.paisId && paisOrigen) {
      setFields((f) => ({ ...f, paisId: paisOrigen }))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paisOrigen, isEdit])

  // ── Validation ──
  function validate(): boolean {
    const e: Record<string, string> = {}
    if (!fields.codigo.trim()) e.codigo = 'El código es requerido'
    if (!fields.descripcion.trim()) e.descripcion = 'El nombre es requerido'
    if (!fields.razonSocial.trim()) e.razonSocial = 'La razón social es requerida'
    if (!fields.paisId) e.paisId = 'El país es requerido'
    if (fields.tipos.length === 0) e.tipos = 'Debe seleccionar al menos un tipo'
    if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) e.email = 'Email inválido'
    if (selectedPaisEsChile && !esSoloPacking && fields.giro.trim() === '') e.giro = 'El giro es requerido para Chile'
    if (selectedPaisEsChile && !esSoloPacking && fields.identificador.trim()) {
      if (!validarRutChileno(fields.identificador)) e.identificador = 'RUT inválido'
    }
    if (cspRequerido && !fields.csp.trim()) e.csp = 'El CSP es requerido para Packing'
    if (cspRequerido && !fields.nombreSag.trim()) e.nombreSag = 'El Nombre SAG es requerido para Packing'
    if (packingAparte) {
      if (!packingPropio.descripcion.trim()) e.packingDescripcion = 'El nombre del packing es requerido'
      if (!packingPropio.nombreSag.trim()) e.packingNombreSag = 'El Nombre SAG del packing es requerido'
      if (!packingPropio.csp.trim()) e.packingCsp = 'El CSP del packing es requerido'
    }
    if (esClienteExtranjero && !fields.taxId.trim()) e.taxId = 'El TAXID es requerido para Cliente Extranjero'
    // Cliente Extranjero: al menos un Notify y un Consignatario (él mismo si
    // tiene el tipo marcado, u otra entidad agregada).
    if (esClienteExtranjero && !fields.tipos.includes('NOTIFY') && relaciones.NOTIFY.length === 0) {
      e.notifyIds = 'Agrega al menos un Notify o marca el tipo Notify'
    }
    if (esClienteExtranjero && !fields.tipos.includes('CONSIGNATARIO') && relaciones.CONSIGNATARIO.length === 0) {
      e.consignatarioIds = 'Agrega al menos un Consignatario o marca el tipo Consignatario'
    }
    if (!isEdit && !esSoloPacking && localDirecciones.length === 0) e.direcciones = 'Debe agregar al menos una dirección'
    if (!isEdit && !esSoloPacking && !localDirecciones.some((d) => d.esPorDefecto)) e.direccionesPorDefecto = 'Una dirección debe ser la principal'
    setFieldErrors(e)
    const firstErrorField = Object.keys(e)[0]
    if (firstErrorField) {
      setActiveTab(FIELD_TAB[firstErrorField] ?? 'entidad')
    }
    return Object.keys(e).length === 0
  }

  // ── Mutations ──
  const createMutation = useMutation({
    mutationFn: async (base: EntidadCreateInput) => {
      const created = await entidadesService.create(base)
      try {
        for (const dir of localDirecciones) {
          await entidadesService.createDireccion(created.id, {
            codigo: dir.codigo,
            descripcion: dir.descripcion,
            paisId: dir.paisId,
            comunaId: dir.comunaId ?? undefined,
            direccion: dir.direccion,
            esPorDefecto: dir.esPorDefecto,
          })
        }
        for (const con of localContactos) {
          await entidadesService.createContacto(created.id, {
            codigo: con.codigo,
            nombre: con.nombre,
            rut: con.rut || undefined,
            whatsapp: con.whatsapp || undefined,
            email: con.email || undefined,
            telefono: con.telefono || undefined,
            tipo: con.tipo || undefined,
            esRepresentanteLegal: con.esRepresentanteLegal,
            esComprador: con.esComprador ?? false,
            esDocumental: con.esDocumental ?? false,
          })
        }
      } catch (err) {
        await entidadesService.remove(created.id).catch(() => {})
        throw err
      }
      return created
    },
    onSuccess: () => {
      toast.success('Entidad creada correctamente')
      queryClient.invalidateQueries({ queryKey: entidadesKeys.all })
      router.push('/dashboard/configuracion/entidades')
    },
    onError: (e: Error) => toast.error(e.message || 'Error al crear la entidad'),
  })

  const updateMutation = useMutation({
    mutationFn: (data: Partial<EntidadCreateInput>) => entidadesService.update(entidadId!, data),
    onSuccess: () => {
      toast.success('Entidad actualizada correctamente')
      queryClient.invalidateQueries({ queryKey: entidadesKeys.all })
      queryClient.invalidateQueries({ queryKey: entidadesKeys.detail(entidadId!) })
      router.push('/dashboard/configuracion/entidades')
    },
    onError: (e: Error) => toast.error(e.message || 'Error al actualizar la entidad'),
  })

  function handleSubmit() {
    if (!validate()) {
      toast.error('Hay campos por corregir — revisa la pestaña marcada con el punto rojo')
      return
    }

    const payload: EntidadCreateInput = {
      codigo: fields.codigo.trim(),
      descripcion: fields.descripcion.trim(),
      descripcionExtranjera: fields.descripcionExtranjera.trim() || undefined,
      razonSocial: fields.razonSocial.trim(),
      giro: fields.giro.trim() || undefined,
      identificador: fields.identificador.trim() || (esSoloPacking ? '1-9' : undefined),
      paisId: fields.paisId,
      email: fields.email.trim() || undefined,
      telefono: fields.telefono.trim() || undefined,
      codigoExterno: fields.codigoExterno.trim() || undefined,
      // CSP / Nombre SAG solo para Packing (2026-12-17).
      csp: cspRequerido ? fields.csp.trim() || undefined : undefined,
      nombreSag: cspRequerido ? fields.nombreSag.trim() || undefined : undefined,
      taxId: fields.taxId.trim() || undefined,
      activo: fields.activo,
      tipos: fields.tipos,
      packingPropio: packingAparte
        ? { descripcion: packingPropio.descripcion.trim(), nombreSag: packingPropio.nombreSag.trim(), csp: packingPropio.csp.trim() }
        : undefined,
      notifyIds: esClienteExtranjero ? relaciones.NOTIFY.map((e) => e.id) : [],
      consignatarioIds: esClienteExtranjero ? relaciones.CONSIGNATARIO.map((e) => e.id) : [],
    }

    if (isEdit) {
      updateMutation.mutate(payload)
    } else {
      createMutation.mutate(payload)
    }
  }

  // ── Helpers para tipos ──
  function toggleTipo(tipo: TipoEntidad) {
    setFields((f) => {
      if (f.tipos.includes(tipo)) return { ...f, tipos: f.tipos.filter((t) => t !== tipo) }
      // Al marcar Cliente Extranjero, él mismo actúa como su Notify y
      // Consignatario (se marcan esos tipos; el usuario puede desmarcarlos y
      // agregar otras entidades en su lugar).
      const extra: TipoEntidad[] = tipo === 'CLIENTE_EXTRANJERO' ? ['NOTIFY', 'CONSIGNATARIO'] : []
      return { ...f, tipos: [...f.tipos, tipo, ...extra.filter((t) => !f.tipos.includes(t))] }
    })
  }

  // ── Dirección handlers (create mode: local; edit mode: API) ──
  const handleSaveDireccion = useCallback(async (data: DireccionCreateInput & { id?: number }) => {
    if (!isEdit) {
      if (dirDialog.localId !== undefined) {
        setLocalDirecciones((dirs) =>
          dirs.map((d) =>
            d._localId === dirDialog.localId ? { ...d, ...data } : d
          )
        )
      } else {
        const newId = localIdCounter
        setLocalIdCounter((n) => n + 1)
        setLocalDirecciones((dirs) => {
          const updated = data.esPorDefecto
            ? dirs.map((d) => ({ ...d, esPorDefecto: false }))
            : dirs
          return [...updated, { ...data, _localId: newId }]
        })
      }
      setDirDialog({ open: false })
      return
    }

    // Edit mode: call API
    setSavingDir(true)
    try {
      if (data.id) {
        await entidadesService.updateDireccion(entidadId!, data.id, data)
      } else {
        await entidadesService.createDireccion(entidadId!, data)
      }
      queryClient.invalidateQueries({ queryKey: entidadesKeys.detail(entidadId!) })
      setDirDialog({ open: false })
      toast.success('Dirección guardada')
    } catch (e) {
      toast.error((e as Error).message || 'Error al guardar dirección')
    } finally {
      setSavingDir(false)
    }
  }, [isEdit, entidadId, dirDialog.localId, localIdCounter, queryClient])

  const handleDeleteDireccion = useCallback(async () => {
    if (!isEdit) {
      setLocalDirecciones((dirs) => dirs.filter((d) => d._localId !== deleteDir.localId))
      setDeleteDir({ open: false })
      return
    }
    setDeletingDir(true)
    try {
      await entidadesService.deleteDireccion(entidadId!, deleteDir.id!)
      queryClient.invalidateQueries({ queryKey: entidadesKeys.detail(entidadId!) })
      setDeleteDir({ open: false })
      toast.success('Dirección eliminada')
    } catch (e) {
      toast.error((e as Error).message || 'Error al eliminar dirección')
    } finally {
      setDeletingDir(false)
    }
  }, [isEdit, entidadId, deleteDir, queryClient])

  // ── Contacto handlers ──
  const handleSaveContacto = useCallback(async (data: ContactoDialogData) => {
    if (!isEdit) {
      if (conDialog.localId !== undefined) {
        setLocalContactos((cons) =>
          cons.map((c) => (c._localId === conDialog.localId ? { ...c, ...data } : c))
        )
      } else {
        const newId = localIdCounter
        setLocalIdCounter((n) => n + 1)
        setLocalContactos((cons) => [...cons, { ...data, _localId: newId }])
      }
      setConDialog({ open: false })
      return
    }
    setSavingCon(true)
    try {
      const { id, ...payload } = data
      if (id) {
        await entidadesService.updateContacto(entidadId!, id, payload)
      } else {
        await entidadesService.createContacto(entidadId!, payload)
      }
      queryClient.invalidateQueries({ queryKey: entidadesKeys.detail(entidadId!) })
      setConDialog({ open: false })
      toast.success('Contacto guardado')
    } catch (e) {
      toast.error((e as Error).message || 'Error al guardar contacto')
    } finally {
      setSavingCon(false)
    }
  }, [isEdit, entidadId, conDialog.localId, localIdCounter, queryClient])

  const handleDeleteContacto = useCallback(async () => {
    if (!isEdit) {
      setLocalContactos((cons) => cons.filter((c) => c._localId !== deleteCon.localId))
      setDeleteCon({ open: false })
      return
    }
    setDeletingCon(true)
    try {
      await entidadesService.deleteContacto(entidadId!, deleteCon.id!)
      queryClient.invalidateQueries({ queryKey: entidadesKeys.detail(entidadId!) })
      setDeleteCon({ open: false })
      toast.success('Contacto eliminado')
    } catch (e) {
      toast.error((e as Error).message || 'Error al eliminar contacto')
    } finally {
      setDeletingCon(false)
    }
  }, [isEdit, entidadId, deleteCon, queryClient])

  // ── Direcciones & contactos a mostrar ──
  const direccionesToShow: DireccionItem[] = isEdit
    ? (entidad?.direcciones ?? [])
    : localDirecciones.map((d) => ({
        id: d._localId,
        codigo: d.codigo,
        descripcion: d.descripcion,
        paisId: d.paisId,
        comunaId: d.comunaId ?? null,
        direccion: d.direccion,
        esPorDefecto: d.esPorDefecto,
        latitud: d.latitud ?? null,
        longitud: d.longitud ?? null,
        puertoId: d.puertoId ?? null,
        pais: paises.find((p) => p.id === d.paisId) ?? { id: d.paisId, codigo: '', descripcion: '' },
        comuna: d.comunaId ? (comunas.find((c) => c.id === d.comunaId) ?? null) : null,
        puerto: null,
      }))

  const contactosToShow: ContactoItem[] = isEdit
    ? (entidad?.contactos ?? [])
    : localContactos.map((c) => ({
        id: c._localId,
        codigo: c.codigo,
        nombre: c.nombre,
        rut: c.rut ?? null,
        whatsapp: c.whatsapp ?? null,
        email: c.email ?? null,
        telefono: c.telefono ?? null,
        tipo: c.tipo ?? null,
        esRepresentanteLegal: c.esRepresentanteLegal,
        esComprador: c.esComprador ?? false,
        esDocumental: c.esDocumental ?? false,
      }))

  // Próximo código de dirección: parte de la sugerencia del servidor y la
  // ajusta contra las direcciones ya presentes (varias nuevas en modo creación
  // comparten la misma base del servidor, así que hay que incrementar local).
  // undefined si no hay prefijo configurado → el campo queda vacío (manual).
  function calcularCodigoDireccion(): string | undefined {
    const base = codigoSugeridoDireccion
    if (!base) return undefined
    const m = base.match(/^(\D*)(\d+)$/)
    if (!m) return base
    const prefijo = m[1]
    const digitos = m[2].length
    let max = parseInt(m[2], 10) - 1
    for (const d of direccionesToShow) {
      if (d.codigo?.startsWith(prefijo)) {
        const n = parseInt(d.codigo.slice(prefijo.length), 10)
        if (!isNaN(n) && n > max) max = n
      }
    }
    return `${prefijo}${String(max + 1).padStart(digitos, '0')}`
  }

  const isPending = createMutation.isPending || updateMutation.isPending

  if (isEdit && isLoading) {
    return (
      <div className='space-y-4'>
        {[1, 2, 3].map((i) => <div key={i} className='animate-pulse h-10 bg-muted rounded' />)}
      </div>
    )
  }

  return (
    <div className='space-y-6'>
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList>
          <TabsTrigger value='entidad'>
            Entidad
            {Object.keys(fieldErrors).some((k) => FIELD_TAB[k] === 'entidad') && (
              <span className='ml-1.5 h-1.5 w-1.5 rounded-full bg-destructive' aria-label='Hay errores en esta pestaña' />
            )}
          </TabsTrigger>
          <TabsTrigger value='direcciones'>
            Direcciones
            {direccionesToShow.length > 0 && (
              <Badge variant='secondary' className='ml-1.5 h-5 px-1.5 text-xs'>{direccionesToShow.length}</Badge>
            )}
            {Object.keys(fieldErrors).some((k) => FIELD_TAB[k] === 'direcciones') && (
              <span className='ml-1.5 h-1.5 w-1.5 rounded-full bg-destructive' aria-label='Hay errores en esta pestaña' />
            )}
          </TabsTrigger>
          <TabsTrigger value='contactos'>
            Contactos
            {contactosToShow.length > 0 && (
              <Badge variant='secondary' className='ml-1.5 h-5 px-1.5 text-xs'>{contactosToShow.length}</Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* ── Tab 1: Entidad ── */}
        <TabsContent value='entidad' className='mt-4 space-y-4'>
          <Card>
            <CardHeader>
              <CardTitle className='text-base'>Datos Generales</CardTitle>
            </CardHeader>
            <CardContent>
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label>Código <span className='text-destructive'>*</span></Label>
                  <Input
                    value={fields.codigo}
                    onChange={(e) => setFields((f) => ({ ...f, codigo: e.target.value }))}
                    placeholder='Ej: AGR001'
                  />
                  {fieldErrors.codigo && <p className='text-xs text-destructive'>{fieldErrors.codigo}</p>}
                </div>
                <div className='space-y-1.5'>
                  <Label>País <span className='text-destructive'>*</span></Label>
                  <Combobox
                    value={fields.paisId ? String(fields.paisId) : ''}
                    onChange={(v) => setFields((f) => ({ ...f, paisId: parseInt(v) }))}
                    placeholder='Seleccionar país...'
                    searchPlaceholder='Buscar país...'
                    options={paises.map((p) => ({ value: String(p.id), label: p.descripcion }))}
                  />
                  {fieldErrors.paisId && <p className='text-xs text-destructive'>{fieldErrors.paisId}</p>}
                </div>
                <div className='space-y-1.5 sm:col-span-2'>
                  <Label>Razón Social <span className='text-destructive'>*</span></Label>
                  <Input
                    value={fields.razonSocial}
                    onChange={(e) => setFields((f) => ({ ...f, razonSocial: e.target.value }))}
                    placeholder='Razón social legal completa'
                  />
                  {fieldErrors.razonSocial && <p className='text-xs text-destructive'>{fieldErrors.razonSocial}</p>}
                </div>
                <div className='space-y-1.5'>
                  <Label>Nombre <span className='text-destructive'>*</span></Label>
                  <Input
                    value={fields.descripcion}
                    onChange={(e) => setFields((f) => ({ ...f, descripcion: e.target.value }))}
                    placeholder='Nombre corto o comercial'
                  />
                  {fieldErrors.descripcion && <p className='text-xs text-destructive'>{fieldErrors.descripcion}</p>}
                </div>
                <div className='space-y-1.5'>
                  <Label>Nombre Extranjero</Label>
                  <Input
                    value={fields.descripcionExtranjera}
                    onChange={(e) => setFields((f) => ({ ...f, descripcionExtranjera: e.target.value }))}
                    placeholder='Foreign name (opcional)'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label>
                    Identificador
                    {selectedPaisEsChile && <span className='text-muted-foreground text-xs ml-1'>(RUT)</span>}
                  </Label>
                  <Input
                    value={fields.identificador}
                    onChange={(e) => setFields((f) => ({ ...f, identificador: e.target.value }))}
                    // RUT sin puntos (2026-12-17): se guarda "12345678-9".
                    onBlur={() => {
                      if (selectedPaisEsChile) setFields((f) => ({ ...f, identificador: f.identificador.replace(/[.\s]/g, '').toUpperCase() }))
                    }}
                    placeholder={esSoloPacking ? 'Vacío = se asume 1-9' : selectedPaisEsChile ? '12345678-9' : 'Identificador fiscal'}
                  />
                  {fieldErrors.identificador && <p className='text-xs text-destructive'>{fieldErrors.identificador}</p>}
                </div>
                <div className='space-y-1.5'>
                  <Label>
                    Giro
                    {selectedPaisEsChile && !esSoloPacking && <span className='text-destructive ml-1'>*</span>}
                  </Label>
                  <Input
                    value={fields.giro}
                    onChange={(e) => setFields((f) => ({ ...f, giro: e.target.value }))}
                    placeholder='Ej: Exportación de frutas'
                  />
                  {fieldErrors.giro && <p className='text-xs text-destructive'>{fieldErrors.giro}</p>}
                </div>
                <div className='space-y-1.5'>
                  <Label>Email</Label>
                  <Input
                    type='email'
                    value={fields.email}
                    onChange={(e) => setFields((f) => ({ ...f, email: e.target.value }))}
                    placeholder='contacto@empresa.cl'
                  />
                  {fieldErrors.email && <p className='text-xs text-destructive'>{fieldErrors.email}</p>}
                </div>
                <div className='space-y-1.5'>
                  <Label>Teléfono</Label>
                  <Input
                    value={fields.telefono}
                    onChange={(e) => setFields((f) => ({ ...f, telefono: e.target.value }))}
                    placeholder='+56 9 1234 5678'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label>Código Externo</Label>
                  <Input
                    value={fields.codigoExterno}
                    onChange={(e) => setFields((f) => ({ ...f, codigoExterno: e.target.value }))}
                    placeholder='Código en sistema anterior'
                  />
                </div>
                {cspRequerido && (
                  <>
                    <div className='space-y-1.5'>
                      <Label>CSP<span className='text-destructive ml-1'>*</span></Label>
                      <Input
                        value={fields.csp}
                        onChange={(e) => setFields((f) => ({ ...f, csp: e.target.value }))}
                        placeholder='CSP del packing'
                      />
                      {fieldErrors.csp && <p className='text-xs text-destructive'>{fieldErrors.csp}</p>}
                    </div>
                    <div className='space-y-1.5'>
                      <Label>Nombre SAG<span className='text-destructive ml-1'>*</span></Label>
                      <Input
                        value={fields.nombreSag}
                        onChange={(e) => setFields((f) => ({ ...f, nombreSag: e.target.value }))}
                        placeholder='Nombre del packing en el SAG'
                      />
                      {fieldErrors.nombreSag && <p className='text-xs text-destructive'>{fieldErrors.nombreSag}</p>}
                    </div>
                  </>
                )}
                {packingAparte && (
                  <div className='space-y-3 rounded-md border p-3 sm:col-span-2'>
                    <div>
                      <p className='text-sm font-medium'>Packing propio</p>
                      <p className='text-xs text-muted-foreground'>
                        Un Productor no puede ser Packing en la misma entidad: al guardar se crea un Packing aparte con el mismo RUT, asociado a este Productor.
                      </p>
                    </div>
                    <div className='grid gap-3 sm:grid-cols-3'>
                      <div className='space-y-1.5'>
                        <Label>Nombre del packing<span className='text-destructive ml-1'>*</span></Label>
                        <Input value={packingPropio.descripcion} onChange={(e) => setPackingPropio((p) => ({ ...p, descripcion: e.target.value }))} />
                        {fieldErrors.packingDescripcion && <p className='text-xs text-destructive'>{fieldErrors.packingDescripcion}</p>}
                      </div>
                      <div className='space-y-1.5'>
                        <Label>Nombre SAG<span className='text-destructive ml-1'>*</span></Label>
                        <Input value={packingPropio.nombreSag} onChange={(e) => setPackingPropio((p) => ({ ...p, nombreSag: e.target.value }))} />
                        {fieldErrors.packingNombreSag && <p className='text-xs text-destructive'>{fieldErrors.packingNombreSag}</p>}
                      </div>
                      <div className='space-y-1.5'>
                        <Label>CSP<span className='text-destructive ml-1'>*</span></Label>
                        <Input value={packingPropio.csp} onChange={(e) => setPackingPropio((p) => ({ ...p, csp: e.target.value }))} />
                        {fieldErrors.packingCsp && <p className='text-xs text-destructive'>{fieldErrors.packingCsp}</p>}
                      </div>
                    </div>
                  </div>
                )}
                <div className='space-y-1.5'>
                  <Label>
                    TAXID
                    {esClienteExtranjero && <span className='text-destructive ml-1'>*</span>}
                  </Label>
                  <Input
                    value={fields.taxId}
                    onChange={(e) => setFields((f) => ({ ...f, taxId: e.target.value }))}
                    placeholder={esClienteExtranjero ? 'Tax ID del cliente extranjero' : 'Solo aplica a Cliente Extranjero'}
                  />
                  {fieldErrors.taxId && <p className='text-xs text-destructive'>{fieldErrors.taxId}</p>}
                </div>
                <div className='flex items-center gap-2 pt-4'>
                  <Switch
                    id='activo-switch'
                    checked={fields.activo}
                    onCheckedChange={(v) => setFields((f) => ({ ...f, activo: v }))}
                  />
                  <Label htmlFor='activo-switch'>Activo</Label>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Tipos de entidad */}
          <Card>
            <CardHeader>
              <CardTitle className='text-base'>Tipos de Entidad <span className='text-destructive'>*</span></CardTitle>
            </CardHeader>
            <CardContent>
              <div className='grid gap-3 sm:grid-cols-2 md:grid-cols-3'>
                {TIPOS_ENTIDAD_ORDEN.map((tipo) => (
                  <div key={tipo} className='flex items-center gap-2'>
                    <Checkbox
                      id={`tipo-${tipo}`}
                      checked={fields.tipos.includes(tipo)}
                      onCheckedChange={() => toggleTipo(tipo)}
                    />
                    <Label htmlFor={`tipo-${tipo}`} className='cursor-pointer font-normal'>
                      {TIPO_ENTIDAD_LABELS[tipo]}
                    </Label>
                  </div>
                ))}
              </div>
              {fieldErrors.tipos && <p className='text-xs text-destructive mt-2'>{fieldErrors.tipos}</p>}
            </CardContent>
          </Card>

          {/* Notify / Consignatarios del Cliente Extranjero */}
          {esClienteExtranjero && (
            <Card>
              <CardHeader>
                <CardTitle className='text-base'>Consignatarios y Notify del cliente</CardTitle>
                <p className='text-muted-foreground text-sm'>
                  El Cierre Comercial solo ofrece estas entidades y preselecciona la primera de cada lista.
                </p>
              </CardHeader>
              <CardContent className='grid gap-6 md:grid-cols-2'>
                {(['CONSIGNATARIO', 'NOTIFY'] as const).map((rol) => (
                  <RelacionRolList
                    key={rol}
                    rol={rol}
                    selfActua={fields.tipos.includes(rol)}
                    selfLabel={fields.razonSocial || fields.descripcion}
                    entidadId={entidadId}
                    items={relaciones[rol]}
                    onChange={(items) => setRelaciones((r) => ({ ...r, [rol]: items }))}
                    error={fieldErrors[rol === 'NOTIFY' ? 'notifyIds' : 'consignatarioIds']}
                  />
                ))}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ── Tab 2: Direcciones ── */}
        <TabsContent value='direcciones' className='mt-4'>
          <Card>
            <CardHeader className='flex flex-row items-center justify-between py-3'>
              <CardTitle className='text-base'>Direcciones</CardTitle>
              <Button
                size='sm'
                variant='outline'
                onClick={() => setDirDialog({ open: true, initial: { codigo: calcularCodigoDireccion() } })}
              >
                <Icons.add className='h-4 w-4 mr-1.5' />
                Agregar
              </Button>
            </CardHeader>
            <CardContent className='p-0'>
              {fieldErrors.direcciones && (
                <p className='text-xs text-destructive px-4 pb-2'>{fieldErrors.direcciones}</p>
              )}
              {fieldErrors.direccionesPorDefecto && (
                <p className='text-xs text-destructive px-4 pb-2'>{fieldErrors.direccionesPorDefecto}</p>
              )}
              {direccionesToShow.length === 0 ? (
                <div className='flex flex-col items-center justify-center py-12 text-muted-foreground text-sm'>
                  <Icons.info className='h-8 w-8 mb-2 opacity-40' />
                  No hay direcciones agregadas
                </div>
              ) : (
                <table className='w-full text-sm'>
                  <thead>
                    <tr className='border-b bg-muted/40'>
                      <th className='px-4 py-2 text-left font-medium'>Código</th>
                      <th className='px-4 py-2 text-left font-medium'>Descripción</th>
                      <th className='px-4 py-2 text-left font-medium'>Dirección</th>
                      <th className='px-4 py-2 text-left font-medium'>País / Comuna</th>
                      <th className='px-4 py-2 text-center font-medium'>Principal</th>
                      <th className='px-4 py-2 w-20' />
                    </tr>
                  </thead>
                  <tbody>
                    {direccionesToShow.map((dir) => (
                      <tr key={dir.id} className='border-b hover:bg-muted/30 transition-colors'>
                        <td className='px-4 py-2 font-mono text-xs'>{dir.codigo}</td>
                        <td className='px-4 py-2'>{dir.descripcion}</td>
                        <td className='px-4 py-2'>{dir.direccion}</td>
                        <td className='px-4 py-2 text-xs text-muted-foreground'>
                          {dir.pais.descripcion}
                          {dir.comuna && <><br />{dir.comuna.descripcion}</>}
                        </td>
                        <td className='px-4 py-2 text-center'>
                          {dir.esPorDefecto && (
                            <Badge variant='default' className='text-xs'>Principal</Badge>
                          )}
                        </td>
                        <td className='px-4 py-2'>
                          <div className='flex gap-1'>
                            <Button
                              variant='ghost'
                              size='icon'
                              className='h-7 w-7'
                              onClick={() => {
                                const localDir = isEdit ? undefined : localDirecciones.find((d) => d._localId === dir.id)
                                setDirDialog({
                                  open: true,
                                  initial: {
                                    id: isEdit ? dir.id : undefined,
                                    codigo: dir.codigo,
                                    descripcion: dir.descripcion,
                                    paisId: dir.paisId,
                                    comunaId: dir.comunaId ?? undefined,
                                    direccion: dir.direccion,
                                    esPorDefecto: dir.esPorDefecto,
                                    puertoId: dir.puertoId ?? null,
                                  },
                                  localId: localDir?._localId,
                                })
                              }}
                            >
                              <Icons.edit className='h-3.5 w-3.5' />
                            </Button>
                            <Button
                              variant='ghost'
                              size='icon'
                              className='h-7 w-7 text-destructive hover:text-destructive'
                              onClick={() => {
                                const localDir = isEdit ? undefined : localDirecciones.find((d) => d._localId === dir.id)
                                setDeleteDir({
                                  open: true,
                                  id: isEdit ? dir.id : undefined,
                                  localId: localDir?._localId,
                                })
                              }}
                            >
                              <Icons.trash className='h-3.5 w-3.5' />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Tab 3: Contactos ── */}
        <TabsContent value='contactos' className='mt-4'>
          <Card>
            <CardHeader className='flex flex-row items-center justify-between py-3'>
              <CardTitle className='text-base'>Contactos</CardTitle>
              <Button
                size='sm'
                variant='outline'
                onClick={() => setConDialog({ open: true })}
              >
                <Icons.add className='h-4 w-4 mr-1.5' />
                Agregar
              </Button>
            </CardHeader>
            <CardContent className='p-0'>
              {contactosToShow.length === 0 ? (
                <div className='flex flex-col items-center justify-center py-12 text-muted-foreground text-sm'>
                  <Icons.user className='h-8 w-8 mb-2 opacity-40' />
                  No hay contactos agregados
                </div>
              ) : (
                <table className='w-full text-sm'>
                  <thead>
                    <tr className='border-b bg-muted/40'>
                      <th className='px-4 py-2 text-left font-medium'>Nombre</th>
                      <th className='px-4 py-2 text-left font-medium'>Tipo</th>
                      <th className='px-4 py-2 text-center font-medium'>Comprador</th>
                      <th className='px-4 py-2 text-center font-medium'>Documental</th>
                      <th className='px-4 py-2 text-left font-medium'>Teléfono / Email</th>
                      <th className='px-4 py-2 text-center font-medium'>Rep. Legal</th>
                      <th className='px-4 py-2 w-20' />
                    </tr>
                  </thead>
                  <tbody>
                    {contactosToShow.map((con) => (
                      <tr key={con.id} className='border-b hover:bg-muted/30 transition-colors'>
                        <td className='px-4 py-2 font-medium'>{con.nombre}</td>
                        <td className='px-4 py-2 text-muted-foreground'>{con.tipo ?? '—'}</td>
                        <td className='px-4 py-2 text-center'>
                          {con.esComprador && <Badge variant='secondary' className='text-xs'>Sí</Badge>}
                        </td>
                        <td className='px-4 py-2 text-center'>
                          {con.esDocumental && <Badge variant='secondary' className='text-xs'>Sí</Badge>}
                        </td>
                        <td className='px-4 py-2 text-xs text-muted-foreground'>
                          {con.telefono && <div>{con.telefono}</div>}
                          {con.email && <div>{con.email}</div>}
                          {!con.telefono && !con.email && '—'}
                        </td>
                        <td className='px-4 py-2 text-center'>
                          {con.esRepresentanteLegal && (
                            <Badge variant='secondary' className='text-xs'>Sí</Badge>
                          )}
                        </td>
                        <td className='px-4 py-2'>
                          <div className='flex gap-1'>
                            <Button
                              variant='ghost'
                              size='icon'
                              className='h-7 w-7'
                              onClick={() => {
                                const localCon = isEdit ? undefined : localContactos.find((c) => c._localId === con.id)
                                setConDialog({
                                  open: true,
                                  initial: {
                                    id: isEdit ? con.id : undefined,
                                    codigo: con.codigo,
                                    nombre: con.nombre,
                                    rut: con.rut ?? '',
                                    whatsapp: con.whatsapp ?? '',
                                    email: con.email ?? '',
                                    telefono: con.telefono ?? '',
                                    tipo: con.tipo ?? '',
                                    esRepresentanteLegal: con.esRepresentanteLegal,
                                    esComprador: con.esComprador ?? false,
                                    esDocumental: con.esDocumental ?? false,
                                  },
                                  localId: localCon?._localId,
                                })
                              }}
                            >
                              <Icons.edit className='h-3.5 w-3.5' />
                            </Button>
                            <Button
                              variant='ghost'
                              size='icon'
                              className='h-7 w-7 text-destructive hover:text-destructive'
                              onClick={() => {
                                const localCon = isEdit ? undefined : localContactos.find((c) => c._localId === con.id)
                                setDeleteCon({
                                  open: true,
                                  id: isEdit ? con.id : undefined,
                                  localId: localCon?._localId,
                                })
                              }}
                            >
                              <Icons.trash className='h-3.5 w-3.5' />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ── Footer ── */}
      <Separator />
      <div className='flex items-center gap-3 justify-end'>
        <Button variant='outline' onClick={() => router.push('/dashboard/configuracion/entidades')}>
          Cancelar
        </Button>
        <Button onClick={handleSubmit} isLoading={isPending}>
          <Icons.check className='mr-2 h-4 w-4' />
          {isEdit ? 'Guardar cambios' : 'Crear entidad'}
        </Button>
      </div>

      {/* ── Dialogs ── */}
      <DireccionDialog
        open={dirDialog.open}
        initial={dirDialog.initial}
        defaultPaisId={fields.paisId || paisOrigen}
        paises={paises}
        comunas={comunas}
        onClose={() => setDirDialog({ open: false })}
        onSave={handleSaveDireccion}
        isSaving={savingDir}
      />
      <ContactoDialog
        open={conDialog.open}
        initial={conDialog.initial}
        onClose={() => setConDialog({ open: false })}
        onSave={handleSaveContacto}
        isSaving={savingCon}
      />
      <AlertModal
        isOpen={deleteDir.open}
        onClose={() => setDeleteDir({ open: false })}
        onConfirm={handleDeleteDireccion}
        loading={deletingDir}
      />
      <AlertModal
        isOpen={deleteCon.open}
        onClose={() => setDeleteCon({ open: false })}
        onConfirm={handleDeleteContacto}
        loading={deletingCon}
      />
    </div>
  )
}

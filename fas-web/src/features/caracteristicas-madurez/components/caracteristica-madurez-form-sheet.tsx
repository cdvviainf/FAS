'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Icons } from '@/components/icons'
import { SelectMultiple } from '@/components/shared/select-multiple'
import { createMantenedorService } from '@/features/mantenedor-simple/service'
import { createMantenedorQueries } from '@/features/mantenedor-simple/queries'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import type { MantenedorSimple } from '@/features/mantenedor-simple/types'

const caracteristicasService = createMantenedorService('caracteristicas-madurez')
const unidadesService = createMantenedorService('unidades-medida')
const especiesService = createMantenedorService('especies')
const ITEM = 'CONFIG_CARACTERISTICAS_MADUREZ'

export type TipoDatoMadurez = 'DECIMAL' | 'PORCENTAJE' | 'ENTERO' | 'TEXTO'

export const TIPO_DATO_MADUREZ_LABELS: Record<TipoDatoMadurez, string> = {
  DECIMAL: 'Decimal (ej. 12,5)',
  ENTERO: 'Entero',
  PORCENTAJE: 'Porcentaje (0–100)',
  TEXTO: 'Texto',
}

// Grupo (2026-11-30): Madurez u Otras mediciones (Temperatura…). Modo de
// captura: valor único, rango Desde–Hasta o N valores. TEXTO solo admite único.
export type GrupoCaracteristica = 'MADUREZ' | 'OTRAS'
export type ModoValorCaracteristica = 'UNICO' | 'RANGO' | 'MULTIPLE'

export const GRUPO_CARACTERISTICA_LABELS: Record<GrupoCaracteristica, string> = {
  MADUREZ: 'Madurez',
  OTRAS: 'Otras mediciones',
}

export const MODO_VALOR_LABELS: Record<ModoValorCaracteristica, string> = {
  UNICO: 'Valor único',
  RANGO: 'Rango (desde – hasta)',
  MULTIPLE: 'Cantidad de valores',
}

export interface CaracteristicaMadurezItem extends MantenedorSimple {
  tipoDato?: TipoDatoMadurez
  grupo?: GrupoCaracteristica
  modoValor?: ModoValorCaracteristica
  cantidadValores?: number | null
  unidadId?: number | null
  unidad?: { id: number; codigo: string; descripcion: string } | null
  especies?: { especieId: number; especie: { id: number; descripcion: string } }[]
}

interface Props {
  item?: CaracteristicaMadurezItem
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CaracteristicaMadurezFormSheet({ item, open, onOpenChange }: Props) {
  const isEdit = !!item
  const queryClient = useQueryClient()
  const { keys } = createMantenedorQueries('caracteristicas-madurez')

  const [codigo, setCodigo] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [descripcionExtranjera, setDescripcionExtranjera] = useState('')
  const [tipoDato, setTipoDato] = useState<TipoDatoMadurez>('DECIMAL')
  const [unidadId, setUnidadId] = useState<number | null>(null)
  const [grupo, setGrupo] = useState<GrupoCaracteristica>('MADUREZ')
  const [modoValor, setModoValor] = useState<ModoValorCaracteristica>('UNICO')
  const [cantidadValores, setCantidadValores] = useState('')
  const [especieIds, setEspecieIds] = useState<number[]>([])
  const [bloqueado, setBloqueado] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const { data: unidadesData } = useQuery({
    queryKey: ['unidades-options-madurez'],
    queryFn: () => unidadesService.list({ soloActivos: true, limit: 300 }),
    staleTime: 60_000,
    enabled: open,
  })
  const { data: especies } = useQuery({
    queryKey: ['especies-options-madurez'],
    queryFn: () => especiesService.list({ soloActivos: true, limit: 500 }),
    staleTime: 60_000,
    enabled: open,
  })

  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setErrors({})
    if (item) {
      setCodigo(item.codigo)
      setDescripcion(item.descripcion)
      setDescripcionExtranjera(item.descripcionExtranjera ?? '')
      setTipoDato(item.tipoDato ?? 'DECIMAL')
      setUnidadId(item.unidadId ?? null)
      setGrupo(item.grupo ?? 'MADUREZ')
      setModoValor(item.modoValor ?? 'UNICO')
      setCantidadValores(item.cantidadValores != null ? String(item.cantidadValores) : '')
      setEspecieIds((item.especies ?? []).map((e) => e.especieId))
      setBloqueado(item.bloqueado ?? false)
    } else {
      setCodigo('')
      setDescripcion('')
      setDescripcionExtranjera('')
      setTipoDato('DECIMAL')
      setUnidadId(null)
      setGrupo('MADUREZ')
      setModoValor('UNICO')
      setCantidadValores('')
      setEspecieIds([])
      setBloqueado(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id])

  const mutation = useMutation({
    mutationFn: async () => {
      // La unidad no aplica a TEXTO: se envía null. TEXTO siempre es valor único.
      const modo: ModoValorCaracteristica = tipoDato === 'TEXTO' ? 'UNICO' : modoValor
      const payload = {
        grupo,
        modoValor: modo,
        cantidadValores: modo === 'MULTIPLE' ? parseInt(cantidadValores, 10) : null,
        descripcion: descripcion.trim(),
        descripcionExtranjera: descripcionExtranjera.trim() || undefined,
        tipoDato,
        unidadId: tipoDato === 'TEXTO' ? null : unidadId,
        especieIds,
        ...(isEdit ? { bloqueado } : {}),
      }
      if (isEdit) return caracteristicasService.update(item!.id, payload)
      return caracteristicasService.create({ ...payload, codigo: codigo.trim() })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.all })
      toast.success(isEdit ? 'Indicador actualizado' : 'Indicador creado')
      onOpenChange(false)
    },
    onError: (e: Error) => toast.error(e.message || 'Error al guardar el indicador'),
  })

  function validar(): boolean {
    const e: Record<string, string> = {}
    if (!isEdit && !codigo.trim()) e.codigo = 'El código es requerido'
    if (!descripcion.trim()) e.descripcion = 'La descripción es requerida'
    if (tipoDato !== 'TEXTO' && modoValor === 'MULTIPLE') {
      const n = Number(cantidadValores)
      if (!Number.isInteger(n) || n < 2 || n > 50) e.cantidadValores = 'Indica una cantidad entre 2 y 50'
    }
    setErrors(e)
    return Object.keys(e).length === 0
  }

  function handleSubmit() {
    if (!validar()) return
    mutation.mutate()
  }

  const unidades = unidadesData?.data ?? []
  const especieOptions = (especies?.data ?? []).map((e) => ({ id: e.id, label: e.descripcion }))

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className='flex w-full flex-col sm:max-w-lg'>
        <SheetHeader>
          <SheetTitle>{isEdit ? `Editar Indicador ${item?.codigo}` : 'Nuevo Indicador'}</SheetTitle>
          <SheetDescription>Característica que se mide en el cierre de la inspección: de madurez (Firmeza, Brix) u otras mediciones (Temperatura). Tipo de dato, forma de captura, unidad y especies.</SheetDescription>
        </SheetHeader>

        <div className='flex-1 space-y-4 overflow-auto px-1 py-2'>
          <div className='space-y-1.5'>
            <Label>Código <span className='text-destructive'>*</span></Label>
            <Input value={codigo} onChange={(e) => setCodigo(e.target.value)} disabled={isEdit} />
            {errors.codigo && <p className='text-xs text-destructive'>{errors.codigo}</p>}
          </div>

          <div className='space-y-1.5'>
            <Label>Descripción <span className='text-destructive'>*</span></Label>
            <Input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder='Firmeza, Brix...' />
            {errors.descripcion && <p className='text-xs text-destructive'>{errors.descripcion}</p>}
          </div>

          <div className='space-y-1.5'>
            <Label>Descripción extranjera</Label>
            <Input value={descripcionExtranjera} onChange={(e) => setDescripcionExtranjera(e.target.value)} placeholder='Foreign description' />
          </div>

          <div className='space-y-1.5'>
            <Label>Grupo <span className='text-destructive'>*</span></Label>
            <Select value={grupo} onValueChange={(v) => setGrupo(v as GrupoCaracteristica)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(GRUPO_CARACTERISTICA_LABELS) as GrupoCaracteristica[]).map((g) => (
                  <SelectItem key={g} value={g}>{GRUPO_CARACTERISTICA_LABELS[g]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className='text-muted-foreground text-xs'>En el cierre de la inspección cada grupo se muestra en su propia sección.</p>
          </div>

          <div className='space-y-1.5'>
            <Label>Tipo de dato <span className='text-destructive'>*</span></Label>
            <Select value={tipoDato} onValueChange={(v) => setTipoDato(v as TipoDatoMadurez)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(TIPO_DATO_MADUREZ_LABELS) as TipoDatoMadurez[]).map((t) => (
                  <SelectItem key={t} value={t}>{TIPO_DATO_MADUREZ_LABELS[t]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className='text-muted-foreground text-xs'>Define cómo se ingresa el valor en el cierre de la inspección.</p>
          </div>

          {tipoDato !== 'TEXTO' && (
            <div className='space-y-1.5'>
              <Label>Forma de captura <span className='text-destructive'>*</span></Label>
              <Select value={modoValor} onValueChange={(v) => setModoValor(v as ModoValorCaracteristica)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(MODO_VALOR_LABELS) as ModoValorCaracteristica[]).map((m) => (
                    <SelectItem key={m} value={m}>{MODO_VALOR_LABELS[m]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {modoValor === 'MULTIPLE' && (
                <div className='flex items-center gap-2 pt-1'>
                  <Input
                    type='number'
                    min={2}
                    max={50}
                    step={1}
                    className='w-24'
                    value={cantidadValores}
                    onChange={(e) => setCantidadValores(e.target.value)}
                  />
                  <span className='text-muted-foreground text-xs'>valores por medición (ej. 10 frutos). Se registra además el promedio.</span>
                </div>
              )}
              {errors.cantidadValores && <p className='text-xs text-destructive'>{errors.cantidadValores}</p>}
            </div>
          )}

          {tipoDato !== 'TEXTO' && (
            <div className='space-y-1.5'>
              <Label>Unidad</Label>
              <Select value={unidadId ? String(unidadId) : '__none__'} onValueChange={(v) => setUnidadId(v === '__none__' ? null : parseInt(v, 10))}>
                <SelectTrigger><SelectValue placeholder='Sin unidad' /></SelectTrigger>
                <SelectContent>
                  <SelectItem value='__none__'>Sin unidad</SelectItem>
                  {unidades.map((u) => (
                    <SelectItem key={u.id} value={String(u.id)}>{u.descripcion}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className='text-muted-foreground text-xs'>Opcional (ej. lb, °Brix). Del mantenedor de Unidades de Medida.</p>
            </div>
          )}

          <div className='space-y-1.5'>
            <Label>Especies</Label>
            <SelectMultiple
              options={especieOptions}
              selectedIds={especieIds}
              onChange={setEspecieIds}
              placeholder='Agregar especie...'
            />
            <p className='text-muted-foreground text-xs'>Opcional. Sin especies, el indicador aplica a todas.</p>
          </div>

          {isEdit && (
            <div className='flex items-center justify-between rounded-md border p-3'>
              <div className='space-y-0.5'>
                <Label>Bloqueado</Label>
                <p className='text-muted-foreground text-xs'>Un registro bloqueado no aparece en los selectores de nuevos registros.</p>
              </div>
              <Switch checked={bloqueado} onCheckedChange={setBloqueado} />
            </div>
          )}
        </div>

        <SheetFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)} disabled={mutation.isPending}>Cancelar</Button>
          <Button onClick={handleSubmit} isLoading={mutation.isPending}>
            <Icons.check className='mr-1 h-4 w-4' /> {isEdit ? 'Guardar cambios' : 'Crear Indicador'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

export function CaracteristicaMadurezFormSheetTrigger() {
  const [open, setOpen] = useState(false)
  const puedeEscribir = usePuedeEscribir(ITEM)
  if (!puedeEscribir) return null
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Icons.add className='mr-2 h-4 w-4' /> Nuevo Indicador
      </Button>
      <CaracteristicaMadurezFormSheet open={open} onOpenChange={setOpen} />
    </>
  )
}

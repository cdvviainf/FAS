'use client'

import { useQuery } from '@tanstack/react-query'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createMantenedorService } from '@/features/mantenedor-simple/service'

const especiesService = createMantenedorService('especies')

// Filtro por especie de los listados (2026-12-09): OC, Instructivo, Recepción,
// Solicitud de Inspección, Cierre Comercial y Embarques. Comparte la caché
// 'especies-options' con los formularios.
export function FiltroEspecie({
  value,
  onChange,
  conEtiqueta = true,
}: {
  value: number | null
  onChange: (especieId: number | null) => void
  conEtiqueta?: boolean
}) {
  const { data } = useQuery({
    queryKey: ['especies-options'],
    queryFn: () => especiesService.list({ limit: 200 }),
    staleTime: 5 * 60_000,
  })
  const especies = data?.data ?? []

  const select = (
    <Select value={value ? String(value) : 'TODAS'} onValueChange={(v) => onChange(v === 'TODAS' ? null : Number(v))}>
      <SelectTrigger className='h-9 w-[200px]'>
        <SelectValue placeholder='Todas las especies' />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value='TODAS'>Todas las especies</SelectItem>
        {especies.map((e) => (
          <SelectItem key={e.id} value={String(e.id)}>{e.descripcion}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  if (!conEtiqueta) return select
  return (
    <div className='space-y-1.5'>
      <Label className='text-[10.5px] tracking-wide uppercase'>Especie</Label>
      {select}
    </div>
  )
}

// Texto de la columna "Especie(s)": descripciones separadas por coma, sin repetir.
export function textoEspecies(especies: Array<{ id: number; descripcion: string }> | undefined): string {
  const vistas = new Map<number, string>()
  for (const e of especies ?? []) vistas.set(e.id, e.descripcion)
  return [...vistas.values()].join(', ') || '—'
}

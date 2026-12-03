'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Icons } from '@/components/icons'
import { MultiCombobox } from '@/components/shared/multi-combobox'
import { TIPO_ARTICULO_LABELS } from '@/features/materiales/articulos/types'
import { saldosMaterialesService } from '../service'
import type { SaldoTerceroRow } from '../types'

// Material en poder de terceros (materiales.md R27, 2026-12-01): saldo por
// bodega TERCEROS × entidad × artículo, derivado de los movimientos
// confirmados. Mismo shell de filtros por facetas que la pestaña de bodegas.

const SIN_ENTIDAD = 'sin-entidad'

interface Filters {
  entidadIds: string[]
  articuloIds: string[]
  bodegaIds: string[]
}

const FILTROS_VACIOS: Filters = { entidadIds: [], articuloIds: [], bodegaIds: [] }

const entidadLabel = (r: SaldoTerceroRow) => r.entidad?.descripcion ?? 'Sin entidad asignada'

const FACETS: {
  key: keyof Filters
  label: string
  getValue: (row: SaldoTerceroRow) => string
  getLabel: (row: SaldoTerceroRow) => string
}[] = [
  { key: 'entidadIds', label: 'Entidad', getValue: (r) => (r.entidadId != null ? String(r.entidadId) : SIN_ENTIDAD), getLabel: entidadLabel },
  { key: 'articuloIds', label: 'Artículo', getValue: (r) => String(r.articuloId), getLabel: (r) => `${r.articulo.codigo} — ${r.articulo.descripcion}` },
  { key: 'bodegaIds', label: 'Bodega', getValue: (r) => String(r.bodegaId), getLabel: (r) => r.bodega.descripcion },
]

function matches(row: SaldoTerceroRow, filters: Filters, exclude?: keyof Filters): boolean {
  for (const facet of FACETS) {
    if (facet.key === exclude) continue
    const sel = filters[facet.key]
    if (sel.length === 0) continue
    if (!sel.includes(facet.getValue(row))) return false
  }
  return true
}

const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 3 })
const clp = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 0 })

export function SaldosTercerosClient() {
  const [filters, setFilters] = useState<Filters>(FILTROS_VACIOS)
  const [incluirCero, setIncluirCero] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['saldos-materiales-terceros'],
    queryFn: () => saldosMaterialesService.listTerceros(),
    staleTime: 30_000,
  })
  const rows = useMemo(() => (data?.data ?? []).filter((r) => incluirCero || Math.abs(r.saldo) > 1e-9), [data, incluirCero])
  const filteredRows = useMemo(
    () =>
      rows
        .filter((r) => matches(r, filters))
        .sort((a, b) => entidadLabel(a).localeCompare(entidadLabel(b)) || a.articulo.codigo.localeCompare(b.articulo.codigo)),
    [rows, filters],
  )

  const totalEntidades = new Set(filteredRows.map((r) => r.entidadId ?? SIN_ENTIDAD)).size
  const totalValor = filteredRows.reduce((acc, r) => acc + (r.valor ?? 0), 0)

  if (isLoading) {
    return <p className='text-muted-foreground py-10 text-center text-sm'>Cargando saldos en terceros...</p>
  }

  if ((data?.data ?? []).length === 0) {
    return (
      <Card>
        <CardContent className='text-muted-foreground space-y-2 py-8 text-center text-sm'>
          <p>No hay movimientos en bodegas de terceros.</p>
          <p>
            Crea una bodega con tipo <strong>Terceros</strong> en Configuración → Bodegas y registra los envíos a productores como
            traslados hacia esa bodega, indicando la entidad.
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className='space-y-6'>
      <Card className='py-3'>
        <CardContent className='flex flex-wrap items-end gap-3'>
          {FACETS.map((facet) => {
            const scoped = rows.filter((r) => matches(r, filters, facet.key))
            const counts = new Map<string, number>()
            scoped.forEach((row) => {
              const v = facet.getValue(row)
              counts.set(v, (counts.get(v) ?? 0) + 1)
            })
            const labels = new Map<string, string>()
            rows.forEach((row) => {
              const v = facet.getValue(row)
              if (!labels.has(v)) labels.set(v, facet.getLabel(row))
            })
            const options = [...labels.entries()]
              .map(([value, label]) => ({ value, label, count: counts.get(value) ?? 0 }))
              .sort((a, b) => a.label.localeCompare(b.label))
            return (
              <div key={facet.key} className='min-w-[180px] flex-1 space-y-1'>
                <Label className='text-[10.5px] tracking-wide uppercase'>{facet.label}</Label>
                <MultiCombobox
                  options={options}
                  selected={filters[facet.key]}
                  onChange={(values) => setFilters((f) => ({ ...f, [facet.key]: values }))}
                  countSuffix='reg.'
                  className='h-8'
                />
              </div>
            )
          })}
          <div className='flex items-center gap-2 pb-1.5'>
            <Switch id='incluir-cero' checked={incluirCero} onCheckedChange={setIncluirCero} />
            <Label htmlFor='incluir-cero' className='text-xs'>Incluir saldos en cero</Label>
          </div>
          <Button type='button' variant='ghost' size='sm' onClick={() => setFilters(FILTROS_VACIOS)}>
            <Icons.close className='mr-2 h-4 w-4' /> Limpiar filtros
          </Button>
        </CardContent>
      </Card>

      <section className='space-y-3'>
        <div className='flex items-baseline justify-between'>
          <h2 className='text-muted-foreground text-xs font-semibold tracking-wide uppercase'>Saldo por entidad y artículo</h2>
          <p className='text-muted-foreground text-xs tabular-nums'>
            {totalEntidades} entidad{totalEntidades === 1 ? '' : 'es'} · {filteredRows.length} registro{filteredRows.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className='overflow-x-auto rounded-md border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Entidad</TableHead>
                <TableHead>Código</TableHead>
                <TableHead>Artículo</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Bodega</TableHead>
                <TableHead className='text-right'>Enviado</TableHead>
                <TableHead className='text-right'>Devuelto</TableHead>
                <TableHead className='text-right'>Saldo</TableHead>
                <TableHead>Unidad</TableHead>
                <TableHead className='text-right'>Valor (PMP)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={10} className='text-muted-foreground text-center'>Sin saldos para estos filtros.</TableCell>
                </TableRow>
              )}
              {filteredRows.map((row) => (
                <TableRow key={`${row.bodegaId}-${row.entidadId ?? 'x'}-${row.articuloId}`}>
                  <TableCell className={row.entidad ? 'font-medium' : 'text-amber-700 italic dark:text-amber-400'}>{entidadLabel(row)}</TableCell>
                  <TableCell>{row.articulo.codigo}</TableCell>
                  <TableCell>{row.articulo.descripcion}</TableCell>
                  <TableCell className='text-muted-foreground'>{TIPO_ARTICULO_LABELS[row.articulo.tipo]}</TableCell>
                  <TableCell className='text-muted-foreground'>{row.bodega.descripcion}</TableCell>
                  <TableCell className='text-right tabular-nums'>{num(row.enviado)}</TableCell>
                  <TableCell className='text-right tabular-nums'>{num(row.devuelto)}</TableCell>
                  <TableCell className='text-right font-semibold tabular-nums'>{num(row.saldo)}</TableCell>
                  <TableCell className='text-muted-foreground'>{row.articulo.unidad.codigo}</TableCell>
                  <TableCell className='text-right tabular-nums'>{row.valor != null ? clp(row.valor) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            {filteredRows.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={9} className='text-right text-xs'>Valor total</TableCell>
                  <TableCell className='text-right font-semibold tabular-nums'>{clp(totalValor)}</TableCell>
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </div>
        {filteredRows.some((r) => r.entidad == null) && (
          <p className='text-muted-foreground text-xs'>
            “Sin entidad asignada” corresponde a movimientos anteriores a esta regla que no indicaron productor. Se muestran para que el
            total cuadre con el stock de la bodega.
          </p>
        )}
      </section>
    </div>
  )
}

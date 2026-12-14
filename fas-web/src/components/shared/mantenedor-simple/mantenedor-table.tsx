'use client'

import { DataTable } from '@/components/ui/table/data-table'
import { DataTableToolbar } from '@/components/ui/table/data-table-toolbar'
import { DataTableSkeleton } from '@/components/ui/table/data-table-skeleton'
import { useDataTable } from '@/hooks/use-data-table'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { parseAsArrayOf, parseAsInteger, parseAsString, useQueryStates } from 'nuqs'
import { getSortingStateParser } from '@/lib/parsers'
import { createMantenedorQueries } from '@/features/mantenedor-simple/queries'
import { createMantenedorColumns } from './mantenedor-columns'
import type { ColumnDef } from '@tanstack/react-table'
import type { MantenedorSimple } from '@/features/mantenedor-simple/types'

interface MantenedorTableProps {
  recurso: string
  titulo: string
  extraColumns?: ColumnDef<MantenedorSimple>[]
  renderEditSheet?: (props: { item: MantenedorSimple; open: boolean; onOpenChange: (v: boolean) => void }) => React.ReactNode
  mostrarCodigoAduana?: boolean
  // Filtro por Especie (2026-12-14): convierte la columna extra con id
  // 'especie' en filtro de la barra; el valor viaja en la URL como `especie`
  // y se envía al backend como `especieId` (ya soportado en config.repository).
  filtroEspecie?: boolean
}

export function MantenedorTable({ recurso, titulo, extraColumns, renderEditSheet, mostrarCodigoAduana, filtroEspecie }: MantenedorTableProps) {
  const { listOptions } = createMantenedorQueries(recurso)

  const { data: especiesData } = useQuery({
    ...createMantenedorQueries('especies').listOptions({ limit: 300, soloActivos: true }),
    enabled: !!filtroEspecie
  })
  const opcionesEspecie = (especiesData?.data ?? []).map((e) => ({ label: e.descripcion, value: String(e.id) }))

  // options siempre definido (aunque vacío) para que useDataTable use desde el
  // primer render el parser de arreglo de la URL.
  const columns = createMantenedorColumns(recurso, titulo, extraColumns, renderEditSheet, mostrarCodigoAduana).map((c) =>
    filtroEspecie && c.id === 'especie'
      ? { ...c, enableColumnFilter: true, meta: { ...c.meta, label: 'Especie', variant: 'select' as const, options: opcionesEspecie } }
      : c
  )
  const columnIds = columns.map((c) => c.id).filter(Boolean) as string[]

  const [params] = useQueryStates({
    page: parseAsInteger.withDefault(1),
    perPage: parseAsInteger.withDefault(10),
    // El input de búsqueda escribe en la URL con la clave del id de la columna
    // filtrable ('codigo', ver mantenedor-columns.tsx), vía useDataTable. Acá se
    // lee con esa misma clave y se reenvía al backend como `q` (búsqueda OR en
    // código/descripción). Si no coinciden, el término nunca llega a la API.
    codigo: parseAsString,
    especie: parseAsArrayOf(parseAsString, ','),
    sort: getSortingStateParser(columnIds).withDefault([])
  })

  const filters = {
    page: params.page,
    limit: params.perPage,
    ...(params.codigo ? { q: params.codigo } : {}),
    ...(filtroEspecie && params.especie?.[0] ? { especieId: Number(params.especie[0]) } : {}),
    ...(params.sort.length > 0 ? { sort: JSON.stringify(params.sort) } : {})
  }

  // keepPreviousData: al buscar/paginar (cambia el query key) se conserva la data
  // previa, así `isPending` queda false y NO se desmonta la tabla/buscador — si no,
  // el input de búsqueda perdía el foco en cada tecla (el skeleton lo remontaba).
  const { data, isPending } = useQuery({ ...listOptions(filters), placeholderData: keepPreviousData })

  const pageCount = data ? Math.ceil(data.meta.total / params.perPage) : 0

  const { table } = useDataTable({
    data: data?.data ?? [],
    columns,
    pageCount,
    rowCount: data?.meta.total ?? 0,
    shallow: true,
    debounceMs: 500,
    initialState: {
      columnPinning: { right: ['actions'] }
    }
  })

  if (isPending) {
    const colCount = 3 + (extraColumns?.length ?? 0)
    return <DataTableSkeleton columnCount={colCount} rowCount={8} />
  }

  return (
    <DataTable table={table}>
      <DataTableToolbar table={table} />
    </DataTable>
  )
}

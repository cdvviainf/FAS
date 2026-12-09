'use client'

import Link from 'next/link'
import { useTemporada } from '@/contexts/temporada-context'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useQueryStates, parseAsInteger } from 'nuqs'
import { FiltroEspecie } from '@/components/shared/filtro-especie'
import { DataTable } from '@/components/ui/table/data-table'
import { DataTableToolbar } from '@/components/ui/table/data-table-toolbar'
import { DataTableSkeleton } from '@/components/ui/table/data-table-skeleton'
import { useDataTable } from '@/hooks/use-data-table'
import { Button } from '@/components/ui/button'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { instructivosEmbalajeListOptions } from '../queries'
import { instructivoColumns } from './instructivo-columns'

const ITEM = 'COMPRAS_INSTRUCTIVO'

export function InstructivoListingClient() {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [params, setParams] = useQueryStates({
    page: parseAsInteger.withDefault(1),
    perPage: parseAsInteger.withDefault(20),
    especieId: parseAsInteger,
  })

  // Temporada activa (2026-11-06): filtra el listado y entra en la query key →
  // refresca al cambiarla. No se consulta mientras la temporada se (re)inicializa.
  const { temporada, isLoading: temporadaCargando } = useTemporada()
  const filters = {
    page: params.page,
    limit: params.perPage,
    ...(temporada ? { temporadaId: temporada.id } : {}),
    ...(params.especieId ? { especieId: params.especieId } : {}),
  }
  // keepPreviousData: evita desmontar la tabla/buscador en búsqueda y paginación.
  const { data, isPending } = useQuery({ ...instructivosEmbalajeListOptions(filters), placeholderData: keepPreviousData, enabled: !temporadaCargando })
  const pageCount = data ? Math.ceil(data.meta.total / params.perPage) : 0

  const { table } = useDataTable({
    data: data?.data ?? [],
    columns: instructivoColumns,
    pageCount,
    rowCount: data?.meta.total ?? 0,
    shallow: true,
    debounceMs: 500,
    initialState: {
      columnPinning: { right: ['actions'] },
    },
  })

  if (isPending) {
    return <DataTableSkeleton columnCount={5} rowCount={10} />
  }

  return (
    <div className='flex flex-1 flex-col space-y-3'>
      <div className='flex flex-wrap items-end justify-between gap-2'>
        <FiltroEspecie value={params.especieId} onChange={(especieId) => setParams({ especieId, page: 1 })} />
        {puedeEscribir && (
          <Button asChild>
            <Link href='/dashboard/compras/instructivo-embalaje/nueva'>
              <Icons.add className='mr-2 h-4 w-4' />
              Nuevo Instructivo
            </Link>
          </Button>
        )}
      </div>
      <DataTable table={table}>
        <DataTableToolbar table={table} />
      </DataTable>
    </div>
  )
}

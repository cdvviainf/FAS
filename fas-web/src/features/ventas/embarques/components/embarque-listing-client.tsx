'use client'

import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useTemporada } from '@/contexts/temporada-context'
import { useQueryStates, parseAsInteger, parseAsString, parseAsArrayOf } from 'nuqs'
import { DataTable } from '@/components/ui/table/data-table'
import { DataTableToolbar } from '@/components/ui/table/data-table-toolbar'
import { DataTableSkeleton } from '@/components/ui/table/data-table-skeleton'
import { useDataTable } from '@/hooks/use-data-table'
import { BarraFiltrosListado, opcionesEstado } from '@/components/shared/barra-filtros-listado'
import { embarquesListOptions } from '../queries'
import { embarqueColumns } from './embarque-columns'
import { ESTADO_EMBARQUE_LISTADO_LABELS } from '../types'

export function EmbarqueListingClient() {
  const [params, setParams] = useQueryStates({
    page: parseAsInteger.withDefault(1),
    perPage: parseAsInteger.withDefault(10),
    // Multiselect (2026-12-10), incluye "Eliminado" (solo vista).
    estado: parseAsArrayOf(parseAsString).withDefault([]),
    especieId: parseAsInteger,
    q: parseAsString,
    // Mismo nombre/formato de clave que useDataTable (SORT_KEY='sort', JSON
    // [{id,desc}]) — se lee acá como string crudo para pasárselo tal cual al
    // backend, sin duplicar el parser de sorting de la tabla.
    sort: parseAsString.withDefault(''),
  })

  // Temporada activa (2026-11-06): filtra el listado y entra en la query key →
  // refresca al cambiarla. No se consulta mientras la temporada se (re)inicializa.
  const { temporada, isLoading: temporadaCargando } = useTemporada()
  const filters = {
    ...(temporada ? { temporadaId: temporada.id } : {}),
    page: params.page,
    limit: params.perPage,
    ...(params.estado.length > 0 ? { estado: params.estado.join(',') } : {}),
    incluirEliminados: true,
    ...(params.especieId ? { especieId: params.especieId } : {}),
    ...(params.q ? { q: params.q } : {}),
    ...(params.sort ? { sort: params.sort } : {}),
  }
  // keepPreviousData: evita desmontar la tabla/buscador en búsqueda y paginación.
  const { data, isPending } = useQuery({ ...embarquesListOptions(filters), placeholderData: keepPreviousData, enabled: !temporadaCargando })
  const pageCount = data ? Math.ceil(data.meta.total / params.perPage) : 0

  const { table } = useDataTable({
    data: data?.data ?? [],
    columns: embarqueColumns,
    pageCount,
    rowCount: data?.meta.total ?? 0,
    shallow: true,
    debounceMs: 500,
    initialState: {
      columnPinning: { right: ['actions'] },
    },
  })

  if (isPending) {
    return <DataTableSkeleton columnCount={8} rowCount={10} />
  }

  return (
    <div className='flex flex-1 flex-col space-y-3'>
      <p className='text-sm text-muted-foreground'>
        Los Embarques se generan desde el menú de acciones de un Cierre Comercial (&quot;Solicitar espacio&quot;).
      </p>
      <BarraFiltrosListado
        busqueda={params.q}
        onBusqueda={(q) => setParams({ q, page: 1 })}
        placeholder='Buscar instructivo, folio, cliente...'
        estados={opcionesEstado(ESTADO_EMBARQUE_LISTADO_LABELS)}
        estadosSeleccionados={params.estado}
        onEstados={(estado) => setParams({ estado: estado.length > 0 ? estado : null, page: 1 })}
        especieId={params.especieId}
        onEspecie={(especieId) => setParams({ especieId, page: 1 })}
      />
      <DataTable table={table}>
        <DataTableToolbar table={table} />
      </DataTable>
    </div>
  )
}

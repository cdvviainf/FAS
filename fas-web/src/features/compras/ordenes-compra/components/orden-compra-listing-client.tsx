'use client'

import Link from 'next/link'
import { useTemporada } from '@/contexts/temporada-context'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useQueryStates, parseAsInteger, parseAsString, parseAsArrayOf } from 'nuqs'
import { BarraFiltrosListado, opcionesEstado } from '@/components/shared/barra-filtros-listado'
import { DataTable } from '@/components/ui/table/data-table'
import { DataTableToolbar } from '@/components/ui/table/data-table-toolbar'
import { DataTableSkeleton } from '@/components/ui/table/data-table-skeleton'
import { useDataTable } from '@/hooks/use-data-table'
import { Button } from '@/components/ui/button'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { ordenesCompraListOptions } from '../queries'
import { ordenCompraColumns } from './orden-compra-columns'
import { ESTADO_OC_LABELS } from '../types'

const ITEM = 'COMPRAS_OC'

// Estado multiselect + "Eliminada" (2026-12-10): las OC eliminadas se listan
// con ese estado (solo vista en pantalla).
const OPCIONES_ESTADO = [...opcionesEstado(ESTADO_OC_LABELS), { value: 'ELIMINADO', label: 'Eliminada' }]

export function OrdenCompraListingClient() {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [params, setParams] = useQueryStates({
    page: parseAsInteger.withDefault(1),
    perPage: parseAsInteger.withDefault(20),
    especieId: parseAsInteger,
    q: parseAsString,
    estado: parseAsArrayOf(parseAsString).withDefault([]),
  })

  // Temporada activa (2026-11-06): filtra el listado y entra en la query key →
  // refresca al cambiarla. No se consulta mientras la temporada se (re)inicializa.
  const { temporada, isLoading: temporadaCargando } = useTemporada()
  const filters = {
    page: params.page,
    limit: params.perPage,
    ...(temporada ? { temporadaId: temporada.id } : {}),
    ...(params.especieId ? { especieId: params.especieId } : {}),
    ...(params.q ? { q: params.q } : {}),
    ...(params.estado.length > 0 ? { estado: params.estado.join(',') } : {}),
    incluirEliminados: true,
  }
  // keepPreviousData: evita desmontar la tabla/buscador en búsqueda y paginación.
  const { data, isPending } = useQuery({ ...ordenesCompraListOptions(filters), placeholderData: keepPreviousData, enabled: !temporadaCargando })
  const pageCount = data ? Math.ceil(data.meta.total / params.perPage) : 0

  const { table } = useDataTable({
    data: data?.data ?? [],
    columns: ordenCompraColumns,
    pageCount,
    rowCount: data?.meta.total ?? 0,
    shallow: true,
    debounceMs: 500,
    initialState: {
      columnPinning: { right: ['actions'] },
    },
  })

  if (isPending) {
    return <DataTableSkeleton columnCount={7} rowCount={10} />
  }

  return (
    <div className='flex flex-1 flex-col space-y-3'>
      <BarraFiltrosListado
        busqueda={params.q}
        onBusqueda={(q) => setParams({ q, page: 1 })}
        placeholder='Buscar N° OC, productor...'
        estados={OPCIONES_ESTADO}
        estadosSeleccionados={params.estado}
        onEstados={(estado) => setParams({ estado: estado.length > 0 ? estado : null, page: 1 })}
        especieId={params.especieId}
        onEspecie={(especieId) => setParams({ especieId, page: 1 })}
      >
        {puedeEscribir && (
          <Button asChild>
            <Link href='/dashboard/compras/ordenes/nueva'>
              <Icons.add className='mr-2 h-4 w-4' />
              Nueva Orden de Compra
            </Link>
          </Button>
        )}
      </BarraFiltrosListado>
      <DataTable table={table}>
        <DataTableToolbar table={table} />
      </DataTable>
    </div>
  )
}

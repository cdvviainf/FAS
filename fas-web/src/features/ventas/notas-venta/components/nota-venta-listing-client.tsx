'use client'

import Link from 'next/link'
import { useTemporada } from '@/contexts/temporada-context'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useQueryStates, parseAsInteger, parseAsString, parseAsArrayOf } from 'nuqs'
import { BarraFiltrosListado } from '@/components/shared/barra-filtros-listado'
import { DataTable } from '@/components/ui/table/data-table'
import { DataTableToolbar } from '@/components/ui/table/data-table-toolbar'
import { DataTableSkeleton } from '@/components/ui/table/data-table-skeleton'
import { useDataTable } from '@/hooks/use-data-table'
import { Button } from '@/components/ui/button'
import { Icons } from '@/components/icons'
import { usePuedeEscribir } from '@/hooks/use-item-acceso'
import { notasVentaListOptions } from '../queries'
import { notaVentaColumns } from './nota-venta-columns'

// Estado OC del Cierre (calculado): si toda la fruta está cubierta por OC.
const ESTADOS_OC_CIERRE = [
  { value: 'PENDIENTE', label: 'OC pendiente' },
  { value: 'COMPLETA', label: 'OC completa' },
  // Cierres eliminados (2026-12-10): se listan con ese estado, solo vista.
  { value: 'ELIMINADO', label: 'Eliminado' },
]

const ITEM = 'VENTAS_NV'

export function NotaVentaListingClient() {
  const puedeEscribir = usePuedeEscribir(ITEM)
  const [params, setParams] = useQueryStates({
    page: parseAsInteger.withDefault(1),
    perPage: parseAsInteger.withDefault(20),
    especieId: parseAsInteger,
    q: parseAsString,
    estadoOc: parseAsArrayOf(parseAsString).withDefault([]),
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
    ...(params.estadoOc.length > 0 ? { estadoOc: params.estadoOc.join(',') } : {}),
    incluirEliminados: true,
  }
  // keepPreviousData: evita desmontar la tabla/buscador en búsqueda y paginación.
  const { data, isPending } = useQuery({ ...notasVentaListOptions(filters), placeholderData: keepPreviousData, enabled: !temporadaCargando })
  const pageCount = data ? Math.ceil(data.meta.total / params.perPage) : 0

  const { table } = useDataTable({
    data: data?.data ?? [],
    columns: notaVentaColumns,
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
        placeholder='Buscar folio, cliente...'
        estados={ESTADOS_OC_CIERRE}
        estadosSeleccionados={params.estadoOc}
        onEstados={(estadoOc) => setParams({ estadoOc: estadoOc.length > 0 ? estadoOc : null, page: 1 })}
        especieId={params.especieId}
        onEspecie={(especieId) => setParams({ especieId, page: 1 })}
      >
        {puedeEscribir && (
          <Button asChild>
            <Link href='/dashboard/ventas/cierre/nueva'>
              <Icons.add className='mr-2 h-4 w-4' />
              Nuevo Cierre Comercial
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

'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { proformaPorIdOptions } from '../queries'
import { ProformaDetalleView } from './proforma-detalle-view'
import { ProformaForm } from './proforma-embarque-client'

// Detalle histórico por id de Proforma (FAS-PROF-EXP-003, QA ronda 2) — a
// diferencia de ProformaEmbarqueClient (que solo resuelve la activa del
// Embarque), esta pantalla trae la Proforma sea cual sea su estado, para que
// el listado pueda enlazar también las ANULADAS. Una emitida se puede editar
// aunque ya exista su Factura (2026-12-24).
export function ProformaDetalleClient({ id }: { id: number }) {
  const { data, isPending, isError } = useQuery(proformaPorIdOptions(id))
  const [editando, setEditando] = useState(false)

  if (isPending) return <p className='text-muted-foreground text-sm'>Cargando...</p>
  if (isError || !data?.data) return <p className='text-destructive text-sm'>No se encontró la Proforma.</p>

  const proforma = data.data
  if (editando && proforma.estado === 'EMITIDA') {
    return <ProformaForm embarqueId={proforma.embarqueId} proforma={proforma} onCerrar={() => setEditando(false)} />
  }
  return <ProformaDetalleView proforma={proforma} onEditar={() => setEditando(true)} />
}

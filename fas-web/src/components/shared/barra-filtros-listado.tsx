'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FiltroEspecie } from './filtro-especie'
import { MultiCombobox } from './multi-combobox'

export interface OpcionEstadoListado {
  value: string
  label: string
}

// Barra de filtros estándar de los listados de Compras y Ventas (2026-12-09):
// buscador (N° del documento + entidad asociada por código/nombre), Estado
// (si el documento lo tiene), Especie y, a la derecha, las acciones (ej. "Nuevo").
// Estado admite selección simple (estado/onEstado) o múltiple
// (estadosSeleccionados/onEstados, 2026-12-10).
export function BarraFiltrosListado({
  busqueda,
  onBusqueda,
  placeholder,
  estados,
  estado,
  onEstado,
  estadosSeleccionados,
  onEstados,
  especieId,
  onEspecie,
  children,
}: {
  busqueda: string | null
  onBusqueda: (q: string | null) => void
  placeholder: string
  estados?: OpcionEstadoListado[]
  estado?: string | null
  onEstado?: (estado: string | null) => void
  estadosSeleccionados?: string[]
  onEstados?: (estados: string[]) => void
  especieId: number | null
  onEspecie: (especieId: number | null) => void
  children?: ReactNode
}) {
  // El texto se escribe local y se aplica con una pausa (400 ms) para no
  // consultar el backend en cada tecla.
  const [texto, setTexto] = useState(busqueda ?? '')
  const pausa = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  function cambiarTexto(valor: string) {
    setTexto(valor)
    clearTimeout(pausa.current)
    pausa.current = setTimeout(() => onBusqueda(valor.trim() || null), 400)
  }

  return (
    <div className='flex flex-wrap items-center gap-2'>
      <Input
        placeholder={placeholder}
        value={texto}
        onChange={(e) => cambiarTexto(e.target.value)}
        className='h-9 w-[260px]'
      />
      {estados && onEstados && (
        <MultiCombobox
          options={estados}
          selected={estadosSeleccionados ?? []}
          onChange={onEstados}
          placeholder='Todos los estados'
          searchPlaceholder='Buscar estado...'
          className='h-9 w-[220px]'
        />
      )}
      {estados && onEstado && !onEstados && (
        <Select value={estado || 'TODOS'} onValueChange={(v) => onEstado(v === 'TODOS' ? null : v)}>
          <SelectTrigger className='h-9 w-[190px]'>
            <SelectValue placeholder='Todos los estados' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='TODOS'>Todos los estados</SelectItem>
            {estados.map((e) => (
              <SelectItem key={e.value} value={e.value}>{e.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <FiltroEspecie conEtiqueta={false} value={especieId} onChange={onEspecie} />
      <div className='flex-1' />
      {children}
    </div>
  )
}

// Opciones de Estado a partir de un mapa de etiquetas { CODIGO: 'Etiqueta' }.
export function opcionesEstado(labels: Record<string, string>): OpcionEstadoListado[] {
  return Object.entries(labels).map(([value, label]) => ({ value, label }))
}

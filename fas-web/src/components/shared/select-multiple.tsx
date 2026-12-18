'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Icons } from '@/components/icons'

interface SelectMultipleOption {
  id: number
  label: string
}

interface SelectMultipleProps {
  options: SelectMultipleOption[]
  selectedIds: number[]
  onChange: (ids: number[]) => void
  placeholder?: string
  disabled?: boolean
  /** Con buscador (2026-12-18, Packings del Productor): el desplegable filtra
   * las opciones por texto. Opcional para no cambiar las demás pantallas. */
  buscable?: boolean
}

export function SelectMultiple({ options, selectedIds, onChange, placeholder, disabled, buscable }: SelectMultipleProps) {
  const [abierto, setAbierto] = useState(false)
  const disponibles = options.filter((o) => !selectedIds.includes(o.id))
  const textoTrigger = disabled ? placeholder : (disponibles.length === 0 && options.length > 0 ? 'Todas agregadas' : (placeholder ?? 'Agregar...'))

  function agregar(idStr: string) {
    onChange([...selectedIds, Number(idStr)])
  }
  function quitar(id: number) {
    onChange(selectedIds.filter((x) => x !== id))
  }

  return (
    <div className='space-y-1.5'>
      {buscable ? (
        <Popover open={abierto} onOpenChange={setAbierto}>
          <PopoverTrigger asChild>
            <Button
              type='button'
              variant='outline'
              role='combobox'
              aria-expanded={abierto}
              disabled={disabled || disponibles.length === 0}
              className='w-full justify-between font-normal text-muted-foreground'
            >
              {textoTrigger}
              <Icons.chevronDown className='ml-2 h-4 w-4 shrink-0 opacity-50' />
            </Button>
          </PopoverTrigger>
          <PopoverContent className='w-[var(--radix-popover-trigger-width)] min-w-64 p-0' align='start'>
            <Command>
              <CommandInput placeholder='Buscar...' />
              <CommandList>
                <CommandEmpty>Sin resultados.</CommandEmpty>
                <CommandGroup>
                  {disponibles.map((o) => (
                    <CommandItem
                      key={o.id}
                      value={`${o.label} ${o.id}`}
                      onSelect={() => {
                        agregar(String(o.id))
                        setAbierto(false)
                      }}
                    >
                      {o.label}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      ) : (
        <Select value='' onValueChange={agregar} disabled={disabled || disponibles.length === 0}>
          <SelectTrigger>
            <SelectValue placeholder={textoTrigger} />
          </SelectTrigger>
          <SelectContent>
            {disponibles.map((o) => (
              <SelectItem key={o.id} value={String(o.id)}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {selectedIds.length > 0 && (
        <div className='flex flex-wrap gap-1.5'>
          {selectedIds.map((id) => {
            const opt = options.find((o) => o.id === id)
            return (
              <Badge key={id} variant='secondary' className='gap-1 pr-1'>
                {opt?.label ?? id}
                <button
                  type='button'
                  onClick={() => quitar(id)}
                  className='ml-0.5 rounded-sm hover:bg-muted-foreground/20'
                >
                  <Icons.close className='h-3 w-3' />
                </button>
              </Badge>
            )
          })}
        </div>
      )}
    </div>
  )
}

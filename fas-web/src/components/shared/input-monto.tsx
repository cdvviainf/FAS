'use client'

// Input de monto con formato es-CL mientras se escribe (2026-12-14): separador
// de miles '.' y decimales ',' (mismo formato que formatMonto). El valor que
// entra y sale es CANÓNICO: string con punto decimal y sin miles ("1234.5"),
// para que los formularios sigan usando parseFloat/Number sin cambios. Admite
// montos con o sin decimales (hasta `decimales`); ',' o '.' al final de la
// parte entera se toma como coma decimal si aún no hay una.

import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'

type Props = Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type' | 'inputMode'> & {
  value: string
  onChange: (canonico: string) => void
  decimales?: number
}

const miles = (entero: string) => entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.')

// Canónico → texto visible: "1234.5" → "1.234,5"; "1234." → "1.234,".
export function formatearMontoEntrada(canonico: string): string {
  if (!canonico) return ''
  const [entero, dec] = canonico.split('.')
  const ent = entero.replace(/^0+(?=\d)/, '')
  return dec === undefined ? miles(ent) : `${miles(ent || '0')},${dec}`
}

// Texto tecleado → canónico. Los '.' son miles, salvo un '.' tecleado justo al
// final sin coma previa (atajo de teclado numérico) que se toma como decimal.
function aCanonico(texto: string, decimales: number): string {
  let t = texto.replace(/\s/g, '')
  if (!t.includes(',') && /\.$/.test(t) && decimales > 0) t = `${t.slice(0, -1)},`
  t = t.replace(/\./g, '').replace(/[^\d,]/g, '')
  const coma = t.indexOf(',')
  if (coma === -1) return t
  const entero = t.slice(0, coma)
  const dec = t.slice(coma + 1).replace(/,/g, '').slice(0, decimales)
  return decimales > 0 ? `${entero || '0'}.${dec}` : entero
}

export function InputMonto({ value, onChange, decimales = 2, className, ...props }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  // Cursor: se conserva la cantidad de dígitos/coma a su izquierda, porque al
  // reformatear se agregan o quitan puntos de miles.
  const caret = useRef<number | null>(null)
  const visible = formatearMontoEntrada(value)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || caret.current == null || document.activeElement !== el) return
    let significativos = 0
    let pos = 0
    while (pos < visible.length && significativos < caret.current) {
      if (visible[pos] !== '.') significativos++
      pos++
    }
    el.setSelectionRange(pos, pos)
    caret.current = null
  }, [visible])

  return (
    <Input
      {...props}
      ref={ref}
      type='text'
      inputMode='decimal'
      autoComplete='off'
      value={visible}
      className={className}
      onChange={(e) => {
        const el = e.target
        const antes = el.value.slice(0, el.selectionStart ?? el.value.length)
        caret.current = antes.replace(/\./g, '').length
        onChange(aCanonico(el.value, decimales))
      }}
    />
  )
}

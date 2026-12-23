import { formatFechaCorta } from '@/lib/format'
import { cn } from '@/lib/utils'

// Fuentes de tipo de cambio (Integraciones TC_*, ver fas-api tipo-cambio.fuentes.ts).
// El backend puede agregar un sufijo: "(guardado)" = caché local, "(respaldo)" =
// histórico local porque las fuentes fallaron.
const FUENTES: Record<string, string> = {
  TC_CMF: 'CMF',
  TC_BCENTRAL: 'Banco Central',
  TC_MINDICADOR: 'mindicador.cl',
  TC_FINDIC: 'findic.cl',
}

function etiquetaFuente(fuente: string): string {
  const [codigo, ...resto] = fuente.trim().split(' ')
  return [FUENTES[codigo] ?? codigo, ...resto].join(' ')
}

// Fecha de la paridad del tipo de cambio traído por API (botón "Obtener",
// 2026-11-30). Se muestra bajo el campo en todas las pantallas que consultan el
// TC: la fuente devuelve la paridad del día pedido o del hábil anterior, así
// que la fecha puede no coincidir con la del documento. Sin fecha (ingreso
// manual) no muestra nada.
export function TipoCambioFecha({ fecha, fuente, className }: { fecha?: string | null; fuente?: string | null; className?: string }) {
  if (!fecha) return null
  return (
    <p className={cn('text-xs font-medium text-sky-700 dark:text-sky-400', className)}>
      Tipo de cambio al {formatFechaCorta(fecha)}
      {fuente ? ` · ${etiquetaFuente(fuente)}` : ''}
    </p>
  )
}

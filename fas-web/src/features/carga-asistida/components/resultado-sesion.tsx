'use client'

import type { SesionCarga } from '../service'

// Detalle del último intento de carga de una sesión con error.
export function ResultadoSesion({ sesion }: { sesion: SesionCarga }) {
  const r = sesion.resultado
  if (sesion.estado === 'DESCARTADA') {
    return <p className='text-sm text-muted-foreground'>La carga asistida {sesion.codigo} se descartó o venció.</p>
  }
  const lineas = [
    ...(r?.errores ?? []).map((e) => (e.fila != null ? `Fila ${e.fila + 1}: ${e.mensaje}` : e.mensaje)),
    ...(r?.advertencias ?? []).map((e) => (e.fila != null ? `Fila ${e.fila + 1}: ${e.mensaje}` : e.mensaje)),
    ...(r?.detalle?.diferencias ?? []),
  ]
  return (
    <div className='space-y-1.5 rounded-md border border-destructive/40 bg-destructive/5 p-3'>
      <p className='text-sm font-medium text-destructive'>
        La carga asistida {sesion.codigo} no pudo cargar las líneas{r?.mensaje ? `: ${r.mensaje}` : ''}
      </p>
      {lineas.length > 0 && (
        <ul className='max-h-48 list-disc space-y-0.5 overflow-y-auto pl-4 text-xs text-destructive/90'>
          {lineas.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

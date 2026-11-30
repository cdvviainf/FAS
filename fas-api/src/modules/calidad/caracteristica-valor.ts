// Formato del valor de una característica de inspección capturada en el cierre
// (2026-11-30). Se decide por los datos guardados, no por el modo vigente de la
// característica: si el mantenedor cambia de modo, las mediciones históricas se
// siguen mostrando como se capturaron.
//   - valores[] con datos → "8,5 / 9 / 9,5 (prom. 9) lb"
//   - valorNumericoHasta  → "8,5 – 9,5 lb"
//   - valorTexto          → el texto
//   - si no               → "8,5 lb" (o "8,5%")

export interface MedicionCaracteristica {
  caracteristica: { tipoDato: string; unidad: { codigo: string } | null }
  valorNumerico: unknown
  valorNumericoHasta?: unknown
  valores?: unknown[] | null
  valorTexto: string | null
}

function num(v: unknown): string {
  if (v == null || v === '') return ''
  const n = Number(String(v))
  if (!Number.isFinite(n)) return String(v)
  return String(n).replace('.', ',')
}

export function sufijoUnidad(c: MedicionCaracteristica['caracteristica']): string {
  if (c.tipoDato === 'PORCENTAJE') return '%'
  return c.unidad ? ` ${c.unidad.codigo}` : ''
}

export function formatValorCaracteristica(m: MedicionCaracteristica): string {
  if (m.caracteristica.tipoDato === 'TEXTO') return m.valorTexto ?? ''
  const sufijo = sufijoUnidad(m.caracteristica)
  if (m.valores && m.valores.length > 0) {
    const lista = m.valores.map(num).join(' / ')
    return m.valores.length > 1 ? `${lista} (prom. ${num(m.valorNumerico)})${sufijo}` : `${lista}${sufijo}`
  }
  if (m.valorNumericoHasta != null) return `${num(m.valorNumerico)} – ${num(m.valorNumericoHasta)}${sufijo}`
  return `${num(m.valorNumerico)}${sufijo}`
}

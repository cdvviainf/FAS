import type { SolicitudMadurez, SolicitudMadurezInput, TipoDatoMadurez } from './types'

// Formato del valor de una característica del cierre (2026-11-30). Se decide
// por los datos (no por el modo vigente del mantenedor): rango si hay "Hasta",
// lista si hay varios valores. Espejo de fas-api calidad/caracteristica-valor.ts.
function num(v: number | string | null | undefined): string {
  if (v == null || v === '') return ''
  const n = Number(v)
  return Number.isFinite(n) ? String(n).replace('.', ',') : String(v)
}

export function sufijoCaracteristica(c: { tipoDato?: TipoDatoMadurez; unidad?: { codigo: string } | null } | undefined): string {
  if (!c) return ''
  if (c.tipoDato === 'PORCENTAJE') return '%'
  return c.unidad ? ` ${c.unidad.codigo}` : ''
}

export function formatValorMedicion(
  m: Pick<SolicitudMadurez, 'valorNumerico' | 'valorNumericoHasta' | 'valores' | 'valorTexto'> | SolicitudMadurezInput,
  c: { tipoDato?: TipoDatoMadurez; unidad?: { codigo: string } | null } | undefined,
): string {
  if (m.valorTexto != null) return m.valorTexto
  const sufijo = sufijoCaracteristica(c)
  const valores = m.valores ?? []
  if (valores.length > 0) {
    const lista = valores.map(num).join(' / ')
    if (valores.length === 1) return `${lista}${sufijo}`
    const prom = valores.reduce<number>((a, b) => a + Number(b), 0) / valores.length
    return `${lista} (prom. ${num(Math.round(prom * 100) / 100)})${sufijo}`
  }
  if (m.valorNumericoHasta != null) return `${num(m.valorNumerico)} – ${num(m.valorNumericoHasta)}${sufijo}`
  return `${num(m.valorNumerico)}${sufijo}`
}

// Medición guardada → input del borrador (para re-guardar sin perder datos).
export function medicionAInput(m: SolicitudMadurez): SolicitudMadurezInput {
  const valores = (m.valores ?? []).map(Number)
  return {
    caracteristicaId: m.caracteristicaId,
    valorNumerico: valores.length > 0 ? null : m.valorNumerico != null ? Number(m.valorNumerico) : null,
    valorNumericoHasta: m.valorNumericoHasta != null ? Number(m.valorNumericoHasta) : null,
    valores,
    valorTexto: m.valorTexto ?? null,
  }
}

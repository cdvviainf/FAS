// Fecha calendario de hoy en Chile (America/Santiago) como Date UTC a las 00:00,
// apta para columnas @db.Date. Evita que una Recepción creada de noche quede
// con la fecha UTC del día siguiente.
export function hoyChile(ahora: Date = new Date()): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora)
  return new Date(`${ymd}T00:00:00.000Z`)
}

// 'YYYY-MM-DD' válido (calendario real) → Date UTC 00:00; null si no es válida.
export function parseFechaIso(texto: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto)
  if (!m) return null
  const d = new Date(`${texto}T00:00:00.000Z`)
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() + 1 !== Number(m[2]) || d.getUTCDate() !== Number(m[3])) return null
  return d
}

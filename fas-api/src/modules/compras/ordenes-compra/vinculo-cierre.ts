// Calce línea de OC ↔ línea del Cierre Comercial (lógica pura, sin Prisma).
//
// diferenciasConLineaCierre (2026-12-14): coincidencia EXACTA — especie,
// variedad (dentro del set de la línea del Cierre o "Todas"), categoría,
// artículo, tipo de pallet y calibres dentro de los del Cierre.
//
// asignarLineasACierre (2026-12-17, regla de Christian): un Cierre se puede
// asociar a una OC ya creada solo si CADA línea de la OC calza exacto con una
// línea del Cierre y sus cajas caben en el disponible de esa línea (cajas del
// Cierre − comprometidas por otras OC). Si dos líneas de la OC caen en la misma
// línea del Cierre, la suma debe caber. Una OC sin líneas puede usar cualquier
// Cierre. La misma asignación la usa el vínculo automático al asociar el
// Cierre, así lo que el selector muestra habilitado queda vinculado completo.
//
// Reglas por empresa (2026-12-20, Docs/empresas.md "Reglas de validación"):
// `reglas` (OC_CIERRE) desactiva variedad/categoría/tipo de pallet/calibres y
// el tope de cajas disponibles. Sin `reglas` → todo activo.
import { lineaCierreAdmiteVariedad, type VariedadesLineaCierre } from '../../../shared/variedades-linea-cierre.js'
import { campoActivo, type ReglasCalce } from '../../../shared/reglas-calce.js'

export interface LineaOcParaVinculo {
  id: number
  especieId: number
  variedadId: number
  categoriaId: number | null
  articuloId: number
  tipoPalletId: number | null
  cajas: number | null
  calibres: { calibreId: number }[]
}

export interface DetalleCierreParaVinculo extends VariedadesLineaCierre {
  id: number
  especieId: number
  categoriaId: number | null
  articuloId: number
  tipoPalletId: number | null
  calibres: { calibreId: number }[]
}

// Campos en que la línea de la OC difiere de la línea del Cierre (vacío = calza).
export function diferenciasConLineaCierre(linea: LineaOcParaVinculo, detalle: DetalleCierreParaVinculo, reglas?: ReglasCalce): string[] {
  const dif: string[] = []
  if (linea.especieId !== detalle.especieId) dif.push('especie')
  if (campoActivo(reglas, 'OC_CIERRE', 'VARIEDAD') && !lineaCierreAdmiteVariedad(detalle, linea.variedadId)) dif.push('variedad')
  if (campoActivo(reglas, 'OC_CIERRE', 'CATEGORIA') && (detalle.categoriaId == null || linea.categoriaId !== detalle.categoriaId)) {
    dif.push('categoría')
  }
  if (linea.articuloId !== detalle.articuloId) dif.push('artículo')
  if (campoActivo(reglas, 'OC_CIERRE', 'TIPO_PALLET') && linea.tipoPalletId !== detalle.tipoPalletId) dif.push('tipo de pallet')
  if (campoActivo(reglas, 'OC_CIERRE', 'CALIBRE')) {
    const permitidos = new Set(detalle.calibres.map((c) => c.calibreId))
    if (linea.calibres.some((c) => !permitidos.has(c.calibreId))) dif.push('calibres')
  }
  return dif
}

export interface ResultadoAsignacion {
  // lineaOcId → notaVentaDetalleId
  asignacion: Map<number, number>
  // Motivos por línea que no se pudo asignar (vacío = el Cierre se puede usar).
  motivos: string[]
}

// `lineas` en el orden de la OC (para numerar "línea N" en los motivos);
// `disponibles`: notaVentaDetalleId → cajas disponibles para ESTA OC.
export function asignarLineasACierre(
  lineas: LineaOcParaVinculo[],
  detalles: DetalleCierreParaVinculo[],
  disponibles: Map<number, number>,
  reglas?: ReglasCalce,
): ResultadoAsignacion {
  const conDisponible = campoActivo(reglas, 'OC_CIERRE', 'DISPONIBLE')
  const asignacion = new Map<number, number>()
  const motivos: string[] = []
  if (lineas.length === 0) return { asignacion, motivos }
  if (detalles.length === 0) return { asignacion, motivos: ['el Cierre no tiene líneas'] }

  const restante = new Map(detalles.map((d) => [d.id, disponibles.get(d.id) ?? 0]))
  const info = lineas.map((linea, i) => ({
    linea,
    numero: i + 1,
    cajas: linea.cajas ?? 0,
    candidatos: detalles.filter((d) => diferenciasConLineaCierre(linea, d, reglas).length === 0),
  }))

  // Primero las líneas con menos alternativas y, a igualdad, las más grandes;
  // cada una toma la candidata con el menor disponible que le alcance.
  const orden = [...info].sort((a, b) => a.candidatos.length - b.candidatos.length || b.cajas - a.cajas || a.numero - b.numero)
  const motivoPorNumero = new Map<number, string>()
  for (const x of orden) {
    if (x.candidatos.length === 0) {
      const masCercana = detalles
        .map((d) => diferenciasConLineaCierre(x.linea, d, reglas))
        .sort((a, b) => a.length - b.length)[0]
      motivoPorNumero.set(x.numero, `línea ${x.numero} no calza (${masCercana.join(', ')})`)
      continue
    }
    const elegida = x.candidatos
      .filter((d) => !conDisponible || (restante.get(d.id) ?? 0) >= x.cajas)
      .sort((a, b) => (restante.get(a.id) ?? 0) - (restante.get(b.id) ?? 0))[0]
    if (!elegida) {
      const maximo = Math.max(...x.candidatos.map((d) => restante.get(d.id) ?? 0))
      motivoPorNumero.set(x.numero, `línea ${x.numero} sin disponible (necesita ${x.cajas} cajas, quedan ${Math.max(maximo, 0)})`)
      continue
    }
    asignacion.set(x.linea.id, elegida.id)
    restante.set(elegida.id, (restante.get(elegida.id) ?? 0) - x.cajas)
  }
  for (const n of [...motivoPorNumero.keys()].sort((a, b) => a - b)) motivos.push(motivoPorNumero.get(n)!)
  return { asignacion, motivos }
}

// Texto corto para el selector: los 2 primeros motivos y cuántos más hay.
export function resumenMotivos(motivos: string[]): string | null {
  if (motivos.length === 0) return null
  const primeros = motivos.slice(0, 2).join('; ')
  return motivos.length > 2 ? `${primeros} y ${motivos.length - 2} más` : primeros
}

import type { ValoresValidosCampo, ValorValido } from '@agtechlive/data-norm'
import * as repo from './carga-asistida.repository.js'
import * as recepcionesRepo from '../compras/recepciones/recepciones.repository.js'
import { obtenerReglasCalce } from '../config/empresas/reglas-calce.js'
import { campoActivo } from '../../shared/reglas-calce.js'

// Valores válidos de la sesión de revisión (Docs/carga-asistida/
// fas-integracion.md §5.2): FAS envía SIEMPRE todas las listas de los campos
// CODIGO, armadas desde su base y para la empresa de la sesión (una sola
// Aplicación DataNorm para todas las empresas: la fuente de maestros no
// distingue empresas).
//
// - PRODUCTOR: predios con CSG de los productores esperados (D12).
// - Fruta y embalaje (especie, variedad, categoría, calibre, embalaje,
//   etiqueta): lo que traen las líneas de la referencia — la OC en COMPRA o los
//   Instructivos de Embalaje en PROCESO (2026-12-09: PROCESO también se
//   restringe). En la grilla solo se puede elegir eso, y una lista de un solo
//   valor permite que DataNorm lo determine.
// - Notas de Calidad/Condición (2026-12-11): las que permite la referencia —
//   pares de las Inspecciones de Compra o de los Instructivos de Embalaje de la
//   OC; en PROCESO, de los Instructivos (repo.getNotasPermitidasDeReferencia).
//   Si la referencia no define ninguna, maestros completos (como antes).
// - Packings: los asociados a los productores esperados, o maestros completos.

const MAX_VALORES = 5000

interface Registro {
  codigo: string
  descripcion: string
}

function lista(campo: string, registros: Registro[], ambito?: Record<string, string>): ValoresValidosCampo | null {
  const vistos = new Set<string>()
  const valores: ValorValido[] = []
  for (const r of registros) {
    const codigo = r.codigo?.trim()
    if (!codigo || codigo.length > 100 || vistos.has(codigo)) continue
    vistos.add(codigo)
    valores.push({ codigo, descripcion: (r.descripcion ?? '').slice(0, 300) })
    if (valores.length >= MAX_VALORES) break
  }
  return { campo, ...(ambito ? { ambito } : {}), valores }
}

type LineaReferencia = repo.ReferenciaParaValores['lineas'][number]
type Basico = { id: number; codigo: string; descripcion: string }

// Etiquetas que permite una línea: la de la línea; si no la fija (OC
// histórica), las del artículo.
export function etiquetasDeLinea(l: LineaReferencia): Basico[] {
  if (l.etiqueta) return [l.etiqueta]
  const art = l.articulo
  if (!art) return []
  return [art.etiqueta, ...art.etiquetasAdicionales.map((a) => a.etiqueta)].filter(noNulo)
}

/** Registros que permite la referencia por campo; variedad/categoría/calibre, dentro de una especie. */
export function permitidosDeReferencia(lineas: LineaReferencia[], campo: string, especieId?: number): Basico[] {
  const deLaEspecie = especieId === undefined ? lineas : lineas.filter((l) => l.especie?.id === especieId)
  switch (campo) {
    case 'ESPECIE':
      return dedupe(lineas.map((l) => l.especie).filter(noNulo))
    case 'VARIEDAD':
      return dedupe(deLaEspecie.map((l) => l.variedad).filter(noNulo))
    case 'CATEGORIA':
      return dedupe(deLaEspecie.map((l) => l.categoria).filter(noNulo))
    case 'CALIBRE':
      return dedupe(deLaEspecie.flatMap((l) => l.calibres.map((c) => c.calibre)).filter(noNulo))
    case 'ARTICULO':
      return dedupe(lineas.map((l) => l.articulo).filter(noNulo))
    case 'ETIQUETA':
      return dedupe(lineas.flatMap(etiquetasDeLinea))
    default:
      return []
  }
}

export const CAMPOS_DE_REFERENCIA = ['ESPECIE', 'VARIEDAD', 'CATEGORIA', 'CALIBRE', 'ARTICULO', 'ETIQUETA'] as const

export async function armarValoresValidos(ref: {
  ordenCompraId: number | null
  instructivoIds: number[]
  productorIds: number[]
  // Modo de despacho RECEPCION (2026-12-20): lista de Emisores de la Guía =
  // productores esperados + Planta de la Recepción.
  emisores?: { recepcionId: number }
}): Promise<ValoresValidosCampo[]> {
  const [maestros, predios, referencia, notas, packingsProductor] = await Promise.all([
    repo.getMaestrosFruta(),
    repo.getPrediosConCsg(ref.productorIds),
    repo.getReferenciaParaValores(ref.ordenCompraId, ref.instructivoIds),
    repo.getNotasPermitidasDeReferencia(ref.ordenCompraId, ref.instructivoIds),
    // Reglas por empresa (2026-12-20): sin PACKING_PRODUCTOR.PACKING activo no
    // se acota por asociación.
    obtenerReglasCalce().then((r) => (campoActivo(r, 'PACKING_PRODUCTOR', 'PACKING') ? repo.getPackingsDeProductores(ref.productorIds) : [])),
  ])

  const listas: (ValoresValidosCampo | null)[] = []

  listas.push(
    lista(
      'PRODUCTOR',
      predios.map((p) => ({ codigo: p.codigoCsg!, descripcion: p.nombreCsg || p.descripcion || p.entidad.descripcion })),
    ),
  )
  listas.push(lista('NOTA_CALIDAD', notas.notasCalidad.length > 0 ? notas.notasCalidad : maestros.notasCalidad))
  listas.push(lista('NOTA_CONDICION', notas.notasCondicion.length > 0 ? notas.notasCondicion : maestros.notasCondicion))
  // Packings del Productor (2026-12-17): si TODOS los productores esperados
  // tienen packings asociados, solo esos; si alguno no tiene, todos los activos
  // (sin asociados = cualquiera). Un packing existente fuera de la lista llega
  // a clasificar-no-reconocidos, que dice "existe pero no está asociado".
  listas.push(lista('PACKING', packingsProductor.length > 0 ? packingsProductor : maestros.packings))
  if (ref.emisores) {
    const emisores = await recepcionesRepo.getEntidadesEmisorRecepcion(ref.emisores.recepcionId, ref.productorIds)
    listas.push(lista('EMISOR_GUIA', emisores))
  }

  if (referencia && referencia.lineas.length > 0) {
    const lineas = referencia.lineas
    const especies = permitidosDeReferencia(lineas, 'ESPECIE')
    listas.push(lista('ESPECIE', especies))
    for (const especie of especies) {
      const ambito = { ESPECIE: especie.codigo }
      for (const campo of ['VARIEDAD', 'CATEGORIA', 'CALIBRE'] as const) {
        listas.push(lista(campo, permitidosDeReferencia(lineas, campo, especie.id), ambito))
      }
    }
    listas.push(lista('ARTICULO', permitidosDeReferencia(lineas, 'ARTICULO')))
    listas.push(lista('ETIQUETA', permitidosDeReferencia(lineas, 'ETIQUETA')))
  } else {
    // Sin referencia con líneas (no debería ocurrir: la Recepción exige OC o
    // Instructivos): maestros completos; el motor rechaza lo que no cuadre.
    listas.push(lista('ESPECIE', maestros.especies))
    for (const especie of maestros.especies) {
      const ambito = { ESPECIE: especie.codigo }
      listas.push(lista('VARIEDAD', maestros.variedades.filter((v) => v.especieId === especie.id), ambito))
      listas.push(lista('CATEGORIA', maestros.categorias.filter((v) => v.especieId === especie.id), ambito))
      listas.push(lista('CALIBRE', maestros.calibres.filter((v) => v.especieId === especie.id), ambito))
    }
    listas.push(lista('ARTICULO', maestros.embalajes))
    listas.push(lista('ETIQUETA', maestros.etiquetas))
  }

  // DataNorm acepta hasta 200 listas por sesión.
  return listas.filter((l): l is ValoresValidosCampo => l !== null).slice(0, 200)
}

function noNulo<T>(v: T | null | undefined): v is T {
  return v != null
}

function dedupe<T extends { id: number }>(xs: T[]): T[] {
  const m = new Map<number, T>()
  for (const x of xs) if (!m.has(x.id)) m.set(x.id, x)
  return [...m.values()]
}

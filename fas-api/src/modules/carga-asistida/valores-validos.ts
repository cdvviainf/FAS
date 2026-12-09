import type { ValoresValidosCampo, ValorValido } from '@agtechlive/data-norm'
import * as repo from './carga-asistida.repository.js'

// Valores válidos de la sesión de revisión (Docs/carga-asistida/fas-integracion.md
// §5.2): FAS envía SIEMPRE todas las listas de los campos CODIGO, armadas desde
// su base y para la empresa de la sesión (una sola Aplicación DataNorm para
// todas las empresas: la fuente de maestros no distingue empresas).
//
// - PRODUCTOR: predios con CSG de los productores esperados (D12).
// - COMPRA: lo que permite la OC (especie, variedad, categoría, calibre,
//   embalaje, etiqueta) — fuera de la OC es error estructural del motor.
// - PROCESO: maestros completos — la diferencia con los Instructivos es solo
//   una advertencia, así que no se restringe.
// - Notas, packings (y etiquetas en PROCESO): maestros completos.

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

export async function armarValoresValidos(ref: {
  origen: 'COMPRA' | 'PROCESO'
  ordenCompraId: number | null
  productorIds: number[]
}): Promise<ValoresValidosCampo[]> {
  const [maestros, predios, oc] = await Promise.all([
    repo.getMaestrosFruta(),
    repo.getPrediosConCsg(ref.productorIds),
    ref.origen === 'COMPRA' && ref.ordenCompraId ? repo.getOcParaValores(ref.ordenCompraId) : Promise.resolve(null),
  ])

  const listas: (ValoresValidosCampo | null)[] = []

  listas.push(
    lista(
      'PRODUCTOR',
      predios.map((p) => ({ codigo: p.codigoCsg!, descripcion: p.nombreCsg || p.descripcion || p.entidad.descripcion })),
    ),
  )
  listas.push(lista('NOTA_CALIDAD', maestros.notasCalidad))
  listas.push(lista('NOTA_CONDICION', maestros.notasCondicion))
  listas.push(lista('PACKING', maestros.packings))

  if (oc) {
    const lineas = oc.lineas
    const especies = lineas.map((l) => l.especie).filter((e): e is NonNullable<typeof e> => !!e)
    listas.push(lista('ESPECIE', especies))
    for (const especie of dedupe(especies)) {
      const deLaEspecie = lineas.filter((l) => l.especie?.id === especie.id)
      const ambito = { ESPECIE: especie.codigo }
      listas.push(lista('VARIEDAD', deLaEspecie.map((l) => l.variedad).filter(noNulo), ambito))
      listas.push(lista('CATEGORIA', deLaEspecie.map((l) => l.categoria).filter(noNulo), ambito))
      listas.push(lista('CALIBRE', deLaEspecie.flatMap((l) => l.calibres.map((c) => c.calibre)).filter(noNulo), ambito))
    }
    listas.push(lista('ARTICULO', lineas.map((l) => l.articulo).filter(noNulo)))
    // Etiqueta de la línea; si la línea no la fija (OC histórica), las del artículo.
    listas.push(
      lista(
        'ETIQUETA',
        lineas.flatMap((l) => {
          if (l.etiqueta) return [l.etiqueta]
          const art = l.articulo
          if (!art) return []
          return [art.etiqueta, ...art.etiquetasAdicionales.map((a) => a.etiqueta)].filter(noNulo)
        }),
      ),
    )
  } else {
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
